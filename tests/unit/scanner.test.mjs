import test from "node:test";
import assert from "node:assert/strict";
import { FrameScanner, ScanStatus, profilesForFrame } from "../../app/js/core/scanner.js";
import { bitmapTitleRenderer, composePage } from "../../app/js/core/page.js";
import { encodeQrTile } from "../../app/js/core/qr.js";
import { Raster } from "../../app/js/core/raster.js";
import { ErrorCodes } from "../../app/js/core/errors.js";
import { aesGcmEncrypt } from "../../app/js/core/crypto.js";
import { splitBlob } from "../../app/js/core/envelope.js";
import { parseKey } from "../../app/js/core/keys.js";
import { utf8Encode } from "../../app/js/core/bytes.js";
import { readFixtureRaster, readFixtureText } from "../helpers/png.mjs";

const key = parseKey(readFixtureText("key.hex"));
const wrongKey = key.slice();
wrongKey[0] ^= 0xff;

/** A multi-QR page whose three tiles have identical size, for exact cropping. */
async function equalTilePage(secret = "A".repeat(740)) {
  const composed = await composePage(secret, key, { titleRenderer: bitmapTitleRenderer });
  const { layout, raster } = composed;
  const tiles = [];
  for (let i = 0; i < composed.chunks; i++) {
    const x = layout.pageMargin + i * (layout.cellWidth + 36);
    tiles.push(raster.crop(x, layout.gridTop, layout.cellWidth, layout.cellHeight));
  }
  return { composed, secret, tiles };
}

test("a single frame holding a complete page decodes in one pass", async () => {
  const page = readFixtureRaster("page_short.png");
  const scanner = new FrameScanner({ key });
  const result = await scanner.processFrame(page.toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(result.status, ScanStatus.DECODED);
  assert.equal(result.plaintext, readFixtureText("secret_short.txt"));
  assert.equal(result.chunkCount, 1);
  assert.equal(Number.isFinite(result.ms), true);
  assert.equal(result.profile, "balanced");
});

test("chunks are collected ACROSS frames as the camera pans a multi-QR page", async () => {
  const { secret, tiles } = await equalTilePage();
  assert.equal(tiles.length, 3);
  const scanner = new FrameScanner({ key });

  // Frame 1: chunk 0
  let r = await scanner.processFrame(tiles[0].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  assert.deepEqual([r.have, r.total, r.newChunks], [1, 3, 1]);
  assert.deepEqual(r.missing, [1, 2]);
  assert.equal(r.plaintext, undefined);

  // Frame 2: same chunk again — no progress, still collecting
  r = await scanner.processFrame(tiles[0].toImageDataLike(), { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  assert.deepEqual([r.have, r.total, r.newChunks, r.foundOnFrame], [1, 3, 0, true]);

  // Frame 3: blank frame in between — progress is remembered, nothing new found
  r = await scanner.processFrame(Raster.white(640, 360).toImageDataLike(), { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  assert.deepEqual([r.have, r.total, r.newChunks, r.foundOnFrame], [1, 3, 0, false]);
  assert.deepEqual(scanner.progress, { have: 1, total: 3 });
  // With nothing collected yet, a blank frame is simply NO_QR.
  const fresh = new FrameScanner({ key });
  const blankResult = await fresh.processFrame(Raster.white(640, 360).toImageDataLike(), { profiles: ["quick"] });
  assert.equal(blankResult.status, ScanStatus.NO_QR);

  // Frame 4: chunk 2 (out of order)
  r = await scanner.processFrame(tiles[2].toImageDataLike(), { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  assert.deepEqual([r.have, r.total, r.missing], [2, 3, [1]]);

  // Frame 5: chunk 1 completes the set -> decrypts
  r = await scanner.processFrame(tiles[1].toImageDataLike(), { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.equal(r.plaintext, secret);
  assert.equal(r.chunkCount, 3);
  assert.deepEqual(scanner.progress, { have: 0, total: 0 }, "collector is reset after a completed page");
});

test("a wrong key reports INVALID, resets, and succeeds once the right key is set", async () => {
  const page = readFixtureRaster("page_short.png").toImageDataLike();
  const scanner = new FrameScanner({ key: wrongKey });

  let r = await scanner.processFrame(page, { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.INVALID);
  assert.equal(r.reason, ErrorCodes.AUTH_FAILED);
  assert.equal(r.plaintext, undefined);
  assert.deepEqual(scanner.progress, { have: 0, total: 0 });

  // The bad frame did not wedge the scanner.
  r = await scanner.processFrame(page, { profiles: ["balanced"] });
  assert.equal(r.reason, ErrorCodes.AUTH_FAILED);

  scanner.setKey(key);
  r = await scanner.processFrame(page, { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.equal(r.plaintext, readFixtureText("secret_short.txt"));
});

test("a missing key reports INVALID KEY_MISSING rather than throwing", async () => {
  const page = readFixtureRaster("page_short.png").toImageDataLike();
  const scanner = new FrameScanner({ key: null });
  const r = await scanner.processFrame(page, { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.INVALID);
  assert.equal(r.reason, ErrorCodes.KEY_MISSING);
});

test("stray QR codes and blank frames are reported, never decrypted", async () => {
  const scanner = new FrameScanner({ key });
  const blank = Raster.white(320, 240).toImageDataLike();
  let r = await scanner.processFrame(blank, { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.NO_QR);
  assert.equal(r.have, 0);

  const stray = encodeQrTile(utf8Encode("https://example.com")).raster.toImageDataLike();
  r = await scanner.processFrame(stray, { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.INVALID);
  assert.equal(r.reason, ErrorCodes.NOT_AN_ENVELOPE);
  assert.equal(r.stray, 1);
});

test("the thorough profile is tried only when the cheap pass found nothing", async () => {
  const { decodeQrRgba } = await import("../../app/js/core/qr-decode.js");
  const page = readFixtureRaster("page_short.png").toImageDataLike();

  // A decoder double whose "quick" pass never finds anything: the scanner must
  // escalate to "thorough" on the same frame and decode there.
  let calls = [];
  let quickWorks = false;
  const decode = async (image, { profile }) => {
    calls.push(profile);
    if (profile === "quick" && !quickWorks) return [];
    return decodeQrRgba(image, { profile });
  };

  const scanner = new FrameScanner({ key, decode });
  let r = await scanner.processFrame(page, { profiles: ["quick", "thorough"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.deepEqual(calls, ["quick", "thorough"]);
  assert.equal(r.profile, "thorough");
  assert.deepEqual(r.profiles, ["quick", "thorough"]);

  // When the cheap pass does find the page, thorough is never spent.
  calls = [];
  quickWorks = true;
  const scanner2 = new FrameScanner({ key, decode });
  r = await scanner2.processFrame(page, { profiles: ["quick", "thorough"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.deepEqual(calls, ["quick"]);
  assert.equal(r.profile, "quick");
});

test("a QR that only looks like an envelope is reported as foreign, with the header reason kept as cause", async () => {
  const badPayload = Uint8Array.of(0, 2, 0, 200, 1, 2, 3); // header says 200 bytes, carries 3
  const tile = encodeQrTile(badPayload).raster.toImageDataLike();
  const scanner = new FrameScanner({ key });
  const r = await scanner.processFrame(tile, { profiles: ["thorough"] });
  assert.equal(r.status, ScanStatus.INVALID);
  assert.equal(r.reason, ErrorCodes.NOT_AN_ENVELOPE);
  assert.equal(r.cause.code, ErrorCodes.ENVELOPE_BAD_LENGTH);
  assert.equal(r.envelopeErrors.length, 1);
});

test("mixing chunks from two different pages never yields a false plaintext", async () => {
  const secretA = "A".repeat(740); // 3 chunks
  const secretB = "B".repeat(740); // also 3 chunks of identical tile size
  const pageA = await equalTilePage(secretA);
  const pageB = await composePage(secretB, key, { titleRenderer: bitmapTitleRenderer });
  const layoutB = pageB.layout;
  const tilesB = [];
  for (let i = 0; i < pageB.chunks; i++) {
    tilesB.push(pageB.raster.crop(layoutB.pageMargin + i * (layoutB.cellWidth + 36), layoutB.gridTop, layoutB.cellWidth, layoutB.cellHeight));
  }

  // Start page A, then the viewer swings to page B: conflicting chunk 0
  // restarts collection on B, and the rest of B completes it.
  const scanner = new FrameScanner({ key });
  let r = await scanner.processFrame(pageA.tiles[0].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  r = await scanner.processFrame(pageA.tiles[1].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  r = await scanner.processFrame(tilesB[0].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  assert.equal(r.restarted, true);
  assert.deepEqual([r.have, r.total], [1, pageB.chunks]);
  r = await scanner.processFrame(tilesB[1].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.COLLECTING);
  r = await scanner.processFrame(tilesB[2].toImageDataLike(), { profiles: ["balanced"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.equal(r.plaintext, secretB);
});

test("a complete but tampered chunk set reports AUTH_FAILED", async () => {
  const blob = await aesGcmEncrypt("integrity matters", key);
  const tampered = blob.slice();
  tampered[tampered.length - 1] ^= 0x01;
  const envelopes = splitBlob(tampered);
  const fakeDecode = async () => envelopes.map((bytes) => ({ bytes, text: "", rotation: 0, isInverted: false }));
  const scanner = new FrameScanner({ key, decode: fakeDecode });
  const r = await scanner.processFrame(Raster.white(64, 64).toImageDataLike(), { profiles: ["quick"] });
  assert.equal(r.status, ScanStatus.INVALID);
  assert.equal(r.reason, ErrorCodes.AUTH_FAILED);
});

test("still-image merging: detections from several profiles are unioned into one page", async () => {
  // A 3-chunk page split into envelopes; two fake decoder passes each see a
  // different subset: balanced finds chunks 0 and 1, thorough finds 1 and 2.
  const blob = await aesGcmEncrypt("N".repeat(740), key);
  assert.equal(blob.length, 768);
  const envelopes = splitBlob(blob);
  const decode = async (image, { profile }) => {
    const indexes = profile === "balanced" ? [0, 1] : [1, 2];
    return indexes.map((i) => ({ bytes: envelopes[i], text: "", rotation: 0, isInverted: false }));
  };
  const blank = Raster.white(64, 64).toImageDataLike();

  // Without merging, the scanner stops at the first profile with results: 2/3.
  const partial = new FrameScanner({ key, decode });
  const collecting = await partial.processFrame(blank, { profiles: ["balanced", "thorough"] });
  assert.equal(collecting.status, ScanStatus.COLLECTING);
  assert.deepEqual([collecting.have, collecting.total, collecting.missing], [2, 3, [2]]);

  // With mergeProfiles, both passes are unioned and the page completes.
  const merged = new FrameScanner({ key, decode });
  const result = await merged.processFrame(blank, { profiles: ["balanced", "thorough"], mergeProfiles: true });
  assert.equal(result.status, ScanStatus.DECODED);
  assert.equal(result.plaintext, "N".repeat(740));
  assert.equal(result.chunkCount, 3);
  assert.deepEqual(result.profiles, ["balanced", "thorough"]);
});

test("profilesForFrame schedules thorough passes by sensitivity", () => {
  assert.deepEqual(profilesForFrame("quick", 0), ["quick", "thorough"]);
  assert.deepEqual(profilesForFrame("quick", 1), ["quick"]);
  assert.deepEqual(profilesForFrame("quick", 9), ["quick"]);
  assert.deepEqual(profilesForFrame("quick", 10), ["quick", "thorough"]);
  assert.deepEqual(profilesForFrame("balanced", 4), ["quick", "thorough"]);
  assert.deepEqual(profilesForFrame("balanced", 3), ["quick"]);
  assert.deepEqual(profilesForFrame("thorough", 0), ["thorough"]);
  assert.deepEqual(profilesForFrame("thorough", 1), ["balanced", "thorough"]);
  assert.deepEqual(profilesForFrame("unknown-mode", 0), ["quick", "thorough"], "falls back to balanced");
});

test("a real live loop over equal tiles decodes the Python multi fixture", async () => {
  const page = readFixtureRaster("page_multi.png");
  const scanner = new FrameScanner({ key });
  const r = await scanner.processFrame(page.toImageDataLike(), { profiles: ["thorough"] });
  assert.equal(r.status, ScanStatus.DECODED);
  assert.equal(r.plaintext, readFixtureText("secret_multi.txt"));
  assert.equal(r.chunkCount, 3);
});
