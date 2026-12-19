// AES-256-GCM over WebCrypto, wrapped in the frozen Schlüsselbild blob layout:
//
//     blob = nonce(12) || tag(16) || ciphertext(n)
//
// WebCrypto returns ciphertext || tag for encryption, so the tag is moved in
// front of the ciphertext here. On decrypt the tag is moved back to the end
// and the browser verifies it; any altered bit fails with AUTH_FAILED instead
// of returning plausible garbage.

import { ErrorCodes, SchlusselbildError, isSchlusselbildError } from "./errors.js";
import { utf8Decode, utf8Encode } from "./bytes.js";

export const KEY_SIZE = 32;
export const NONCE_SIZE = 12;
export const TAG_SIZE = 16;
export const BLOB_HEADER_SIZE = NONCE_SIZE + TAG_SIZE;

function subtle() {
  const s = globalThis.crypto && globalThis.crypto.subtle;
  if (!s) {
    throw new Error("WebCrypto is unavailable (needs https:// or localhost)");
  }
  return s;
}

function assertKey(key) {
  if (!(key instanceof Uint8Array) || key.length !== KEY_SIZE) {
    throw new SchlusselbildError(
      ErrorCodes.KEY_INVALID_LENGTH,
      `Key must be ${KEY_SIZE} bytes, got ${key ? key.length : 0}`,
      { length: key ? key.length : 0 },
    );
  }
}

/**
 * Encrypt a string into the wire blob. The nonce is random unless supplied
 * (tests supply one to pin a known-answer vector).
 * @param {string} plaintext
 * @param {Uint8Array} key 32 bytes
 * @param {Uint8Array} [nonce] 12 bytes, test-only
 * @returns {Promise<Uint8Array>} nonce || tag || ciphertext
 */
export async function aesGcmEncrypt(plaintext, key, nonce) {
  assertKey(key);
  const iv = nonce ? new Uint8Array(nonce) : globalThis.crypto.getRandomValues(new Uint8Array(NONCE_SIZE));
  if (iv.length !== NONCE_SIZE) {
    throw new Error(`nonce must be ${NONCE_SIZE} bytes`);
  }
  const cryptoKey = await subtle().importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt"]);
  const sealed = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv, tagLength: TAG_SIZE * 8 }, cryptoKey, utf8Encode(plaintext)),
  );
  const ciphertext = sealed.subarray(0, sealed.length - TAG_SIZE);
  const tag = sealed.subarray(sealed.length - TAG_SIZE);
  const blob = new Uint8Array(NONCE_SIZE + TAG_SIZE + ciphertext.length);
  blob.set(iv, 0);
  blob.set(tag, NONCE_SIZE);
  blob.set(ciphertext, BLOB_HEADER_SIZE);
  return blob;
}

/**
 * Decrypt a wire blob and authenticate it. Throws SchlusselbildError with
 * AUTH_FAILED when the key is wrong or any byte was altered.
 * @param {Uint8Array} blob nonce || tag || ciphertext
 * @param {Uint8Array} key 32 bytes
 * @returns {Promise<string>}
 */
export async function aesGcmDecrypt(blob, key) {
  assertKey(key);
  if (!(blob instanceof Uint8Array)) {
    throw new TypeError("blob must be a Uint8Array");
  }
  if (blob.length < BLOB_HEADER_SIZE) {
    throw new SchlusselbildError(
      ErrorCodes.BLOB_TOO_SHORT,
      `Ciphertext blob is ${blob.length} bytes; needs at least ${BLOB_HEADER_SIZE}`,
      { length: blob.length },
    );
  }
  const nonce = blob.subarray(0, NONCE_SIZE);
  const tag = blob.subarray(NONCE_SIZE, BLOB_HEADER_SIZE);
  const ciphertext = blob.subarray(BLOB_HEADER_SIZE);
  const sealed = new Uint8Array(ciphertext.length + TAG_SIZE);
  sealed.set(ciphertext, 0);
  sealed.set(tag, ciphertext.length);

  let cryptoKey;
  try {
    cryptoKey = await subtle().importKey("raw", key, { name: "AES-GCM" }, false, ["decrypt"]);
  } catch (cause) {
    throw new SchlusselbildError(ErrorCodes.KEY_INVALID_LENGTH, "Key could not be imported", { cause });
  }

  let plain;
  try {
    plain = new Uint8Array(
      await subtle().decrypt({ name: "AES-GCM", iv: nonce, tagLength: TAG_SIZE * 8 }, cryptoKey, sealed),
    );
  } catch (cause) {
    throw new SchlusselbildError(ErrorCodes.AUTH_FAILED, "Authentication failed: wrong key or altered page", {
      cause: cause && cause.name,
    });
  }

  try {
    return utf8Decode(plain);
  } catch (cause) {
    throw new SchlusselbildError(ErrorCodes.PLAINTEXT_NOT_UTF8, "Authenticated plaintext is not valid UTF-8", {
      cause,
    });
  }
}

export { isSchlusselbildError };
