// Page layer: secret -> printable QR page, and page image -> secret.
//
// Layout constants are frozen to match legacy/python (compose_page.py) and the
// archived Quest port (PageLayout.cs): 48 px margin, 36 px gutter, 24 px title
// gap, 3 QR columns, 10 px modules, 4-module quiet zone. The title band is
// cosmetic and rendered through an injectable renderer: the headless default
// uses the same 5x7 bitmap font as the Unity port, while the browser passes a
// canvas text renderer for crisp type.

import { aesGcmDecrypt, aesGcmEncrypt, BLOB_HEADER_SIZE, KEY_SIZE } from "./crypto.js";
import { ErrorCodes, SchlusselbildError, isEnvelopeFailure } from "./errors.js";
import { HEADER_SIZE, MAX_CHUNKS, chunkCount, parseEnvelope, reassemble, splitBlob } from "./envelope.js";
import { ADVANCE, GLYPH_HEIGHT, GLYPH_WIDTH, isGlyphSet } from "./page-font.js";
import { BLACK, Raster } from "./raster.js";
import { QR_MODULE_SIZE, QR_QUIET_ZONE_MODULES, encodeQrMatrix, renderQrTile } from "./qr.js";
import { decodeQrRgba } from "./qr-decode.js";

export const PageLayout = Object.freeze({
  pageMargin: 48,
  qrGap: 36,
  titleGap: 24,
  gridCols: 3,
  defaultTitle: "Kitsune - encrypted page (unreadable without the key)",
  moduleSize: QR_MODULE_SIZE,
  quietZone: QR_QUIET_ZONE_MODULES,
  minTitleScale: 1,
  maxTitleScale: 3,
});

export const MAX_SECRET_CHARS = 16384; // UI guard; wire limit is ~65 KB of UTF-8

export function gridDimensions(itemCount, cols = PageLayout.gridCols) {
  const c = itemCount <= 0 ? 1 : Math.max(1, Math.min(cols, itemCount));
  const rows = itemCount <= 0 ? 0 : Math.ceil(itemCount / c);
  return { cols: c, rows };
}

export function titleScaleFor(gridWidth, titleLength) {
  if (gridWidth <= 0 || titleLength <= 0) return PageLayout.minTitleScale;
  const scale = Math.floor(gridWidth / (titleLength * ADVANCE));
  return Math.max(PageLayout.minTitleScale, Math.min(PageLayout.maxTitleScale, scale));
}

/**
 * Headless title renderer (5x7 bitmap font, scales 1x-3x to fit the grid).
 * Interface: { measure(title, gridWidth) -> {height}, draw(raster, title, x, y, gridWidth) }
 */
export const bitmapTitleRenderer = {
  measure(title, gridWidth) {
    const text = String(title || "");
    if (!text) return { height: 0 };
    return { height: GLYPH_HEIGHT * titleScaleFor(gridWidth, text.length) };
  },
  draw(raster, title, x, y, gridWidth) {
    const text = String(title || "");
    if (!text) return;
    const scale = titleScaleFor(gridWidth, text.length);
    let penX = x;
    for (let i = 0; i < text.length; i++) {
      const character = text[i];
      for (let gy = 0; gy < GLYPH_HEIGHT; gy++) {
        for (let gx = 0; gx < GLYPH_WIDTH; gx++) {
          if (!isGlyphSet(character, gx, gy)) continue;
          raster.fillRect(penX + gx * scale, y + gy * scale, scale, scale, BLACK);
        }
      }
      penX += ADVANCE * scale;
    }
  },
};

/**
 * Encrypt a secret and compose the QR page.
 * @param {string} secret
 * @param {Uint8Array} key 32 bytes
 * @param {{title?:string, titleRenderer?:{measure:Function,draw:Function}, nonce?:Uint8Array}} [options]
 * @returns {Promise<{raster:Raster, chunks:number, blobLength:number, layout:object}>}
 */
export async function composePage(secret, key, options = {}) {
  if (typeof secret !== "string") {
    throw new SchlusselbildError(ErrorCodes.EMPTY_SECRET, "Secret must be a string");
  }
  if (!(key instanceof Uint8Array) || key.length !== KEY_SIZE) {
    throw new SchlusselbildError(ErrorCodes.KEY_INVALID_LENGTH, `Key must be ${KEY_SIZE} bytes`);
  }
  const title = options.title === undefined ? PageLayout.defaultTitle : String(options.title);
  const titleRenderer = options.titleRenderer || bitmapTitleRenderer;

  const blob = await aesGcmEncrypt(secret, key, options.nonce);
  const envelopes = splitBlob(blob);
  const tiles = envelopes.map((envelope) => renderQrTile(encodeQrMatrix(envelope), {
    moduleSize: PageLayout.moduleSize,
    quietZone: PageLayout.quietZone,
  }));

  const cellWidth = Math.max(...tiles.map((tile) => tile.width));
  const cellHeight = Math.max(...tiles.map((tile) => tile.height));
  const { cols, rows } = gridDimensions(tiles.length);
  const gridWidth = cols * cellWidth + (cols - 1) * PageLayout.qrGap;
  const gridHeight = rows * cellHeight + (rows - 1) * PageLayout.qrGap;

  const measured = titleRenderer.measure(title, gridWidth) || { height: 0 };
  const titleHeight = Math.max(0, Math.round(measured.height));
  const gridTop = PageLayout.pageMargin + titleHeight + (titleHeight > 0 ? PageLayout.titleGap : 0);
  const pageWidth = gridWidth + 2 * PageLayout.pageMargin;
  const pageHeight = PageLayout.pageMargin + titleHeight + (titleHeight > 0 ? PageLayout.titleGap : 0) + gridHeight + PageLayout.pageMargin;

  const raster = Raster.white(pageWidth, pageHeight);
  if (title && titleHeight > 0) {
    titleRenderer.draw(raster, title, PageLayout.pageMargin, PageLayout.pageMargin, gridWidth);
  }

  for (let i = 0; i < tiles.length; i++) {
    const row = Math.floor(i / cols);
    const column = i % cols;
    const cellX = PageLayout.pageMargin + column * (cellWidth + PageLayout.qrGap);
    const cellY = gridTop + row * (cellHeight + PageLayout.qrGap);
    const offsetX = cellX + Math.max(0, Math.floor((cellWidth - tiles[i].width) / 2));
    const offsetY = cellY + Math.max(0, Math.floor((cellHeight - tiles[i].height) / 2));
    raster.blit(tiles[i], offsetX, offsetY);
  }

  return {
    raster,
    chunks: tiles.length,
    blobLength: blob.length,
    layout: {
      pageMargin: PageLayout.pageMargin,
      qrGap: PageLayout.qrGap,
      titleGap: PageLayout.titleGap,
      pageWidth,
      pageHeight,
      cols,
      rows,
      cellWidth,
      cellHeight,
      gridWidth,
      gridHeight,
      titleHeight,
      gridTop,
    },
  };
}

/**
 * Sort decoded QR payloads into valid envelopes, malformed candidates and
 * strays. Only payloads whose 4-byte header is self-consistent count as
 * envelopes; anything else is a foreign QR, so a random website QR never
 * produces a scary low-level "chunk length" error.
 */
export function envelopesFromResults(results) {
  const envelopes = [];
  const malformed = [];
  let stray = 0;
  for (const result of results) {
    const bytes = result && result.bytes;
    if (!bytes || bytes.length < HEADER_SIZE) {
      stray++;
      continue;
    }
    try {
      parseEnvelope(bytes);
      envelopes.push(bytes);
    } catch (error) {
      if (!isEnvelopeFailure(error)) throw error;
      malformed.push({ code: error.code, message: error.message, raw: bytes });
    }
  }
  return { envelopes, malformed, stray };
}

/**
 * Decode a page image: every QR -> envelopes -> reassemble -> AES-GCM decrypt.
 * @param {{width:number,height:number,data:Uint8ClampedArray}} imageData RGBA
 * @param {Uint8Array} key
 * @param {{profiles?: string[], decode?: Function}} [options]
 * @returns {Promise<{plaintext:string, chunks:number, blobLength:number, ms:number}>}
 */
export async function decodePageImage(imageData, key, options = {}) {
  const started = now();
  const decode = options.decode || decodeQrRgba;
  const profiles = options.profiles || ["thorough"];

  let envelopes = [];
  let foreignPayloads = 0;
  for (const profile of profiles) {
    const results = await decode(imageData, { profile });
    const extracted = envelopesFromResults(results);
    envelopes = extracted.envelopes;
    foreignPayloads = extracted.stray + extracted.malformed.length;
    if (envelopes.length > 0) break;
    if (profile === profiles[profiles.length - 1] && results.length > 0) break;
  }

  if (envelopes.length === 0) {
    if (foreignPayloads > 0) {
      throw new SchlusselbildError(ErrorCodes.NOT_AN_ENVELOPE, "QR code found, but it is not a Schlüsselbild page");
    }
    throw new SchlusselbildError(ErrorCodes.NO_QR_FOUND, "No QR codes found in the image");
  }

  const blob = reassemble(envelopes);
  if (blob.length < BLOB_HEADER_SIZE) {
    throw new SchlusselbildError(ErrorCodes.BLOB_TOO_SHORT, "Reassembled blob is too short to hold nonce + tag");
  }
  const plaintext = await aesGcmDecrypt(blob, key);
  return { plaintext, chunks: envelopes.length, blobLength: blob.length, ms: now() - started };
}

/** Largest secret (in UTF-8 bytes) that still fits in 255 chunks. */
export const MAX_PLAINTEXT_BYTES = MAX_CHUNKS * 256 - BLOB_HEADER_SIZE;

/** Estimate how many QR codes a secret will need (before encrypting). */
export function estimateChunks(secret) {
  const bytes = new TextEncoder().encode(String(secret || "")).length;
  return chunkCount(bytes + BLOB_HEADER_SIZE);
}

export function secretsFit(secret) {
  return new TextEncoder().encode(String(secret || "")).length <= MAX_PLAINTEXT_BYTES;
}

function now() {
  return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
}
