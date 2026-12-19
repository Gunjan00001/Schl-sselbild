// A tiny RGBA pixel buffer with the few operations the engine needs (fill,
// blit, crop, pad, box-filter downscale). Core stays free of canvas/DOM so the
// whole pipeline runs unchanged in Node tests and in the browser.

export const WHITE = [255, 255, 255, 255];
export const BLACK = [0, 0, 0, 255];

export class Raster {
  /**
   * @param {number} width
   * @param {number} height
   * @param {Uint8ClampedArray} [data] RGBA, length width*height*4
   */
  constructor(width, height, data) {
    this.width = width | 0;
    this.height = height | 0;
    this.data = data || new Uint8ClampedArray(this.width * this.height * 4);
  }

  static white(width, height) {
    const raster = new Raster(width, height);
    raster.fill(WHITE);
    return raster;
  }

  /** Accepts an ImageData or anything `{width, height, data}`-shaped. */
  static from(imageLike) {
    const { width, height, data } = imageLike;
    const copy = data instanceof Uint8ClampedArray ? data : Uint8ClampedArray.from(data);
    return new Raster(width, height, copy);
  }

  /** The `{width, height, data}` shape zxing-wasm and canvas both accept. */
  toImageDataLike() {
    return { width: this.width, height: this.height, data: this.data };
  }

  clone() {
    return new Raster(this.width, this.height, new Uint8ClampedArray(this.data));
  }

  fill(color) {
    const [r, g, b, a = 255] = color;
    const { data } = this;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
    return this;
  }

  fillRect(x, y, w, h, color) {
    const [r, g, b, a = 255] = color;
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.width, (x + w) | 0);
    const y1 = Math.min(this.height, (y + h) | 0);
    const { data, width } = this;
    for (let py = y0; py < y1; py++) {
      let i = (py * width + x0) * 4;
      for (let px = x0; px < x1; px++, i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return this;
  }

  getPixel(x, y) {
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }

  setPixel(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = color[0];
    this.data[i + 1] = color[1];
    this.data[i + 2] = color[2];
    this.data[i + 3] = color[3] === undefined ? 255 : color[3];
  }

  /** Copy pixels from `src` (opaque copy, no blending). */
  blit(src, dx, dy) {
    const sx0 = Math.max(0, -dx);
    const sy0 = Math.max(0, -dy);
    const sx1 = Math.min(src.width, this.width - dx);
    const sy1 = Math.min(src.height, this.height - dy);
    for (let sy = sy0; sy < sy1; sy++) {
      const srcRow = (sy * src.width + sx0) * 4;
      const dstRow = ((sy + dy) * this.width + sx0 + dx) * 4;
      this.data.set(src.data.subarray(srcRow, srcRow + (sx1 - sx0) * 4), dstRow);
    }
    return this;
  }

  /** Alpha-composite `src` over this raster (source-over). */
  blend(src, dx, dy) {
    const sx0 = Math.max(0, -dx);
    const sy0 = Math.max(0, -dy);
    const sx1 = Math.min(src.width, this.width - dx);
    const sy1 = Math.min(src.height, this.height - dy);
    for (let sy = sy0; sy < sy1; sy++) {
      for (let sx = sx0; sx < sx1; sx++) {
        const si = (sy * src.width + sx) * 4;
        const sa = src.data[si + 3] / 255;
        if (sa === 0) continue;
        const di = ((sy + dy) * this.width + sx + dx) * 4;
        const da = this.data[di + 3] / 255;
        const outA = sa + da * (1 - sa);
        for (let c = 0; c < 3; c++) {
          this.data[di + c] = Math.round((src.data[si + c] * sa + this.data[di + c] * da * (1 - sa)) / outA);
        }
        this.data[di + 3] = Math.round(outA * 255);
      }
    }
    return this;
  }

  crop(x, y, w, h) {
    const out = new Raster(w, h);
    for (let row = 0; row < h; row++) {
      const sy = y + row;
      if (sy < 0 || sy >= this.height) continue;
      for (let col = 0; col < w; col++) {
        const sx = x + col;
        if (sx < 0 || sx >= this.width) continue;
        const si = (sy * this.width + sx) * 4;
        const di = (row * w + col) * 4;
        out.data[di] = this.data[si];
        out.data[di + 1] = this.data[si + 1];
        out.data[di + 2] = this.data[si + 2];
        out.data[di + 3] = this.data[si + 3];
      }
    }
    return out;
  }

  /** White-pad on all sides (quiet zone for cropped QRs). */
  pad(pixels) {
    const out = Raster.white(this.width + pixels * 2, this.height + pixels * 2);
    out.blit(this, pixels, pixels);
    return out;
  }

  /**
   * Box-filter downscale so the long edge is at most `maxLongEdge`.
   * Uses exact fractional pixel coverage, which keeps QR module edges crisp
   * and avoids the aliasing a nearest-neighbour shrink would introduce.
   * Returns `this` unchanged when no shrink is needed (after cloning only if
   * `alwaysClone` is set).
   */
  downscale(maxLongEdge, alwaysClone = false) {
    const longEdge = Math.max(this.width, this.height);
    if (maxLongEdge <= 0 || longEdge <= maxLongEdge) {
      return alwaysClone ? this.clone() : this;
    }
    const scale = maxLongEdge / longEdge;
    const dw = Math.max(1, Math.round(this.width * scale));
    const dh = Math.max(1, Math.round(this.height * scale));
    return this.resizeArea(dw, dh);
  }

  /** Area-average resize (good for any downscale; acceptable for mild upscale). */
  resizeArea(dw, dh) {
    const { width: sw, height: sh, data: src } = this;
    const out = new Raster(dw, dh);
    const dst = out.data;
    const xScale = sw / dw;
    const yScale = sh / dh;
    // Precompute horizontal source spans and weights.
    const xSpans = new Array(dw);
    for (let dx = 0; dx < dw; dx++) {
      const x0 = dx * xScale;
      const x1 = Math.min(sw, (dx + 1) * xScale);
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(sw, Math.ceil(x1));
      const weights = [];
      for (let sx = ix0; sx < ix1; sx++) {
        const overlap = Math.min(x1, sx + 1) - Math.max(x0, sx);
        if (overlap > 0) weights.push([sx, overlap / xScale]);
      }
      xSpans[dx] = weights;
    }

    for (let dy = 0; dy < dh; dy++) {
      const y0 = dy * yScale;
      const y1 = Math.min(sh, (dy + 1) * yScale);
      const iy0 = Math.floor(y0);
      const iy1 = Math.min(sh, Math.ceil(y1));
      for (let dx = 0; dx < dw; dx++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        const span = xSpans[dx];
        for (let sy = iy0; sy < iy1; sy++) {
          const wy = (Math.min(y1, sy + 1) - Math.max(y0, sy)) / yScale;
          if (wy <= 0) continue;
          const rowBase = sy * sw;
          for (let k = 0; k < span.length; k++) {
            const w = span[k][1] * wy;
            const si = (rowBase + span[k][0]) * 4;
            r += src[si] * w;
            g += src[si + 1] * w;
            b += src[si + 2] * w;
            a += src[si + 3] * w;
          }
        }
        const di = (dy * dw + dx) * 4;
        dst[di] = Math.round(r);
        dst[di + 1] = Math.round(g);
        dst[di + 2] = Math.round(b);
        dst[di + 3] = Math.round(a);
      }
    }
    return out;
  }
}

/** Convert gray bytes (one byte per pixel) into an RGBA Raster. */
export function grayToRaster(gray, width, height) {
  const raster = new Raster(width, height);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    const v = gray[i];
    raster.data[j] = v;
    raster.data[j + 1] = v;
    raster.data[j + 2] = v;
    raster.data[j + 3] = 255;
  }
  return raster;
}
