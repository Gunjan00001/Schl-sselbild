// Builds a Y4M (YUV4MPEG2, I420) video from RGBA frames so Chrome's fake
// webcam (--use-file-for-fake-video-capture) can play a real QR page into the
// app. Each frame is a Raster-like {width, height, data}.

import { writeFileSync } from "node:fs";
import { Raster, WHITE } from "../../app/js/core/raster.js";

/** Place `raster` centred on a canvas with a light backdrop, scaled to fit. */
export function frameFromRaster(raster, width = 1280, height = 720, { background = 236, maxFill = 0.92 } = {}) {
  const canvas = Raster.white(width, height);
  canvas.fill([background, background, background, 255]);
  const scale = Math.min((width * maxFill) / raster.width, (height * maxFill) / raster.height);
  const w = Math.max(1, Math.round(raster.width * scale));
  const h = Math.max(1, Math.round(raster.height * scale));
  const resized = w === raster.width && h === raster.height ? raster : raster.resizeArea(w, h);
  canvas.blit(resized, Math.round((width - w) / 2), Math.round((height - h) / 2));
  return canvas;
}

/** Convert one RGBA frame to I420 planes (BT.601 limited range). */
export function rgbaToI420(raster) {
  const { width, height, data } = raster;
  if (width % 2 || height % 2) throw new Error("I420 needs even dimensions");
  const y = Buffer.alloc(width * height);
  const u = Buffer.alloc((width / 2) * (height / 2));
  const v = Buffer.alloc((width / 2) * (height / 2));
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    y[i] = Math.max(0, Math.min(255, Math.round(16 + (lum * 219) / 255)));
  }
  for (let cy = 0; cy < height / 2; cy++) {
    for (let cx = 0; cx < width / 2; cx++) {
      let sumU = 0;
      let sumV = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const p = ((cy * 2 + dy) * width + cx * 2 + dx) * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          sumU += -0.169 * r - 0.331 * g + 0.5 * b;
          sumV += 0.5 * r - 0.419 * g - 0.081 * b;
        }
      }
      const avgU = sumU / 4;
      const avgV = sumV / 4;
      u[cy * (width / 2) + cx] = Math.max(0, Math.min(255, Math.round(128 + avgU * 0.878)));
      v[cy * (width / 2) + cx] = Math.max(0, Math.min(255, Math.round(128 + avgV * 0.878)));
    }
  }
  return { y, u, v };
}

/**
 * Write a Y4M file where each entry of `shots` ({ frames: Raster, repeat: n })
 * is shown for `repeat` frames. Chrome loops the file.
 */
export function writeY4m(path, shots, { fps = 30 } = {}) {
  const { width, height } = shots[0].frames;
  const parts = [Buffer.from(`YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`)];
  for (const shot of shots) {
    const { y, u, v } = rgbaToI420(shot.frames);
    const header = Buffer.from("FRAME\n");
    for (let i = 0; i < (shot.repeat || 1); i++) {
      parts.push(header, y, u, v);
    }
  }
  writeFileSync(path, Buffer.concat(parts));
  return path;
}

export { WHITE };
