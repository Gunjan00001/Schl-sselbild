// QR decoding through zxing-wasm's reader build (vendored, no network).
// `readBarcodes` returns every symbol it finds in one image and exposes the
// exact raw payload bytes in `result.bytes`, which is what the binary
// envelope needs (text decoding would corrupt bytes above 0x7f).

import { prepareZXingModule, readBarcodes } from "../../vendor/zxing-wasm/es/reader/index.js";

export const DEFAULT_WASM_PATH = "vendor/zxing-wasm/reader/zxing_reader.wasm";
const APP_MODULE_URL = new URL("../../", import.meta.url);
const IS_NODE =
  typeof process !== "undefined" && !!(process.versions && process.versions.node) && typeof window === "undefined";

let wasmLocation = null;

function defaultWasmLocation() {
  const url = new URL(DEFAULT_WASM_PATH, APP_MODULE_URL);
  if (IS_NODE) {
    return decodeURIComponent(url.pathname);
  }
  return url.href;
}

async function ensureConfigured() {
  if (wasmLocation) return;
  const location = defaultWasmLocation();
  wasmLocation = location;
  const overrides = {
    locateFile: (path, prefix) => (path.endsWith(".wasm") ? location : prefix + path),
  };
  if (IS_NODE) {
    // Node's Emscripten glue has no fetch() for plain paths: hand it the bytes.
    const { readFileSync } = await import("node:fs");
    overrides.wasmBinary = readFileSync(location);
  }
  prepareZXingModule({ overrides });
}

/**
 * Point the decoder at a specific zxing_reader.wasm. Called automatically with
 * the vendored copy on first use; tests/embedders may override it.
 * @param {{wasmLocation?: string}} [options]
 */
export function configureQrDecoder({ wasmLocation: requested } = {}) {
  const location = requested || defaultWasmLocation();
  wasmLocation = location;
  const overrides = {
    locateFile: (path, prefix) => (path.endsWith(".wasm") ? location : prefix + path),
  };
  prepareZXingModule({ overrides });
}

/**
 * Decoder profiles. Live scanning starts with `quick` and periodically spends
 * a frame on `balanced`/`thorough`; imported images use `thorough`.
 */
export const DECODE_PROFILES = Object.freeze({
  quick: Object.freeze({
    formats: ["QRCode"],
    tryHarder: false,
    tryRotate: true,
    tryInvert: false,
    tryDownscale: true,
    tryDenoise: false,
    maxNumberOfSymbols: 0,
  }),
  balanced: Object.freeze({
    formats: ["QRCode"],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    tryDenoise: false,
    maxNumberOfSymbols: 0,
  }),
  thorough: Object.freeze({
    formats: ["QRCode"],
    tryHarder: true,
    tryRotate: true,
    tryInvert: true,
    tryDownscale: true,
    tryDenoise: true,
    maxNumberOfSymbols: 0,
  }),
});

/**
 * Decode every QR code in an image.
 * @param {{width:number,height:number,data:Uint8ClampedArray}} imageData RGBA pixels
 * @param {{profile?: "quick"|"balanced"|"thorough"}} [options]
 * @returns {Promise<Array<{bytes:Uint8Array,text:string,rotation:number,isInverted:boolean}>>}
 */
export async function decodeQrRgba(imageData, { profile = "balanced" } = {}) {
  await ensureConfigured();
  const readerOptions = DECODE_PROFILES[profile] || DECODE_PROFILES.balanced;
  const results = await readBarcodes(imageData, readerOptions);
  const out = [];
  for (const result of results) {
    if (!result || result.isValid === false || !result.bytes) continue;
    out.push({
      // `bytes` may be a view into wasm memory that the next call reuses.
      bytes: Uint8Array.from(result.bytes),
      text: result.text || "",
      rotation: result.rotation || 0,
      isInverted: !!result.isInverted,
    });
  }
  return out;
}

/** Force the wasm module to load (so the first real scan is not slower). */
export async function warmupQrDecoder() {
  await ensureConfigured();
  const blank = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(255) };
  await readBarcodes(blank, DECODE_PROFILES.quick);
}
