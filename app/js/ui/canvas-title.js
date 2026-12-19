// Browser title renderer for the page's title band: crisp, fitted text drawn
// with Canvas 2D, alpha-blended onto the engine's RGBA Raster. The engine's
// layout math (margin, gap, grid) is unchanged; only the title typography is
// nicer than the 5x7 bitmap font used headlessly.

const FONT_STACK = '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, -apple-system, sans-serif';
const MAX_FONT_PX = 34;
const MIN_FONT_PX = 11;

function fitFont(ctx, text, maxWidth, weight = 640) {
  let px = MAX_FONT_PX;
  while (px > MIN_FONT_PX) {
    ctx.font = `${weight} ${px}px ${FONT_STACK}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    px -= 1;
  }
  return px;
}

export function createCanvasTitleRenderer() {
  const probe = document.createElement("canvas");
  probe.width = 8;
  probe.height = 8;
  const probeCtx = probe.getContext("2d");

  return {
    measure(title, gridWidth) {
      const text = String(title || "");
      if (!text) return { height: 0 };
      const px = fitFont(probeCtx, text, gridWidth);
      return { height: Math.ceil(px * 1.28) };
    },
    draw(raster, title, x, y, gridWidth) {
      const text = String(title || "");
      if (!text) return;
      const px = fitFont(probeCtx, text, gridWidth);
      const height = Math.ceil(px * 1.28);
      const width = Math.max(1, Math.ceil(Math.min(gridWidth, probeCtx.measureText(title).width) + 2));
      const pad = 2;
      const canvas = document.createElement("canvas");
      canvas.width = width + pad * 2;
      canvas.height = height + pad * 2;
      const ctx = canvas.getContext("2d");
      ctx.font = `640 ${px}px ${FONT_STACK}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#070a12";
      const metrics = ctx.measureText(text);
      const ascent = metrics.actualBoundingBoxAscent || px * 0.8;
      ctx.fillText(text, pad, pad + Math.ceil(px * 1.28 * 0.56) + ascent * 0.36);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const layer = { width: canvas.width, height: canvas.height, data: pixels.data };
      raster.blend(layer, x - pad, y - pad);
    },
  };
}
