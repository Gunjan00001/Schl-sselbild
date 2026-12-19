// QR transport envelope (frozen wire format, shared with legacy/python and the
// archived Quest Unity port):
//
//     [index:1][total:1][chunk_len:2 big-endian][chunk bytes ...]
//
// A ciphertext blob is cut into 256-byte chunks. The decoder reassembles them
// in any order, validates every invariant, and rejects missing, conflicting,
// out-of-range or inconsistent chunks before a single byte reaches AES-GCM.

import { ErrorCodes, SchlusselbildError } from "./errors.js";
import { bytesEqual, concatBytes } from "./bytes.js";

export const HEADER_SIZE = 4;
export const DATA_PER_CHUNK = 256;
export const MAX_CHUNKS = 255;

export function chunkCount(blobLength) {
  return blobLength === 0 ? 1 : Math.ceil(blobLength / DATA_PER_CHUNK);
}

/**
 * Split a ciphertext blob into envelopes.
 * @param {Uint8Array} blob
 * @returns {Uint8Array[]}
 */
export function splitBlob(blob) {
  if (!(blob instanceof Uint8Array)) {
    throw new TypeError("blob must be a Uint8Array");
  }
  const total = chunkCount(blob.length);
  if (total > MAX_CHUNKS) {
    throw new SchlusselbildError(
      ErrorCodes.TOO_MANY_CHUNKS,
      `Payload needs ${total} chunks; the envelope supports at most ${MAX_CHUNKS}`,
      { total, max: MAX_CHUNKS },
    );
  }
  const envelopes = [];
  for (let index = 0; index < total; index++) {
    const offset = index * DATA_PER_CHUNK;
    const chunk = blob.subarray(offset, Math.min(offset + DATA_PER_CHUNK, blob.length));
    const envelope = new Uint8Array(HEADER_SIZE + chunk.length);
    envelope[0] = index;
    envelope[1] = total;
    envelope[2] = (chunk.length >>> 8) & 0xff;
    envelope[3] = chunk.length & 0xff;
    envelope.set(chunk, HEADER_SIZE);
    envelopes.push(envelope);
  }
  return envelopes;
}

/**
 * Validate and parse one envelope.
 * @param {Uint8Array} envelope
 * @returns {{index:number,total:number,chunk:Uint8Array}}
 */
export function parseEnvelope(envelope) {
  if (!(envelope instanceof Uint8Array) || envelope.length < HEADER_SIZE) {
    throw new SchlusselbildError(ErrorCodes.ENVELOPE_TOO_SHORT, "QR payload is shorter than the 4-byte header", {
      length: envelope ? envelope.length : 0,
    });
  }
  const index = envelope[0];
  const total = envelope[1];
  const declaredLength = (envelope[2] << 8) | envelope[3];
  const actualLength = envelope.length - HEADER_SIZE;

  if (actualLength !== declaredLength) {
    throw new SchlusselbildError(
      ErrorCodes.ENVELOPE_BAD_LENGTH,
      `Chunk ${index}: header declares ${declaredLength} bytes but the QR carries ${actualLength}`,
      { index, declaredLength, actualLength },
    );
  }
  if (actualLength > DATA_PER_CHUNK) {
    throw new SchlusselbildError(
      ErrorCodes.ENVELOPE_CHUNK_TOO_LONG,
      `Chunk ${index}: ${actualLength} bytes exceeds the ${DATA_PER_CHUNK}-byte chunk size`,
      { index, length: actualLength },
    );
  }
  if (total === 0) {
    throw new SchlusselbildError(ErrorCodes.ENVELOPE_ZERO_TOTAL, "Envelope declares a total of zero chunks");
  }
  if (index >= total) {
    throw new SchlusselbildError(
      ErrorCodes.ENVELOPE_INDEX_RANGE,
      `Chunk index ${index} is out of range for a ${total}-chunk page`,
      { index, total },
    );
  }
  return { index, total, chunk: envelope.slice(HEADER_SIZE) };
}

/**
 * Reassemble a complete, order-independent set of envelopes into the blob.
 * Identical duplicate chunks are tolerated; conflicting duplicates are not.
 * @param {Iterable<Uint8Array>} envelopes
 * @returns {Uint8Array}
 */
export function reassemble(envelopes) {
  const frames = new Map();
  let total = -1;
  let count = 0;

  for (const envelope of envelopes) {
    count++;
    const parsed = parseEnvelope(envelope);
    if (total < 0) {
      total = parsed.total;
    } else if (parsed.total !== total) {
      throw new SchlusselbildError(
        ErrorCodes.ENVELOPE_INCONSISTENT_TOTAL,
        `Inconsistent chunk total (${parsed.total} vs ${total})`,
        { expected: total, actual: parsed.total },
      );
    }
    const existing = frames.get(parsed.index);
    if (existing) {
      if (!bytesEqual(existing, parsed.chunk)) {
        throw new SchlusselbildError(
          ErrorCodes.ENVELOPE_CONFLICT,
          `Conflicting data for chunk index ${parsed.index}`,
          { index: parsed.index },
        );
      }
      continue;
    }
    frames.set(parsed.index, parsed.chunk);
  }

  if (total < 0) {
    throw new SchlusselbildError(ErrorCodes.ENVELOPE_EMPTY, "No envelopes were supplied");
  }
  const missing = [];
  for (let i = 0; i < total; i++) {
    if (!frames.has(i)) missing.push(i);
  }
  if (missing.length > 0) {
    throw new SchlusselbildError(
      ErrorCodes.ENVELOPE_MISSING,
      `Missing chunk indices: ${missing.join(", ")}`,
      { missing, total, have: frames.size },
    );
  }
  const parts = [];
  for (let i = 0; i < total; i++) parts.push(frames.get(i));
  return concatBytes(parts);
}

/**
 * Collects chunks incrementally across frames. A multi-QR page normally does
 * not fit in one passthrough frame, so the scanner keeps what it has seen and
 * completes the set as the viewer pans across the page.
 *
 * - A chunk from a page with a different `total` starts a fresh collection.
 * - A conflicting chunk for an index already held is treated as a new page:
 *   the collection resets and restarts from the new chunk.
 * - Once a set is complete the caller must call reset() (the scanner does so
 *   after the decrypt attempt, whether it authenticated or not).
 */
export class ChunkCollector {
  constructor() {
    this.reset();
  }

  reset() {
    this.total = null;
    this.frames = new Map();
    this.resets = 0;
  }

  get have() {
    return this.frames.size;
  }

  get isCollecting() {
    return this.total !== null && this.frames.size < this.total;
  }

  get progress() {
    return { have: this.frames.size, total: this.total === null ? 0 : this.total };
  }

  missing() {
    if (this.total === null) return [];
    const out = [];
    for (let i = 0; i < this.total; i++) {
      if (!this.frames.has(i)) out.push(i);
    }
    return out;
  }

  indices() {
    return Array.from(this.frames.keys()).sort((a, b) => a - b);
  }

  /**
   * Add one envelope.
   * @param {Uint8Array} envelope
   * @returns {{status:"collecting"|"complete", have:number, total:number, added:boolean, restarted:boolean, missing:number[]}}
   */
  add(envelope) {
    const parsed = parseEnvelope(envelope);
    let added = false;
    let restarted = false;

    if (this.total === null) {
      this.total = parsed.total;
    } else if (parsed.total !== this.total) {
      this._restart(parsed.total);
      restarted = true;
    }

    const existing = this.frames.get(parsed.index);
    if (existing) {
      if (!bytesEqual(existing, parsed.chunk)) {
        // Same index, different bytes: this is another page (or a misread).
        this._restart(parsed.total);
        this.frames.set(parsed.index, parsed.chunk);
        added = true;
        restarted = true;
      }
      // Identical duplicate: nothing new.
    } else {
      this.frames.set(parsed.index, parsed.chunk);
      added = true;
    }

    const have = this.frames.size;
    const complete = have === this.total;
    return {
      status: complete ? "complete" : "collecting",
      have,
      total: this.total,
      added,
      restarted,
      missing: complete ? [] : this.missing(),
    };
  }

  /** Blob from the completed set. Throws ENVELOPE_MISSING if incomplete. */
  blob() {
    if (this.total === null || this.frames.size !== this.total) {
      throw new SchlusselbildError(ErrorCodes.ENVELOPE_MISSING, "Chunk set is not complete", {
        missing: this.missing(),
        total: this.total === null ? 0 : this.total,
        have: this.frames.size,
      });
    }
    const parts = [];
    for (let i = 0; i < this.total; i++) parts.push(this.frames.get(i));
    return concatBytes(parts);
  }

  _restart(total) {
    this.total = total;
    this.frames = new Map();
    this.resets++;
  }
}
