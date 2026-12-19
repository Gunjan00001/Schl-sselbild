// Browser-side scan loop: pulls frames from the <video>, downscales them on a
// hidden canvas, feeds the engine's FrameScanner and reports progress.
// Preview stays smooth because only the hidden canvas is sampled, and the loop
// is single-flight: the next timeout is scheduled after a decode completes.

import { profilesForFrame } from "../core/scanner.js";

export const MAX_DECODE_EDGE = 1280;
/** Thorough passes get the camera's full resolution so small/distant QRs survive. */
export const MAX_THOROUGH_EDGE = 1920;
const BASE_INTERVAL_MS = 55;

/** Long-edge cap for a frame decoded with `profiles`. */
export function decodeEdgeFor(profiles) {
  return Array.isArray(profiles) && profiles.includes("thorough") ? MAX_THOROUGH_EDGE : MAX_DECODE_EDGE;
}

export class ScanLoop {
  /**
   * @param {{scanner: object, video: HTMLVideoElement, getSensitivity: () => string,
   *          onUpdate?: Function, onResult: Function}} options
   */
  constructor({ scanner, video, getSensitivity, onUpdate, onResult }) {
    this.scanner = scanner;
    this.video = video;
    this.getSensitivity = getSensitivity || (() => "balanced");
    this.onUpdate = onUpdate || (() => {});
    this.onResult = onResult || (() => {});
    this.running = false;
    this.frameIndex = 0;
    this.timer = null;
    this.canvas = null; // created lazily in start() so constructing the loop needs no DOM
    this.ctx = null;
    this.stats = { fps: 0, emaMs: 0, frames: 0, windowStart: 0, windowFrames: 0 };
  }

  _ensureCanvas() {
    if (this.canvas) return;
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.frameIndex = 0;
    this._ensureCanvas();
    const now = time();
    this.stats = { fps: 0, emaMs: 0, frames: 0, windowStart: now, windowFrames: 0 };
    this._schedule(0);
  }

  stop() {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  _schedule(delay) {
    this.timer = setTimeout(() => {
      this._tick().catch((error) => {
        if (this.running) this.onResult({ status: "error", error });
      });
    }, delay);
  }

  async _tick() {
    if (!this.running) return;
    const started = time();
    const video = this.video;

    if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      const profiles = profilesForFrame(this.getSensitivity(), this.frameIndex++);
      const longEdge = Math.max(video.videoWidth, video.videoHeight);
      const scale = Math.min(1, decodeEdgeFor(profiles) / longEdge);
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
      this.ctx.drawImage(video, 0, 0, width, height);
      const image = this.ctx.getImageData(0, 0, width, height);

      const result = await this.scanner.processFrame(image, { profiles });
      if (!this.running) return;

      this._updateStats(started, result);
      this.onUpdate({ stats: { ...this.stats }, result });
      this.onResult(result);
      if (result && result.status === "decoded") {
        this.stop();
        return;
      }
    }

    if (this.running) {
      const elapsed = time() - started;
      this._schedule(Math.max(8, BASE_INTERVAL_MS - elapsed));
    }
  }

  _updateStats(started, result) {
    const now = time();
    const stats = this.stats;
    stats.frames++;
    stats.windowFrames++;
    stats.emaMs = stats.emaMs === 0 ? result.ms : stats.emaMs * 0.8 + result.ms * 0.2;
    const windowElapsed = now - stats.windowStart;
    if (windowElapsed >= 500) {
      stats.fps = Math.round((stats.windowFrames * 1000) / windowElapsed);
      stats.windowFrames = 0;
      stats.windowStart = now;
    }
    stats.lastTotalMs = now - started;
  }
}

/** Decode an imported image file (or blob) at up to `maxEdge` on the long side. */
export async function imageFileToRgba(file, maxEdge = 2000) {
  const bitmap = await loadBitmap(file);
  const longEdge = Math.max(bitmap.width, bitmap.height);
  const scale = Math.min(1, maxEdge / longEdge);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  if (bitmap.close) bitmap.close();
  return ctx.getImageData(0, 0, width, height);
}

async function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      /* fall back to <img> decoding below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("The image could not be decoded"));
      image.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function time() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}
