import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BLOB_HEADER_SIZE, KEY_SIZE, NONCE_SIZE, TAG_SIZE, aesGcmDecrypt, aesGcmEncrypt,
} from "../../app/js/core/crypto.js";
import { ErrorCodes } from "../../app/js/core/errors.js";
import { bytesEqual, fromBase64, fromHex, toBase64, toHex } from "../../app/js/core/bytes.js";

const vectors = JSON.parse(readFileSync(new URL("../fixtures/gcm_vectors.json", import.meta.url), "utf8"));
const ORACLE = fileURLToPath(new URL("../oracle/gcm_oracle.py", import.meta.url));
const key = fromHex(vectors.keyHex);

function runOracle(args, input) {
  return spawnSync("python3", [ORACLE, ...args], { encoding: "utf8", input });
}

const hasPythonOracle = (() => {
  const probe = runOracle(["vectors"]);
  return probe.status === 0 && probe.stdout.includes("AES-256-GCM");
})();

test("blob layout is nonce(12) || tag(16) || ciphertext", async () => {
  const nonce = Uint8Array.from({ length: 12 }, (_, i) => i);
  const blob = await aesGcmEncrypt("hello", key, nonce);
  assert.equal(blob.length, NONCE_SIZE + TAG_SIZE + 5);
  assert.deepEqual(blob.subarray(0, NONCE_SIZE), nonce, "nonce is stored first, verbatim");
  // Ciphertext of a 5-byte message with 16-byte tag: sealed length is 21, so
  // the last 5 bytes must be the ciphertext and bytes 12..28 the tag.
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, tagLength: 128 },
    await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]),
    new TextEncoder().encode("hello"),
  );
  const sealedBytes = new Uint8Array(sealed);
  assert.deepEqual(blob.subarray(NONCE_SIZE, BLOB_HEADER_SIZE), sealedBytes.subarray(sealedBytes.length - TAG_SIZE), "tag follows nonce");
  assert.deepEqual(blob.subarray(BLOB_HEADER_SIZE), sealedBytes.subarray(0, sealedBytes.length - TAG_SIZE), "ciphertext follows tag");
});

test("encrypt -> decrypt round-trips empty, unicode, boundary and large secrets", async () => {
  const secrets = [
    "",
    "a",
    "meet at dawn - 0400 pier 7",
    "Grüße aus dem Schlüsselbild 🔑 — naïve café",
    "x".repeat(255),
    "x".repeat(256),
    "x".repeat(512),
    "K".repeat(1000),
    "line one\nline two\ttabbed\r\n",
    "🔑".repeat(300),
  ];
  for (const secret of secrets) {
    const blob = await aesGcmEncrypt(secret, key);
    assert.equal(await aesGcmDecrypt(blob, key), secret, `round-trip failed for length ${secret.length}`);
  }
});

test("each encryption uses a fresh random nonce and a fresh ciphertext", async () => {
  const a = await aesGcmEncrypt("same secret", key);
  const b = await aesGcmEncrypt("same secret", key);
  assert.notDeepEqual(a.subarray(0, NONCE_SIZE), b.subarray(0, NONCE_SIZE));
  assert.notDeepEqual(a.subarray(BLOB_HEADER_SIZE), b.subarray(BLOB_HEADER_SIZE));
  assert.equal(await aesGcmDecrypt(a, key), "same secret");
  assert.equal(await aesGcmDecrypt(b, key), "same secret");
});

test("every byte of the blob is authenticated", async () => {
  const blob = await aesGcmEncrypt("tamper me if you can", key);
  for (let position = 0; position < blob.length; position++) {
    const tampered = blob.slice();
    tampered[position] ^= 0x01;
    await assert.rejects(
      () => aesGcmDecrypt(tampered, key),
      (error) => error.code === ErrorCodes.AUTH_FAILED,
      `flipping byte ${position} must fail authentication`,
    );
  }
});

test("wrong key fails with AUTH_FAILED instead of returning garbage", async () => {
  const blob = await aesGcmEncrypt("secret", key);
  const wrongKey = key.slice();
  wrongKey[0] ^= 0xff;
  await assert.rejects(() => aesGcmDecrypt(blob, wrongKey), (error) => error.code === ErrorCodes.AUTH_FAILED);
});

test("truncated blobs are rejected before touching WebCrypto", async () => {
  for (const length of [0, 1, 27]) {
    await assert.rejects(
      () => aesGcmDecrypt(new Uint8Array(length), key),
      (error) => error.code === ErrorCodes.BLOB_TOO_SHORT,
    );
  }
  // Exactly nonce+tag with empty ciphertext is a valid encryption of "".
  const emptyBlob = (await aesGcmEncrypt("", key));
  assert.equal(emptyBlob.length, 28);
  assert.equal(await aesGcmDecrypt(emptyBlob, key), "");
});

test("key length is validated on both paths", async () => {
  for (const badKey of [new Uint8Array(0), new Uint8Array(16), new Uint8Array(33), null]) {
    await assert.rejects(() => aesGcmEncrypt("x", badKey), (error) => error.code === ErrorCodes.KEY_INVALID_LENGTH);
    await assert.rejects(() => aesGcmDecrypt(new Uint8Array(40), badKey), (error) => error.code === ErrorCodes.KEY_INVALID_LENGTH);
  }
  assert.equal(KEY_SIZE, 32);
});

test("Python oracle known-answer vectors decrypt and re-encrypt byte-identically", async () => {
  for (const vector of vectors.vectors) {
    const nonce = fromHex(vector.nonceHex);
    const blob = fromBase64(vector.blobBase64);
    assert.equal(await aesGcmDecrypt(blob, key), vector.plaintext, `vector ${vector.name} decrypts`);
    const reencrypted = await aesGcmEncrypt(vector.plaintext, key, nonce);
    assert.deepEqual(reencrypted, blob, `vector ${vector.name} re-encrypts byte-identically`);
    assert.equal(toHex(reencrypted), vector.blobHex);
  }
});

test("live interop with the Python/OpenSSL oracle in both directions", { skip: !hasPythonOracle && "python3 + cryptography not available" }, async () => {
  const secret = "interop 🔑 meet at dawn - 0400 pier 7";
  // JS -> Python
  const jsBlob = await aesGcmEncrypt(secret, key);
  const decrypted = runOracle(["decrypt", vectors.keyHex, toBase64(jsBlob)]);
  assert.equal(decrypted.status, 0, decrypted.stderr);
  assert.equal(decrypted.stdout, secret);

  // Python -> JS
  const encrypted = runOracle(["encrypt", vectors.keyHex, secret]);
  assert.equal(encrypted.status, 0, encrypted.stderr);
  const pyBlob = fromBase64(encrypted.stdout.trim());
  assert.equal(await aesGcmDecrypt(pyBlob, key), secret);

  // Python refuses a tampered JS blob
  const tampered = jsBlob.slice();
  tampered[tampered.length - 1] ^= 0x80;
  const rejected = runOracle(["decrypt", vectors.keyHex, toBase64(tampered)]);
  assert.equal(rejected.status, 2);
  assert.equal(bytesEqual(pyBlob, jsBlob), false);
});
