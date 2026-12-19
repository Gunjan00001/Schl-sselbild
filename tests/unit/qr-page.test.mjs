import test from "node:test";
import assert from "node:assert/strict";
import {
  PageLayout, bitmapTitleRenderer, composePage, decodePageImage, estimateChunks, gridDimensions, secretsFit, titleScaleFor,
} from "../../app/js/core/page.js";
import { encodeQrMatrix, encodeQrTile, renderQrTile } from "../../app/js/core/qr.js";
import { decodeQrRgba } from "../../app/js/core/qr-decode.js";
import { Raster } from "../../app/js/core/raster.js";
import { ErrorCodes } from "../../app/js/core/errors.js";
import { aesGcmEncrypt } from "../../app/js/core/crypto.js";
import { parseKey } from "../../app/js/core/keys.js";
import { utf8Encode } from "../../app/js/core/bytes.js";
import { readFixtureRaster, readFixtureText } from "../helpers/png.mjs";

const key = parseKey(readFixtureText("key.hex"));

test("page layout constants are frozen to the Python / Quest values", () => {
  assert.equal(PageLayout.pageMargin, 48);
  assert.equal(PageLayout.qrGap, 36);
  assert.equal(PageLayout.titleGap, 24);
  assert.equal(PageLayout.gridCols, 3);
  assert.equal(PageLayout.moduleSize, 10);
  assert.equal(PageLayout.quietZone, 4);
  assert.equal(PageLayout.defaultTitle, "Kitsune - encrypted page (unreadable without the key)");
});

test("gridDimensions lays out up to 3 columns per row", () => {
  assert.deepEqual(gridDimensions(1), { cols: 1, rows: 1 });
  assert.deepEqual(gridDimensions(2), { cols: 2, rows: 1 });
  assert.deepEqual(gridDimensions(3), { cols: 3, rows: 1 });
  assert.deepEqual(gridDimensions(4), { cols: 3, rows: 2 });
  assert.deepEqual(gridDimensions(5), { cols: 3, rows: 2 });
  assert.deepEqual(gridDimensions(6), { cols: 3, rows: 2 });
  assert.deepEqual(gridDimensions(7), { cols: 3, rows: 3 });
});

test("title scale is clamped to 1x..3x like the Unity port", () => {
  assert.equal(titleScaleFor(890, 6), 3);
  assert.equal(titleScaleFor(100, 100), 1);
  assert.equal(titleScaleFor(0, 10), 1);
  assert.equal(titleScaleFor(600, 50), 2); // 600 / 300 = 2
});

test("QR matrices round-trip raw binary payloads through the decoder", async () => {
  const payloads = [
    Uint8Array.of(0, 1, 2, 3),
    Uint8Array.from({ length: 256 }, (_, i) => i),
    Uint8Array.from({ length: 260 }, (_, i) => (i * 7 + 3) & 0xff),
    Uint8Array.from({ length: 230 }, () => 0xff),
  ];
  for (const payload of payloads) {
    const matrix = encodeQrMatrix(payload);
    assert.equal(matrix.rows.length, matrix.size);
    assert.equal(matrix.size % 4, 1, "QR module count is 21 + 4*(version-1)");
    const tile = renderQrTile(matrix);
    assert.equal(tile.width, (matrix.size + 8) * 10, "Python oracle size: (modules + 8 quiet) * 10");
    const decoded = await decodeQrRgba(tile.toImageDataLike(), { profile: "thorough" });
    assert.equal(decoded.length, 1);
    assert.deepEqual(decoded[0].bytes, payload, `payload of ${payload.length} bytes survives QR byte mode`);
  }
});

test("small payloads pick a small version and ECC level H", () => {
  assert.equal(encodeQrMatrix(utf8Encode("hi")).size, 21); // v1-H fits 7 bytes
  const full = encodeQrMatrix(Uint8Array.from({ length: 258 }, (_, i) => i & 0xff));
  assert.ok(full.size > 21);
  assert.equal((full.size - 17) / 4, full.version);
});

test("composePage places QRs on the exact Python grid geometry", async () => {
  const secret = "A".repeat(740); // 28 + 740 = 768 bytes -> 3 equal chunks of 256
  const composed = await composePage(secret, key, { titleRenderer: bitmapTitleRenderer });
  const { layout, raster, chunks } = composed;
  assert.equal(chunks, 3);
  assert.equal(estimateChunks(secret), 3);
  assert.equal(layout.cols, 3);
  assert.equal(layout.rows, 1);
  const { size } = encodeQrMatrix(new Uint8Array(260));
  const cell = (size + 8) * 10;
  assert.equal(layout.cellWidth, cell);
  assert.equal(layout.cellHeight, cell);
  assert.equal(layout.gridWidth, 3 * cell + 2 * 36);
  assert.equal(layout.gridHeight, cell);
  assert.equal(layout.pageWidth, layout.gridWidth + 2 * 48);
  assert.equal(layout.titleHeight, 7 * titleScaleFor(layout.gridWidth, PageLayout.defaultTitle.length));
  assert.equal(layout.gridTop, 48 + layout.titleHeight + 24);
  assert.equal(layout.pageHeight, 48 + layout.titleHeight + 24 + cell + 48);
  assert.equal(raster.width, layout.pageWidth);
  assert.equal(raster.height, layout.pageHeight);
  // White margins are untouched
  assert.deepEqual(raster.getPixel(0, 0), [255, 255, 255, 255]);
  assert.deepEqual(raster.getPixel(raster.width - 1, raster.height - 1), [255, 255, 255, 255]);
  // A QR module is present where the grid starts (top-left finder pattern is black)
  const firstTile = renderQrTile(encodeQrMatrix(Uint8Array.of(0, 3, 1, 0)));
  assert.equal(firstTile.getPixel(0, 0)[0], 255, "tile corner is quiet zone");
  assert.deepEqual(raster.getPixel(48 + 4 * 10, layout.gridTop + 4 * 10), [0, 0, 0, 255]);
});

test("composePage -> decodePageImage round-trips short, unicode, multi-QR and large secrets", async () => {
  const secrets = [
    "",
    "meet at dawn - 0400 pier 7",
    "Grüße aus dem Schlüsselbild 🔑 — naïve café",
    "x".repeat(256),
    "A".repeat(740),
    "K".repeat(1024),
    "multi\nline\tsecret with symbols !@#$%^&*()_+",
    "🔑".repeat(400),
  ];
  for (const secret of secrets) {
    const composed = await composePage(secret, key, { titleRenderer: bitmapTitleRenderer });
    const decoded = await decodePageImage(composed.raster.toImageDataLike(), key);
    assert.equal(decoded.plaintext, secret, `round-trip failed for ${secret.length} chars`);
    assert.equal(decoded.chunks, composed.chunks);
  }
});

test("long secrets wrap to multiple rows with 3 columns", async () => {
  const composed = await composePage("K".repeat(1024), key, { titleRenderer: bitmapTitleRenderer });
  assert.equal(composed.chunks, 5); // ceil((1024 + 28) / 256)
  assert.equal(composed.layout.cols, 3);
  assert.equal(composed.layout.rows, 2);
  assert.equal(composed.layout.pageHeight, 48 + composed.layout.titleHeight + 24 + 2 * composed.layout.cellHeight + 36 + 48);
});

test("a page with an empty title has no title band and no title gap", async () => {
  const composed = await composePage("no title", key, { title: "", titleRenderer: bitmapTitleRenderer });
  assert.equal(composed.layout.titleHeight, 0);
  assert.equal(composed.layout.gridTop, 48);
  assert.equal(composed.layout.pageHeight, 48 + composed.layout.gridHeight + 48);
  const decoded = await decodePageImage(composed.raster.toImageDataLike(), key);
  assert.equal(decoded.plaintext, "no title");
});

test("Python oracle fixtures decode to their exact secrets (Python -> JS)", async () => {
  const shortPage = readFixtureRaster("page_short.png");
  const shortDecoded = await decodePageImage(shortPage.toImageDataLike(), key);
  assert.equal(shortDecoded.plaintext, readFixtureText("secret_short.txt"));
  assert.equal(shortDecoded.chunks, 1);

  const multiPage = readFixtureRaster("page_multi.png");
  const multiDecoded = await decodePageImage(multiPage.toImageDataLike(), key);
  assert.equal(multiDecoded.plaintext, readFixtureText("secret_multi.txt"));
  assert.equal(multiDecoded.chunks, 3);
});

test("Python fixtures fail authentication under a wrong key", async () => {
  const wrongKey = key.slice();
  wrongKey[31] ^= 0x01;
  const shortPage = readFixtureRaster("page_short.png");
  await assert.rejects(() => decodePageImage(shortPage.toImageDataLike(), wrongKey), (e) => e.code === ErrorCodes.AUTH_FAILED);
  const multiPage = readFixtureRaster("page_multi.png");
  await assert.rejects(() => decodePageImage(multiPage.toImageDataLike(), wrongKey), (e) => e.code === ErrorCodes.AUTH_FAILED);
});

test("downscaled pages still decode (simulated camera resolution loss)", async () => {
  const shortPage = readFixtureRaster("page_short.png");
  const small = shortPage.downscale(400);
  assert.ok(Math.max(small.width, small.height) <= 400);
  const decoded = await decodePageImage(small.toImageDataLike(), key);
  assert.equal(decoded.plaintext, readFixtureText("secret_short.txt"));

  const multiPage = readFixtureRaster("page_multi.png");
  const reduced = multiPage.downscale(1400);
  const multi = await decodePageImage(reduced.toImageDataLike(), key);
  assert.equal(multi.plaintext, readFixtureText("secret_multi.txt"));
});

test("blank images and stray QR codes produce clear errors", async () => {
  const blank = Raster.white(640, 480);
  await assert.rejects(() => decodePageImage(blank.toImageDataLike(), key), (e) => e.code === ErrorCodes.NO_QR_FOUND);

  const strayTile = encodeQrTile(utf8Encode("https://example.com/not-ours")).raster;
  await assert.rejects(() => decodePageImage(strayTile.toImageDataLike(), key), (e) => e.code === ErrorCodes.NOT_AN_ENVELOPE);
});

test("a page built from a tampered blob fails authentication, not silently decodes", async () => {
  const blob = await aesGcmEncrypt("original secret", key);
  const tampered = blob.slice();
  tampered[tampered.length - 3] ^= 0x40;
  // Wrap the tampered blob in a valid envelope and QR, composed by hand.
  const env = new Uint8Array(4 + tampered.length);
  env[0] = 0;
  env[1] = 1;
  env[2] = (tampered.length >> 8) & 0xff;
  env[3] = tampered.length & 0xff;
  env.set(tampered, 4);
  const tile = encodeQrTile(env).raster;
  await assert.rejects(() => decodePageImage(tile.toImageDataLike(), key), (e) => e.code === ErrorCodes.AUTH_FAILED);
});

test("secret size guards", () => {
  assert.equal(secretsFit("hello"), true);
  assert.equal(secretsFit("x".repeat(65500)), false);
  assert.equal(estimateChunks(""), 1);
  assert.equal(estimateChunks("x".repeat(228)), 1); // 228+28 = 256
  assert.equal(estimateChunks("x".repeat(229)), 2);
});
