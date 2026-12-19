#!/usr/bin/env node
// Zero-npm installer for the few third-party packages this repo vendors.
// The build machines' shared filesystem chokes on npm's content cache (rename
// EEXIST/EBUSY), so we fetch the registry tarballs directly and extract them.
// Usage: node scripts/install-deps.mjs
import { createWriteStream, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packages = [
  ["zxing-wasm", "3.1.9"],
  ["qrcode-generator", "2.0.4"],
  ["pngjs", "7.0.0"],
];

mkdirSync(join(root, "node_modules"), { recursive: true });
mkdirSync(join(root, ".cache"), { recursive: true });

for (const [name, version] of packages) {
  const target = join(root, "node_modules", name);
  const tgz = join(root, ".cache", `${name}-${version}.tgz`);
  if (!existsSync(tgz)) {
    const meta = await (await fetch(`https://registry.npmjs.org/${name}/${version}`)).json();
    const res = await fetch(meta.dist.tarball);
    if (!res.ok) throw new Error(`download failed for ${name}: ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tgz));
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  // Some published tarballs carry directories without the execute bit, so
  // delay the directory permission restore and open them up afterwards.
  execFileSync("tar", [
    "-xzf", tgz, "-C", target, "--strip-components=1",
    "--no-same-permissions", "--delay-directory-restore",
  ]);
  execFileSync("chmod", ["-R", "u+rwX", target]);
  console.log(`installed ${name}@${version}`);
}
writeFileSync(
  join(root, "node_modules", ".installed.json"),
  JSON.stringify(Object.fromEntries(packages), null, 2) + "\n",
);
