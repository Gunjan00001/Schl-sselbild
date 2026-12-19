// Structured engine errors. Every failure has a stable `code` the UI can map
// to a status chip and a human sentence, so a bad read is never shown as a
// secret and never crashes the scan loop.

export const ErrorCodes = Object.freeze({
  KEY_INVALID_LENGTH: "KEY_INVALID_LENGTH",
  KEY_INVALID_FORMAT: "KEY_INVALID_FORMAT",
  KEY_MISSING: "KEY_MISSING",

  BLOB_TOO_SHORT: "BLOB_TOO_SHORT",
  AUTH_FAILED: "AUTH_FAILED",
  PLAINTEXT_NOT_UTF8: "PLAINTEXT_NOT_UTF8",
  EMPTY_SECRET: "EMPTY_SECRET",
  SECRET_TOO_LONG: "SECRET_TOO_LONG",

  TOO_MANY_CHUNKS: "TOO_MANY_CHUNKS",
  ENVELOPE_TOO_SHORT: "ENVELOPE_TOO_SHORT",
  ENVELOPE_BAD_LENGTH: "ENVELOPE_BAD_LENGTH",
  ENVELOPE_CHUNK_TOO_LONG: "ENVELOPE_CHUNK_TOO_LONG",
  ENVELOPE_ZERO_TOTAL: "ENVELOPE_ZERO_TOTAL",
  ENVELOPE_INCONSISTENT_TOTAL: "ENVELOPE_INCONSISTENT_TOTAL",
  ENVELOPE_INDEX_RANGE: "ENVELOPE_INDEX_RANGE",
  ENVELOPE_CONFLICT: "ENVELOPE_CONFLICT",
  ENVELOPE_MISSING: "ENVELOPE_MISSING",
  ENVELOPE_EMPTY: "ENVELOPE_EMPTY",

  NO_QR_FOUND: "NO_QR_FOUND",
  NOT_AN_ENVELOPE: "NOT_AN_ENVELOPE",
});

export class SchlusselbildError extends Error {
  /**
   * @param {string} code one of ErrorCodes
   * @param {string} message human sentence (safe to show in the UI)
   * @param {object} [details] structured extras (missing indices, sizes, ...)
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = "SchlusselbildError";
    this.code = code;
    this.details = details;
  }
}

export function isSchlusselbildError(error, code) {
  return error instanceof SchlusselbildError && (code === undefined || error.code === code);
}

/** Failures that mean "a complete page was read but it did not authenticate". */
export function isIntegrityFailure(error) {
  return (
    error instanceof SchlusselbildError &&
    (error.code === ErrorCodes.AUTH_FAILED || error.code === ErrorCodes.PLAINTEXT_NOT_UTF8)
  );
}

/** Failures that mean "those bytes are not a Schlusselbild envelope at all". */
export function isEnvelopeFailure(error) {
  if (!(error instanceof SchlusselbildError)) return false;
  return error.code.startsWith("ENVELOPE_");
}

const STATUS_TEXT = {
  [ErrorCodes.AUTH_FAILED]: "Wrong key, or the page was altered",
  [ErrorCodes.PLAINTEXT_NOT_UTF8]: "Authenticated bytes are not valid UTF-8 text",
  [ErrorCodes.BLOB_TOO_SHORT]: "Payload is too short to hold a nonce and tag",
  [ErrorCodes.ENVELOPE_MISSING]: "Some QR chunks are still missing",
  [ErrorCodes.ENVELOPE_INCONSISTENT_TOTAL]: "QR codes come from different pages",
  [ErrorCodes.ENVELOPE_CONFLICT]: "Two QR codes disagree about the same chunk",
  [ErrorCodes.ENVELOPE_INDEX_RANGE]: "QR chunk index is out of range",
  [ErrorCodes.ENVELOPE_ZERO_TOTAL]: "QR envelope declares zero chunks",
  [ErrorCodes.ENVELOPE_BAD_LENGTH]: "QR chunk length does not match its header",
  [ErrorCodes.ENVELOPE_CHUNK_TOO_LONG]: "QR chunk is larger than 256 bytes",
  [ErrorCodes.ENVELOPE_TOO_SHORT]: "QR code is too small to be a Schlüsselbild chunk",
  [ErrorCodes.NOT_AN_ENVELOPE]: "QR code found, but it is not a Schlüsselbild page",
  [ErrorCodes.NO_QR_FOUND]: "No QR codes in view yet",
  [ErrorCodes.KEY_MISSING]: "No key loaded",
  [ErrorCodes.EMPTY_SECRET]: "Type a secret first",
  [ErrorCodes.SECRET_TOO_LONG]: "Secret is too long for one page",
};

/** Short, friendly sentence for any engine error (or a `{code, message}` result). */
export function describeError(error) {
  if (error && typeof error.code === "string" && STATUS_TEXT[error.code]) {
    return STATUS_TEXT[error.code];
  }
  if (error instanceof SchlusselbildError) {
    return error.message || STATUS_TEXT[error.code] || "Unexpected error";
  }
  return error && error.message ? error.message : "Unexpected error";
}

/** Short uppercase label for a status reason code, e.g. AUTH_FAILED -> AUTH FAILED. */
export function reasonLabel(code) {
  switch (code) {
    case ErrorCodes.AUTH_FAILED: return "AUTH FAILED";
    case ErrorCodes.PLAINTEXT_NOT_UTF8: return "AUTH FAILED";
    case ErrorCodes.NOT_AN_ENVELOPE: return "NOT A SCHLÜSSELBILD PAGE";
    case ErrorCodes.NO_QR_FOUND: return "NO QR FOUND";
    case ErrorCodes.KEY_MISSING: return "NO KEY LOADED";
    case ErrorCodes.BLOB_TOO_SHORT: return "BAD PAGE";
    default:
      return typeof code === "string" && code.startsWith("ENVELOPE_") ? "BAD PAGE" : "SCAN ERROR";
  }
}
