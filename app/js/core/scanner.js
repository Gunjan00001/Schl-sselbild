// The scan engine: one camera frame in, one clear status out.
//
//   frame (RGBA) ──▶ QR decode (profiled passes) ──▶ envelopes ──▶ ChunkCollector
//        │                                               │
//        │                                   complete? ──┴──▶ AES-256-GCM ──▶ plaintext
//        │                                       │
//        └─ nothing / partial ◀──────────────────┘
//
// What makes it sturdier than a one-frame decoder:
//   * chunks are accumulated ACROSS frames, so a multi-QR page that never fits
//     in one passthrough view still completes as the viewer pans over it;
//   * a frame is tried with a cheap profile first and only re-tried with the
//     slower thorough profile when nothing was found (or on scheduled frames);
//   * every failure mode (no QR, partial page, stray QR, tampered page, wrong
//     key, conflicting pages) returns a structured status and never throws
//     into the camera loop; only a complete, authenticated page yields text.

import { aesGcmDecrypt, KEY_SIZE } from "./crypto.js";
import { ChunkCollector } from "./envelope.js";
import { envelopesFromResults } from "./page.js";
import { ErrorCodes, SchlusselbildError, isEnvelopeFailure } from "./errors.js";
import { decodeQrRgba } from "./qr-decode.js";

export const ScanStatus = Object.freeze({
  NO_QR: "no-qr",
  COLLECTING: "collecting",
  DECODED: "decoded",
  INVALID: "invalid",
});

/** How many profiles each live frame gets, by sensitivity setting. */
export const SCAN_MODES = Object.freeze({
  quick: Object.freeze({ thoroughEvery: 10 }),
  balanced: Object.freeze({ thoroughEvery: 4 }),
  thorough: Object.freeze({ thoroughEvery: 1 }),
});

/**
 * Profiles to run for frame `frameIndex` (0-based) in a given scan mode.
 * A profile list is tried in order and stops at the first one that finds any QR.
 * @param {"quick"|"balanced"|"thorough"} mode
 * @param {number} frameIndex
 * @returns {string[]}
 */
export function profilesForFrame(mode, frameIndex) {
  const config = SCAN_MODES[mode] || SCAN_MODES.balanced;
  if (config.thoroughEvery <= 1) {
    return frameIndex % 2 === 0 ? ["thorough"] : ["balanced", "thorough"];
  }
  if (frameIndex % config.thoroughEvery === 0) return ["quick", "thorough"];
  return ["quick"];
}

export class FrameScanner {
  /**
   * @param {{key?: Uint8Array|null, decode?: Function, collector?: ChunkCollector}} [options]
   */
  constructor({ key = null, decode = decodeQrRgba, collector = new ChunkCollector() } = {}) {
    if (key !== null) this.setKey(key);
    else this.key = null;
    this.decode = decode;
    this.collector = collector;
    this.framesProcessed = 0;
  }

  setKey(key) {
    if (key === null || key === undefined) {
      this.key = null;
      return;
    }
    if (!(key instanceof Uint8Array) || key.length !== KEY_SIZE) {
      throw new SchlusselbildError(ErrorCodes.KEY_INVALID_LENGTH, `Key must be ${KEY_SIZE} bytes`);
    }
    this.key = key;
  }

  /** Forget partial chunks (e.g. when the camera stops or the page changes). */
  reset() {
    this.collector.reset();
  }

  get progress() {
    return this.collector.progress;
  }

  /**
   * Process one RGBA frame.
   *
   * Live frames call this with one profile (or a short list) and stop at the
   * first profile that sees any QR. Still images (imported PNGs, demo pages,
   * self-tests) pass `mergeProfiles: true`: every profile is run and the
   * envelopes they find are UNIONED, so a QR that only the thorough pass can
   * read still completes a page whose other QRs the balanced pass already saw.
   *
   * @param {{width:number,height:number,data:Uint8ClampedArray}} imageData
   * @param {{profiles?: string[], mergeProfiles?: boolean}} [options]
   * @returns {Promise<object>} structured scan result — never throws for bad pages
   */
  async processFrame(imageData, { profiles = ["quick"], mergeProfiles = false } = {}) {
    const started = now();
    const collector = this.collector;
    this.framesProcessed++;

    const envelopes = [];
    const malformed = [];
    let stray = 0;
    let usedProfile = null;
    const tried = [];

    for (const profile of profiles) {
      tried.push(profile);
      const results = await this.decode(imageData, { profile });
      usedProfile = profile;
      const extracted = envelopesFromResults(results);
      if (mergeProfiles) {
        // Union across passes; identical chunks are harmless duplicates.
        for (const envelope of extracted.envelopes) envelopes.push(envelope);
        for (const bad of extracted.malformed) malformed.push(bad);
        stray = Math.max(stray, extracted.stray);
        continue;
      }
      envelopes.length = 0;
      malformed.length = 0;
      for (const envelope of extracted.envelopes) envelopes.push(envelope);
      for (const bad of extracted.malformed) malformed.push(bad);
      stray = extracted.stray;
      if (results.length > 0) break; // found a QR (ours or foreign): stop trying
    }

    let newChunks = 0;
    let restarted = false;
    const envelopeErrors = malformed.map(({ code, message }) => ({ code, message }));
    const restartedBefore = collector.resets;
    const foundOnFrame = envelopes.length > 0 || malformed.length > 0 || stray > 0;

    for (const envelope of envelopes) {
      try {
        const outcome = collector.add(envelope);
        if (outcome.added) newChunks++;
        if (outcome.restarted) restarted = true;
      } catch (error) {
        if (!isEnvelopeFailure(error)) throw error;
        envelopeErrors.push({ code: error.code, message: error.message });
      }
    }
    if (collector.resets > restartedBefore) restarted = true;

    const progress = {
      have: collector.have,
      total: collector.total === null ? 0 : collector.total,
      missing: collector.missing(),
    };
    const base = {
      have: progress.have,
      total: progress.total,
      missing: progress.missing,
      newChunks,
      restarted,
      // QR codes seen on this frame that are not valid Schlüsselbild envelopes
      // (short URL-sized strays plus payloads with a broken envelope header).
      stray: stray + malformed.length,
      foundOnFrame,
      envelopeErrors,
      profile: usedProfile,
      profiles: tried,
      ms: now() - started,
    };

    // A complete set: authenticate it. Whether it passes or fails, the set is
    // consumed so the next frame starts a fresh page.
    if (collector.total !== null && collector.have === collector.total) {
      const blob = collector.blob();
      collector.reset();
      if (!this.key) {
        return invalid(base, ErrorCodes.KEY_MISSING, "No key loaded — import or generate a key first", {
          chunkCount: progress.total,
          blobLength: blob.length,
        });
      }
      try {
        const plaintext = await aesGcmDecrypt(blob, this.key);
        return {
          ...base,
          status: ScanStatus.DECODED,
          plaintext,
          chunkCount: progress.total,
          blobLength: blob.length,
          have: 0,
          total: 0,
          missing: [],
        };
      } catch (error) {
        if (!(error instanceof SchlusselbildError)) throw error;
        return invalid(base, error.code, error.message, {
          chunkCount: progress.total,
          blobLength: blob.length,
          have: 0,
          total: 0,
          missing: [],
        });
      }
    }

    // Partial set in progress: the overall scan state stays "collecting" even
    // on frames that found nothing new (foundOnFrame tells the two apart).
    if (collector.have > 0) {
      return { ...base, status: ScanStatus.COLLECTING };
    }

    // QR payloads were read but none had a self-consistent envelope header:
    // it is some other QR code, not a damaged Schlüsselbild chunk. Keep the
    // low-level header reason in `cause` for diagnostics.
    if (stray > 0 || malformed.length > 0) {
      return invalid(base, ErrorCodes.NOT_AN_ENVELOPE, "QR code found, but it is not a Schlüsselbild page", {
        cause: malformed.length > 0 ? { code: malformed[0].code, message: malformed[0].message } : null,
      });
    }

    return { ...base, status: ScanStatus.NO_QR };
  }
}

function invalid(base, reason, message, extra = {}) {
  return { ...base, ...extra, status: ScanStatus.INVALID, reason, message };
}

function now() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}
