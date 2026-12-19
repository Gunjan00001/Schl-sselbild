#!/usr/bin/env node
// Zero-dependency static server for the Schlüsselbild MRL app.
//
// Why a server at all: browsers only grant getUserMedia (camera) and WebCrypto
// in a secure context. http://localhost counts as secure, file:// does not.
//
// Usage: node server/server.mjs [--port 4173] [--open] [--quiet]
// The server binds 127.0.0.1 only and serves the repository root.

import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const HOST = "127.0.0.1";
const BASE_PORT = Number(option("--port", process.env.PORT || 4173));
const QUIET = flag("--quiet");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".hex": "text/plain; charset=utf-8",
};

const server = createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad request");
    return;
  }
  if (pathname === "/") pathname = "/index.html";
  // Resolve inside ROOT only (no path traversal, no dot-directories).
  const relative = normalize(pathname).replace(/^([/\\])+/, "");
  const filePath = join(ROOT, relative);
  const inside = filePath === ROOT || filePath.startsWith(ROOT + sep);
  const blocked = relative.split(/[/\\]/).some((part) => part.startsWith(".") || part === "node_modules" || part === "legacy");
  if (!inside || blocked) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain", Allow: "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }
  const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  if (!QUIET) console.log(`${req.method} ${pathname} -> ${stat.size} bytes`);
  createReadStream(filePath).pipe(res);
});

function listen(port, attemptsLeft) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
    } else {
      console.error(`Could not start the server: ${error.message}`);
      process.exit(1);
    }
  });
  server.listen(port, HOST, () => {
    const url = `http://localhost:${port}/`;
    console.log(`\n  Schlüsselbild — Mixed Reality Link edition`);
    console.log(`  Serving ${ROOT}`);
    console.log(`  Open     ${url}`);
    console.log(`  Stop     Ctrl+C\n`);
    if (flag("--open")) openBrowser(url);
  });
}

function openBrowser(url) {
  try {
    if (process.platform === "win32") {
      // Prefer Edge (present on every Windows 11 PC) in app mode: no tabs, feels native on the virtual monitor.
      spawn("cmd", ["/c", "start", "", "msedge", `--app=${url}`, "--window-size=1600,1000"], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    /* the URL is printed above anyway */
  }
}

if (!existsSync(join(ROOT, "index.html"))) {
  console.error(`index.html not found under ${ROOT}`);
  process.exit(1);
}
listen(BASE_PORT, 20);
