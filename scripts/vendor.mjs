#!/usr/bin/env node
// Copies the browser-ready third-party files from node_modules into app/vendor
// so the app runs offline (Mixed Reality Link sessions often have no network).
// Run after scripts/install-deps.mjs:  node scripts/vendor.mjs
import { copyFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(root, "node_modules");
const vendor = join(root, "app", "vendor");

const files = [
  ["zxing-wasm/dist/es/reader/index.js", "zxing-wasm/es/reader/index.js"],
  ["zxing-wasm/dist/es/share.js", "zxing-wasm/es/share.js"],
  ["zxing-wasm/dist/reader/zxing_reader.wasm", "zxing-wasm/reader/zxing_reader.wasm"],
  ["zxing-wasm/dist/es/reader/index.d.ts", "zxing-wasm/es/reader/index.d.ts"],
  ["zxing-wasm/LICENSE", "zxing-wasm/LICENSE"],
  ["qrcode-generator/dist/qrcode.mjs", "qrcode-generator/qrcode.mjs"],
  ["qrcode-generator/README.md", "qrcode-generator/README.md"],
];

for (const [from, to] of files) {
  const src = join(modules, from);
  const dst = join(vendor, to);
  if (!existsSync(src)) {
    console.error(`missing ${from} — run: node scripts/install-deps.mjs`);
    process.exit(1);
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  console.log(`vendored ${to} (${statSync(dst).size} bytes)`);
}
console.log(`\nDone. ${relative(root, vendor)}/ is self-contained and committed.`);
