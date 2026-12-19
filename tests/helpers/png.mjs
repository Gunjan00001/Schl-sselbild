// Test helpers: read PNG fixtures into Raster objects without a browser.
import { readFileSync } from "node:fs";
import pngjs from "pngjs";
import { Raster } from "../../app/js/core/raster.js";

const { PNG } = pngjs;

export function fixturePath(name) {
  return new URL(`../fixtures/${name}`, import.meta.url);
}

export function readFixtureText(name) {
  return readFileSync(fixturePath(name), "utf8");
}

/** Load a PNG fixture as an RGBA Raster. */
export function readPngRaster(path) {
  const png = PNG.sync.read(readFileSync(path));
  return new Raster(png.width, png.height, new Uint8ClampedArray(png.data));
}

/** Load a fixture PNG (by name in tests/fixtures/). */
export function readFixtureRaster(name) {
  return readPngRaster(fixturePath(name));
}
