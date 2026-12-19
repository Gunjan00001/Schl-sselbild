// QR encoding: envelope bytes -> module matrix -> RGBA tile.
// Uses qrcode-generator's default byte mapper (charCode & 0xff), so arbitrary
// ciphertext bytes survive untouched — the same "raw bytes in byte mode, ECC
// level H" rule as legacy/python (qrcode + PIL) and the Quest port (ZXing.Net).

import qrcode from "../../vendor/qrcode-generator/qrcode.mjs";
import { bytesToBinaryString } from "./bytes.js";
import { BLACK, Raster, WHITE } from "./raster.js";

export const QR_ERROR_CORRECTION = "H";
export const QR_MODULE_SIZE = 10;
export const QR_QUIET_ZONE_MODULES = 4;

/**
 * Encode raw bytes into a QR module matrix.
 * @param {Uint8Array} bytes
 * @param {{ecc?: "L"|"M"|"Q"|"H"}} [options]
 * @returns {{size:number, version:number, rows:Uint8Array[]}} rows[y][x] = 1 for dark
 */
export function encodeQrMatrix(bytes, { ecc = QR_ERROR_CORRECTION } = {}) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("QR payload must be a Uint8Array");
  }
  const qr = qrcode(0, ecc); // type 0 = pick the smallest version that fits
  qr.addData(bytesToBinaryString(bytes), "Byte");
  qr.make();
  const size = qr.getModuleCount();
  const rows = new Array(size);
  for (let y = 0; y < size; y++) {
    const row = new Uint8Array(size);
    for (let x = 0; x < size; x++) {
      row[x] = qr.isDark(y, x) ? 1 : 0;
    }
    rows[y] = row;
  }
  const version = (size - 17) / 4;
  return { size, version, rows };
}

/** Module count (excluding the quiet zone) of a QR for `byteLength` payload. */
export function qrVersionFor(bytes, options) {
  return encodeQrMatrix(bytes, options).version;
}

/**
 * Render a module matrix to an RGBA tile with a white quiet zone, matching
 * the Python oracle's per-QR PNG size: (modules + 2*4) * 10 px.
 * @param {{size:number, rows:Uint8Array[]}} matrix
 * @param {{moduleSize?:number, quietZone?:number}} [options]
 * @returns {Raster}
 */
export function renderQrTile(matrix, { moduleSize = QR_MODULE_SIZE, quietZone = QR_QUIET_ZONE_MODULES } = {}) {
  const gridSize = matrix.size + quietZone * 2;
  const pixels = gridSize * moduleSize;
  const raster = new Raster(pixels, pixels);
  raster.fill(WHITE);
  for (let my = 0; my < matrix.size; my++) {
    const row = matrix.rows[my];
    const py = (my + quietZone) * moduleSize;
    let runStart = -1;
    for (let mx = 0; mx <= matrix.size; mx++) {
      const dark = mx < matrix.size && row[mx] === 1;
      if (dark && runStart < 0) {
        runStart = mx;
      } else if (!dark && runStart >= 0) {
        raster.fillRect((runStart + quietZone) * moduleSize, py, (mx - runStart) * moduleSize, moduleSize, BLACK);
        runStart = -1;
      }
    }
  }
  return raster;
}

/** Convenience: bytes -> RGBA QR tile. */
export function encodeQrTile(bytes, options = {}) {
  const matrix = encodeQrMatrix(bytes, options);
  return { matrix, raster: renderQrTile(matrix, options) };
}
