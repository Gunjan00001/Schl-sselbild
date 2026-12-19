import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bytesEqual, concatBytes, fromBase64, fromHex, toBase64, toHex, utf8Decode, utf8Encode,
} from "../../app/js/core/bytes.js";
import {
  formatKeyBase64, formatKeyHex, generateKey, keyFingerprint, parseKey,
} from "../../app/js/core/keys.js";
import { ErrorCodes } from "../../app/js/core/errors.js";

const fixtureKeyHex = readFileSync(new URL("../fixtures/key.hex", import.meta.url), "utf8").trim();

test("hex and base64 helpers round-trip arbitrary bytes", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(fromHex(toHex(bytes)), bytes);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(toHex(Uint8Array.of(0, 15, 16, 255)), "000f10ff");
  assert.equal(fromHex("abc"), null, "odd-length hex rejected");
  assert.equal(fromHex("zz"), null, "non-hex rejected");
  assert.throws(() => fromBase64("not base64 !!!"));
});

test("base64 decoder accepts URL-safe alphabet and omitted padding", () => {
  const key = Uint8Array.from({ length: 32 }, (_, i) => 250 - i);
  const urlSafe = toBase64(key).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.deepEqual(fromBase64(urlSafe), key);
});

test("utf8 helpers round-trip and decode() is fatal on invalid bytes", () => {
  const text = "Grüße 🔑 naïve café";
  assert.equal(utf8Decode(utf8Encode(text)), text);
  assert.throws(() => utf8Decode(Uint8Array.of(0xff, 0xfe)));
});

test("bytesEqual and concatBytes", () => {
  assert.equal(bytesEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2)), true);
  assert.equal(bytesEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 3)), false);
  assert.equal(bytesEqual(Uint8Array.of(1), Uint8Array.of(1, 2)), false);
  assert.deepEqual(concatBytes([Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3)]), Uint8Array.of(1, 2, 3));
});

test("parseKey accepts the fixture key as 64 hex characters", () => {
  const key = parseKey(fixtureKeyHex);
  assert.equal(key.length, 32);
  assert.equal(formatKeyHex(key), fixtureKeyHex.toLowerCase());
});

test("parseKey tolerates 0x prefix and common grouping separators", () => {
  const grouped = fixtureKeyHex.match(/.{2}/g).join(":");
  assert.deepEqual(parseKey(grouped), parseKey(fixtureKeyHex));
  assert.deepEqual(parseKey("0x" + fixtureKeyHex), parseKey(fixtureKeyHex));
  assert.deepEqual(parseKey(fixtureKeyHex.toUpperCase()), parseKey(fixtureKeyHex));
  assert.deepEqual(parseKey("  " + fixtureKeyHex + "\n"), parseKey(fixtureKeyHex));
});

test("parseKey accepts base64 and base64url for 32 bytes", () => {
  const key = generateKey();
  assert.deepEqual(parseKey(formatKeyBase64(key)), key);
  const urlSafe = formatKeyBase64(key).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.deepEqual(parseKey(urlSafe), key);
});

test("parseKey rejects bad input with structured errors", () => {
  const cases = [
    ["", ErrorCodes.KEY_INVALID_FORMAT],
    ["   ", ErrorCodes.KEY_INVALID_FORMAT],
    ["hello world", ErrorCodes.KEY_INVALID_FORMAT],
    [fixtureKeyHex.slice(0, 62), ErrorCodes.KEY_INVALID_FORMAT],
    [fixtureKeyHex.slice(0, 63) + "g", ErrorCodes.KEY_INVALID_FORMAT],
    [toBase64(new Uint8Array(16)), ErrorCodes.KEY_INVALID_LENGTH],
    [toBase64(new Uint8Array(33)), ErrorCodes.KEY_INVALID_LENGTH],
  ];
  for (const [text, code] of cases) {
    assert.throws(() => parseKey(text), (error) => error.code === code, `expected ${code} for ${JSON.stringify(text)}`);
  }
});

test("generateKey returns 32 random bytes", () => {
  const a = generateKey();
  const b = generateKey();
  assert.equal(a.length, 32);
  assert.equal(bytesEqual(a, b), false);
  assert.equal(a instanceof Uint8Array, true);
});

test("keyFingerprint is stable, short and derived from the key", async () => {
  const key = parseKey(fixtureKeyHex);
  const fp = await keyFingerprint(key);
  assert.match(fp, /^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
  assert.equal(await keyFingerprint(key), fp);
  assert.notEqual(await keyFingerprint(generateKey()), await keyFingerprint(generateKey()));
});
