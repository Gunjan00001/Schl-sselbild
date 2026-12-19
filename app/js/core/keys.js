// Key generation, import and display helpers. Mirrors legacy KeyImporter.cs
// (64 hex characters or base64 of 32 bytes) and additionally tolerates common
// human formatting (spaces, dashes, colons, 0x prefix, base64url).

import { ErrorCodes, SchlusselbildError } from "./errors.js";
import { fromBase64, fromHex, randomBytes, toHex } from "./bytes.js";

export const KEY_SIZE = 32;

export function generateKey() {
  return randomBytes(KEY_SIZE);
}

/**
 * Parse key text into exactly 32 bytes.
 * @param {string} text 64 hex chars (separators/0x allowed) or base64/base64url
 * @returns {Uint8Array}
 */
export function parseKey(text) {
  const raw = String(text ?? "").trim();
  if (!raw) {
    throw new SchlusselbildError(ErrorCodes.KEY_INVALID_FORMAT, "Key text is empty");
  }

  // Hex: 64 hex digits, optionally grouped with spaces, dashes, colons or
  // dots and prefixed with 0x. A 64-character value is always judged as hex
  // (base64 for 32 bytes is 43-44 characters), so typos get a hex-specific
  // message instead of a confusing base64 error.
  const hadHexPrefix = /^0x/i.test(raw);
  const compact = raw.replace(/^0x/i, "").replace(/[\s:.-]/g, "");
  // 43/44 characters is the base64 length for 32 bytes, so leave those to the
  // base64 path even when they happen to contain only [A-F] characters.
  const base64Length = compact.length === 43 || compact.length === 44;
  if (compact.length === 64 || (hadHexPrefix && compact.length > 0) || (/^[0-9a-fA-F]{16,}$/.test(compact) && !base64Length)) {
    if (!/^[0-9a-fA-F]{64}$/.test(compact)) {
      throw new SchlusselbildError(
        ErrorCodes.KEY_INVALID_FORMAT,
        `Hex key must be exactly 64 hex characters (got ${compact.length}${
          /^[0-9a-fA-F]+$/.test(compact) ? "" : " with non-hex characters"
        })`,
      );
    }
    return fromHex(compact);
  }

  let decoded;
  try {
    decoded = fromBase64(raw);
  } catch {
    throw new SchlusselbildError(
      ErrorCodes.KEY_INVALID_FORMAT,
      `Key must be 64 hexadecimal characters or base64 for ${KEY_SIZE} bytes`,
    );
  }
  if (decoded.length !== KEY_SIZE) {
    throw new SchlusselbildError(
      ErrorCodes.KEY_INVALID_LENGTH,
      `Base64 key decodes to ${decoded.length} bytes, expected ${KEY_SIZE}`,
      { length: decoded.length },
    );
  }
  return decoded;
}

export function formatKeyHex(key) {
  return toHex(key);
}

export function formatKeyBase64(key) {
  return btoa(String.fromCharCode.apply(null, key));
}

/** Short, non-secret-looking identifier for the key: first 8 bytes of SHA-256. */
export async function keyFingerprint(key) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", key));
  const hex = toHex(digest.subarray(0, 8));
  return hex.replace(/(.{4})(?=.)/g, "$1 ");
}
