#!/usr/bin/env node
// End-to-end suite: drives the real app in headless Chrome with a fake webcam
// playing Y4M video of QR pages. Covers the whole flow (create → preview →
// decode, live camera scan, cross-frame chunk collection, wrong-key INVALID,
// image import, settings, key modal, help) and saves documentation screenshots.
//
// Run: node tests/e2e/e2e.mjs
// Requires: google-chrome (or CHROME_PATH) — everything else is in the repo.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pngjs from "pngjs";
import { launchChrome, sleep } from "./cdp.mjs";
import { frameFromRaster, writeY4m } from "./y4m.mjs";
import { Raster } from "../../app/js/core/raster.js";
import { composePage } from "../../app/js/core/page.js";
import { parseKey } from "../../app/js/core/keys.js";
import { toBase64, toHex } from "../../app/js/core/bytes.js";

const { PNG } = pngjs;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const SCRATCH = join(ROOT, ".scratch", "e2e");
const SHOTS = join(ROOT, "docs", "screenshots");
const FIXTURES = join(ROOT, "tests", "fixtures");
const PORT = Number(process.env.E2E_PORT || 4399);
const BASE_URL = `http://localhost:${PORT}/`;
const KEY_STORAGE = "schlusselbild.mrl.key.v1";

const keyHex = readFileSync(join(FIXTURES, "key.hex"), "utf8").trim();
const key = parseKey(keyHex);
const keyB64 = toBase64(key);
const wrongKeyB64 = toBase64(key.map((b, i) => (i === 0 ? b ^ 0xff : b)));
const secretShort = readFileSync(join(FIXTURES, "secret_short.txt"), "utf8");
const secretMulti = readFileSync(join(FIXTURES, "secret_multi.txt"), "utf8");
const PAN_SECRET = "A".repeat(740);

const results = [];
let failed = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message || "assertion failed");
}
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    results.push({ name, ok: false, error });
    console.log(`  FAIL ${name}\n       ${String(error.message).split("\n").join("\n       ")}`);
  }
}

/* ── 1. Fixtures: fake-camera videos ─────────────────────────────────────── */
function readPngRaster(path) {
  const png = PNG.sync.read(readFileSync(path));
  return new Raster(png.width, png.height, new Uint8ClampedArray(png.data));
}

async function buildVideos() {
  const shortVideo = join(SCRATCH, "short-page.y4m");
  const panVideo = join(SCRATCH, "pan-page.y4m");
  const shortFrame = frameFromRaster(readPngRaster(join(FIXTURES, "page_short.png")), 1280, 720, { maxFill: 0.9 });
  writeY4m(shortVideo, [{ frames: shortFrame, repeat: 10 }]);

  // A 3-QR page, shown one QR at a time — the fake webcam "pans" across it.
  const composed = await composePage(PAN_SECRET, key, { title: "" });
  const { layout, raster } = composed;
  assert(composed.chunks === 3, "pan page should have 3 chunks");
  const shots = [];
  for (let i = 0; i < 3; i++) {
    const x = layout.pageMargin + i * (layout.cellWidth + layout.qrGap);
    const tile = raster.crop(x, layout.gridTop, layout.cellWidth, layout.cellHeight);
    shots.push({ frames: frameFromRaster(tile, 1280, 720, { maxFill: 0.94 }), repeat: 24 });
  }
  writeY4m(panVideo, shots);

  // A page so small that QR decoding cannot lock on: shows the plain SCANNING state.
  const blurryVideo = join(SCRATCH, "blurry-page.y4m");
  const tiny = shortFrame.downscale(96).resizeArea(1280, 720);
  writeY4m(blurryVideo, [{ frames: tiny, repeat: 8 }]);
  return { shortVideo, panVideo, blurryVideo };
}

/* ── 2. Static server ────────────────────────────────────────────────────── */
async function startServer() {
  const proc = spawn(process.execPath, [join(ROOT, "server", "server.mjs"), "--port", String(PORT), "--quiet"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}index.html`);
      if (res.ok) return proc;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  proc.kill("SIGKILL");
  throw new Error(`server did not start: ${stderr}`);
}

/* ── 3. Helpers to drive the app ─────────────────────────────────────────── */
const initScript = (b64) => `
  try {
    if (!localStorage.getItem(${JSON.stringify(KEY_STORAGE)})) {
      localStorage.setItem(${JSON.stringify(KEY_STORAGE)}, ${JSON.stringify(b64)});
    }
  } catch (e) {}
`;
async function startScanningOrExplain(page, label = "scanning started", timeout = 15000) {
  // A clean fake-camera page can decode in ~100 ms, so "decoded" is a valid
  // outcome of clicking Start scanning even if a poll never sees scanning=true.
  const startedOrDone =
    "window.__schluesselbild.scanning === true || window.__schluesselbild.screen === 'decoded' || /CAMERA ERROR/.test(document.getElementById('scan-banner').textContent)";
  try {
    await page.waitFor(startedOrDone, { label, timeout, interval: 40 });
  } catch (error) {
    const diag = await page.evaluate(`({
      screen: window.__schluesselbild.screen,
      scanning: window.__schluesselbild.scanning,
      banner: (document.getElementById("scan-banner") || {}).textContent || "",
      chip: (document.getElementById("scan-chip-text") || {}).textContent || "",
      ph: (document.getElementById("scan-ph-text") || {}).textContent || "",
      state: (document.getElementById("scan-viewport") || { dataset: {} }).dataset.state || "",
    })`);
    throw new Error(`${error.message}\n       diagnostics: ${JSON.stringify(diag)}\n       console: ${JSON.stringify(page.consoleErrors.slice(-4))}`);
  }
  const banner = await page.evaluate("(document.getElementById('scan-banner') || {}).textContent || ''");
  if (/CAMERA ERROR/.test(banner)) {
    throw new Error(`camera failed to start: ${banner}\n       console: ${JSON.stringify(page.consoleErrors.slice(-4))}`);
  }
}

const shot = async (page, name) => {
  // Documentation screenshots should not carry transient toasts from earlier steps.
  await page.evaluate("(() => { const t = document.getElementById('toast-root'); if (t) t.innerHTML = ''; })()");
  await sleep(90);
  return page.screenshot(join(SHOTS, name));
};
const text = (page, selector) => page.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ""`);
const visible = (page, selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; const r = e.getBoundingClientRect(); return !e.hidden && r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; })()`);

/* ── 4. Scenario A: full UI walkthrough with the short page on camera ────── */
async function scenarioA(videos) {
  console.log("\nScenario A — walkthrough + live camera scan (short page)");
  const profileDir = join(SCRATCH, "profile-a");
  rmSync(profileDir, { recursive: true, force: true });
  const browser = await launchChrome({ userDataDir: profileDir, fakeVideo: videos.shortVideo });
  const { page } = browser;
  try {
    await page.addInitScript(initScript(keyB64));
    await page.navigate(BASE_URL);
    await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready" });

    await step("boots on Home with the fixture key loaded, offline-capable assets local", async () => {
      assert((await page.evaluate("window.__schluesselbild.screen")) === "home", "should start on home");
      assert((await page.evaluate("window.__schluesselbild.keyHex")) === keyHex, "fixture key should be loaded");
      assert(await visible(page, "#screen-home"), "home screen visible");
      assert(!(await visible(page, "#screen-create")), "create screen hidden");
      assert((await text(page, "#home-key-value")).includes("Loaded"), "home key tile shows loaded key");
      const pill = await text(page, "#key-pill-fp");
      assert(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/.test(pill), `key fingerprint format: ${pill}`);
      await shot(page, "01-home.png");
      await page.evaluate("(() => { const t = document.getElementById('toast-root'); if (t) t.innerHTML = ''; })()");
      await page.screenshot(join(SHOTS, "01-home-full.png"), { fullPage: true });
    });

    await step("Help modal opens with the MRL guide and closes with Escape", async () => {
      await page.click("#help-btn");
      await page.waitFor("!document.getElementById('modal-root').hidden");
      assert((await text(page, "#help-title")).includes("Mixed Reality Link"), "help title");
      assert(await visible(page, ".modal"), "modal visible");
      await shot(page, "10-help.png");
      await page.pressKey("Escape");
      await page.waitFor("document.getElementById('modal-root').hidden", { label: "modal closes" });
    });

    await step("Create: empty state, typing counter, encrypt & preview, export enabled", async () => {
      await page.click("#home-create-btn");
      await page.waitFor("window.__schluesselbild.screen === 'create'");
      assert(await page.evaluate("document.getElementById('create-encrypt-btn').disabled"), "encrypt disabled while empty");
      assert((await page.evaluate("document.getElementById('create-title').value")).length > 10, "default page title prefilled");
      await shot(page, "11-create-empty.png");

      const secret = "Hello from Mixed Reality Link 🔑";
      await page.type("#create-secret", secret);
      const counter = await text(page, "#create-counter");
      assert(counter.includes("characters") && counter.includes("QR code"), `counter: ${counter}`);
      assert(!(await page.evaluate("document.getElementById('create-encrypt-btn').disabled")), "encrypt enabled after typing");
      await page.click("#create-encrypt-btn");
      await page.waitFor("!document.getElementById('create-export-btn').disabled", { label: "page composed" });
      assert(await visible(page, "#create-preview-canvas"), "preview canvas visible");
      const chunks = await text(page, "#create-meta-chunks");
      assert(/^1 QR code$/.test(chunks), `meta chunks: ${chunks}`);
      const banner = await text(page, "#create-banner");
      assert(banner.includes("PAGE READY"), `banner: ${banner}`);
      const canvasInfo = await page.evaluate("(() => { const c = document.getElementById('create-preview-canvas'); return { w: c.width, h: c.height }; })()");
      assert(canvasInfo.w > 400 && canvasInfo.h > 400, `preview canvas size ${canvasInfo.w}x${canvasInfo.h}`);
      await sleep(250);
      await shot(page, "02-create.png");
      await page.evaluate(`window.__e2eSecret = ${JSON.stringify(secret)}`);
    });

    await step("Create: long secret spans multiple QRs (counter + meta)", async () => {
      await page.type("#create-secret", "K".repeat(1024));
      const counter = await text(page, "#create-counter");
      assert(counter.includes("5 QR codes"), `expected 5 QR codes in counter, got: ${counter}`);
      await page.click("#create-encrypt-btn");
      await page.waitFor("document.getElementById('create-meta-chunks').textContent === '5 QR codes'", { label: "5-QR page composed" });
      assert((await text(page, "#create-meta-bytes")).includes("bytes of ciphertext"), "bytes meta");
      // Restore the short secret for the simulate-scan step.
      await page.type("#create-secret", await page.evaluate("window.__e2eSecret"));
      await page.click("#create-encrypt-btn");
      await page.waitFor("document.getElementById('create-meta-chunks').textContent === '1 QR code'", { label: "1-QR page composed again" });
    });

    await step("Create: self-test passes", async () => {
      await page.click("#create-selftest-btn");
      await page.waitFor("document.getElementById('create-banner').textContent.includes('SELF-TEST PASSED')", { label: "self-test banner", timeout: 20000 });
      assert((await text(page, "#create-banner")).includes("exact secret"), "self-test mentions exact secret");
    });

    await step("Create: 'Simulate scan' opens Decoded with the exact plaintext", async () => {
      const secret = await page.evaluate("window.__e2eSecret");
      await page.click("#create-sendscan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'decoded'", { label: "decoded screen" });
      assert((await text(page, "#decoded-text")) === secret, `decoded text mismatch: ${await text(page, "#decoded-text")}`);
      const meta = await text(page, "#decoded-meta-chunks");
      assert(meta.includes("1 QR chunk authenticated"), `decoded meta: ${meta}`);
      assert((await text(page, "#decoded-time")).includes("Demo page"), "source label");
      await sleep(200);
      await shot(page, "03-decoded.png");
    });

    await step("Key modal validates input and loads the fixture key back", async () => {
      await page.click("#decoded-home-btn");
      await page.waitFor("window.__schluesselbild.screen === 'home'");
      await page.click("#key-pill");
      await page.waitFor("!document.getElementById('modal-root').hidden");
      await page.type("#key-input", "not-a-valid-key!!");
      await page.click("#key-save-btn");
      await page.waitFor("!document.getElementById('key-error').hidden", { label: "key error shown" });
      assert((await text(page, "#key-error")).length > 5, "key error text");
      await shot(page, "09-key-modal.png");
      await page.type("#key-input", " " + keyHex.match(/.{2}/g).join(":") + " ");
      await page.click("#key-save-btn");
      await page.waitFor("document.getElementById('modal-root').hidden", { label: "modal closed" });
      assert((await page.evaluate("window.__schluesselbild.keyHex")) === keyHex, "key restored from grouped hex");
    });

    await step("Settings: text scale, colour-blind palette, persistence across reload", async () => {
      await page.click("#settings-btn");
      await page.waitFor("window.__schluesselbild.screen === 'settings'");
      await sleep(200);
      await shot(page, "08-settings.png");
      await page.click('#set-textscale button[data-value="large"]');
      assert((await page.evaluate("document.documentElement.dataset.textScale")) === "large", "text scale large");
      assert((await page.evaluate("getComputedStyle(document.documentElement).fontSize")) !== "16px", "root font-size scaled");
      await page.click("#set-colorblind");
      assert((await page.evaluate("document.documentElement.dataset.colorblind")) === "true", "colorblind true");
      const okColor = await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--ok').trim()");
      assert(okColor.toLowerCase() === "#58a6ff", `colorblind --ok should be #58a6ff, got ${okColor}`);
      await page.click('#set-sensitivity button[data-value="thorough"]');
      assert((await page.evaluate("document.querySelector('#set-sensitivity button[data-value=thorough]').getAttribute('aria-pressed')")) === "true", "sensitivity pressed");
      await sleep(150);
      await shot(page, "13-settings-large.png");
      // Persistence
      await page.reload();
      await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready after reload" });
      assert((await page.evaluate("document.documentElement.dataset.textScale")) === "large", "text scale persisted");
      assert((await page.evaluate("document.documentElement.dataset.colorblind")) === "true", "colorblind persisted");
      // Back to defaults for remaining steps
      await page.click("#settings-btn");
      await page.click('#set-textscale button[data-value="medium"]');
      await page.click("#set-colorblind");
      await page.click('#set-sensitivity button[data-value="balanced"]');
      await page.click("#decoded-home-btn, [data-back='home']").catch(() => {});
      await page.evaluate("window.__schluesselbild && null");
      await page.click('[data-screen="settings"] [data-back="home"]');
      await page.waitFor("window.__schluesselbild.screen === 'home'");
    });

    await step("Scan: fake passthrough camera decodes the short page and opens Decoded", async () => {
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'");
      await page.click("#scan-toggle-btn");
      await startScanningOrExplain(page);
      // May already have jumped to Decoded (fast page) — both are fine here;
      // the live SCANNING state is captured separately in Scenario C.
      assert(
        await page.evaluate("window.__schluesselbild.screen === 'decoded' || ['scanning','collecting','found'].includes(document.getElementById('scan-viewport').dataset.state)"),
        "viewport should be live or already decoded",
      );
      await sleep(150);
      if (await page.evaluate("window.__schluesselbild.screen === 'scan'")) await shot(page, "04-scan-live.png");
      const sourceText = await text(page, "#scan-source-text");
      assert(sourceText.length > 2 && sourceText !== "No camera", `camera source label: ${sourceText}`);
      await page.waitFor("window.__schluesselbild.screen === 'decoded'", { label: "decoded via camera", timeout: 30000 });
      assert((await text(page, "#decoded-text")) === secretShort, `camera plaintext: ${await text(page, "#decoded-text")}`);
      assert((await text(page, "#decoded-time")).includes("Live camera"), "source is live camera");
      assert((await page.evaluate("window.__schluesselbild.scanning")) === false, "scanning stopped after success");
      await sleep(200);
      await shot(page, "05-decoded-camera.png");
    });

    await step("Scan: returning to Scan after a decode shows a clean idle state (no leftover progress bar)", async () => {
      await page.click("#decoded-home-btn");
      await page.waitFor("window.__schluesselbild.screen === 'home'", { label: "home" });
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'", { label: "scan screen" });
      // Let the 300 ms placeholder fade-in finish (robust under load).
      await page.waitFor(
        "document.getElementById('scan-viewport').dataset.state === 'idle' && getComputedStyle(document.getElementById('scan-placeholder')).opacity === '1'",
        { label: "idle placeholder faded in", timeout: 4000 },
      );
      const info = await page.evaluate(`({
        state: document.getElementById("scan-viewport").dataset.state,
        chip: document.getElementById("scan-chip-text").textContent,
        progressHidden: document.getElementById("scan-progress").hidden,
        progressWidth: document.getElementById("scan-progress-fill").style.width,
        bannerHidden: document.getElementById("scan-banner").hidden,
        chunks: document.getElementById("scan-stat-chunks").textContent,
        placeholderVisible: !document.getElementById("scan-placeholder").hidden && getComputedStyle(document.getElementById("scan-placeholder")).opacity !== "0",
        scanning: window.__schluesselbild.scanning,
      })`);
      assert(info.state === "idle", `viewport should be idle, got ${info.state}`);
      assert(info.chip === "READY", `chip should read READY, got ${info.chip}`);
      assert(info.progressHidden === true, "progress bar must be hidden in the idle state");
      assert(info.bannerHidden === true, "banner must be hidden in the idle state");
      assert(info.chunks === "Chunks 0 / 0", `chunks stat must reset, got ${info.chunks}`);
      assert(info.placeholderVisible === true, "camera-off placeholder must be visible");
      assert(info.scanning === false, "must not be scanning");
    });

    await step("Scan: wrong key shows INVALID (icon ×) and keeps scanning", async () => {
      await page.evaluate(`localStorage.setItem(${JSON.stringify(KEY_STORAGE)}, ${JSON.stringify(wrongKeyB64)})`);
      await page.reload();
      await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready (wrong key)" });
      assert((await page.evaluate("window.__schluesselbild.keyHex")) !== keyHex, "wrong key active");
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'");
      await page.click("#scan-toggle-btn");
      await startScanningOrExplain(page);
      await page.waitFor("document.getElementById('scan-chip-text').textContent.includes('INVALID')", { label: "INVALID chip", timeout: 25000 });
      const chip = await text(page, "#scan-chip-text");
      const banner = await text(page, "#scan-banner");
      assert(chip.includes("AUTH FAILED"), `chip should name AUTH FAILED: ${chip}`);
      assert(banner.includes("Wrong key, or the page was altered"), `invalid banner: ${banner}`);
      assert((await page.evaluate("window.__schluesselbild.scanning")) === true, "still scanning after INVALID");
      assert((await page.evaluate("window.__schluesselbild.screen")) === "scan", "stays on Scan screen");
      await sleep(150);
      await shot(page, "07-scan-invalid.png");
      // Stop scanning (also verifies camera release)
      await page.click("#scan-toggle-btn");
      await page.waitFor("window.__schluesselbild.scanning === false", { label: "scanning stopped" });
    });

    await step("Scan: importing the Python-made multi-QR fixture PNG decodes it", async () => {
      // Restore the fixture key (the previous step deliberately used a wrong one).
      await page.evaluate(`localStorage.setItem(${JSON.stringify(KEY_STORAGE)}, ${JSON.stringify(keyB64)})`);
      await page.reload();
      await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready (key restored)" });
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'");
      await page.setFileInput("#file-input", [join(FIXTURES, "page_multi.png")]);
      await page.waitFor("window.__schluesselbild.screen === 'decoded'", { label: "decoded from imported image", timeout: 20000 });
      assert((await text(page, "#decoded-text")) === secretMulti, "imported page_multi plaintext mismatch");
      assert((await text(page, "#decoded-meta-chunks")).includes("3 QR chunks authenticated"), "import decoded meta");
      assert((await text(page, "#decoded-time")).includes("Imported image"), "source is imported image");
      await sleep(200);
      await shot(page, "12-decoded-import.png");
    });

    await step("Scan: importing a non-Schlüsselbild image reports a friendly error", async () => {
      // Go back to Scan without auto-starting the camera (the fake camera still shows a valid page).
      await page.click("#decoded-home-btn");
      await page.waitFor("window.__schluesselbild.screen === 'home'", { label: "home" });
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'", { label: "back on scan" });
      // Build a tiny PNG on the fly inside the page and feed it through the hidden input.
      const ok = await page.evaluate(`(async () => {
        const c = document.createElement("canvas"); c.width = 320; c.height = 200;
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 320, 200); x.fillStyle = "#000"; x.font = "24px sans-serif"; x.fillText("not a page", 90, 105);
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        const file = new File([blob], "blank.png", { type: "image/png" });
        const dt = new DataTransfer(); dt.items.add(file);
        const input = document.getElementById("file-input"); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      assert(ok, "synthetic file dispatched");
      await page.waitFor("document.getElementById('scan-banner').textContent.includes('NO QR FOUND')", { label: "no-qr banner", timeout: 10000 });
      assert((await page.evaluate("window.__schluesselbild.screen")) === "scan", "stays on Scan screen");
    });

    await step("no console errors or uncaught exceptions during the whole walkthrough", async () => {
      const errors = browser.consoleErrors.filter((line) => !/favicon|ERR_INTERNET_DISCONNECTED/.test(line));
      assert(errors.length === 0, `console errors:\n${errors.join("\n")}`);
    });
  } finally {
    await browser.close();
  }
}

/* ── 5. Scenario B: panning across a 3-QR page (cross-frame collection) ──── */
async function scenarioB(videos) {
  console.log("\nScenario B — cross-frame chunk collection (fake camera pans a 3-QR page)");
  const profileDir = join(SCRATCH, "profile-b");
  rmSync(profileDir, { recursive: true, force: true });
  const browser = await launchChrome({ userDataDir: profileDir, fakeVideo: videos.panVideo });
  const { page } = browser;
  try {
    await page.addInitScript(initScript(keyB64));
    await page.navigate(BASE_URL);
    await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready" });

    await step("collects partial chunks across frames, then decrypts the complete 3-QR page", async () => {
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'");
      await page.click("#scan-toggle-btn");
      await startScanningOrExplain(page);
      await page.waitFor("document.getElementById('scan-viewport').dataset.state === 'collecting'", { label: "collecting state reached", timeout: 20000 });
      assert(await visible(page, "#scan-progress"), "chunk progress bar visible");
      const bannerText = await text(page, "#scan-banner");
      assert(bannerText.includes("COLLECTING CHUNKS"), `collecting banner: ${bannerText}`);
      const chunksStat = await text(page, "#scan-stat-chunks");
      assert(/^Chunks [12] \/ 3$/.test(chunksStat), `chunks stat while collecting: ${chunksStat}`);
      await sleep(120);
      await shot(page, "06-scan-collecting.png");
      await page.waitFor("window.__schluesselbild.screen === 'decoded'", { label: "decoded after panning", timeout: 30000 });
      assert((await text(page, "#decoded-text")) === PAN_SECRET, "pan-decoded plaintext mismatch");
      assert((await text(page, "#decoded-meta-chunks")).includes("3 QR chunks authenticated"), "3 chunks authenticated");
      const last = await page.evaluate("({ chunks: window.__schluesselbild.lastDecoded.chunkCount, source: window.__schluesselbild.lastDecoded.source })");
      assert(last.chunks === 3 && last.source === "camera", `lastDecoded: ${JSON.stringify(last)}`);
    });

    await step("no console errors during the pan scenario", async () => {
      const errors = browser.consoleErrors.filter((line) => !/favicon/.test(line));
      assert(errors.length === 0, `console errors:\n${errors.join("\n")}`);
    });
  } finally {
    await browser.close();
  }
}

/* ── 5b. Scenario C: scanning-in-progress screenshot (undecodable video) ─── */
async function scenarioC(videos) {
  console.log("\nScenario C — live scanning state with a blurry page (no decode yet)");
  const profileDir = join(SCRATCH, "profile-c");
  rmSync(profileDir, { recursive: true, force: true });
  const browser = await launchChrome({ userDataDir: profileDir, fakeVideo: videos.blurryVideo });
  const { page } = browser;
  try {
    await page.addInitScript(initScript(keyB64));
    await page.navigate(BASE_URL);
    await page.waitFor("document.documentElement.dataset.ready === 'true'", { label: "app ready" });

    await step("idle viewport shows the camera-off placeholder", async () => {
      await page.click("#home-scan-btn");
      await page.waitFor("window.__schluesselbild.screen === 'scan'");
      await sleep(200);
      assert(await visible(page, "#scan-placeholder"), "placeholder visible while idle");
      assert((await page.evaluate("document.getElementById('scan-viewport').dataset.state")) === "idle", "viewport idle");
      await shot(page, "14-scan-idle.png");
    });

    await step("live scanning shows preview, brackets, stats and SCANNING status without decoding a blurry page", async () => {
      await page.click("#scan-toggle-btn");
      await startScanningOrExplain(page);
      await sleep(1300);
      const viewState = await page.evaluate("document.getElementById('scan-viewport').dataset.state");
      assert(viewState === "scanning", `expected scanning state, got ${viewState}`);
      const chip = await text(page, "#scan-chip-text");
      assert(chip.includes("SCANNING"), `scanning chip: ${chip}`);
      const fps = await text(page, "#scan-stat-fps");
      assert(/\d+ fps/.test(fps), `fps stat: ${fps}`);
      const ms = await text(page, "#scan-stat-ms");
      assert(/\d+ ms/.test(ms), `ms stat: ${ms}`);
      const banner = await text(page, "#scan-banner");
      assert(banner.includes("SCANNING"), `scanning banner: ${banner}`);
      assert((await page.evaluate("window.__schluesselbild.screen")) === "scan", "stays on scan for a blurry page");
      await shot(page, "04-scan-live.png");
      await page.pressKey("Escape");
      await page.waitFor("window.__schluesselbild.scanning === false", { label: "Escape stops scanning" });
    });

    await step("no console errors during the scanning scenario", async () => {
      const errors = browser.consoleErrors.filter((line) => !/favicon/.test(line));
      assert(errors.length === 0, `console errors:\n${errors.join("\n")}`);
    });
  } finally {
    await browser.close();
  }
}

/* ── 6. Main ─────────────────────────────────────────────────────────────── */
async function main() {
  mkdirSync(SCRATCH, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  const chrome = process.env.CHROME_PATH || "/bin/google-chrome";
  if (!existsSync(chrome)) throw new Error(`Chrome not found at ${chrome} (set CHROME_PATH)`);

  console.log("Building fake-camera videos…");
  const videos = await buildVideos();
  const server = await startServer();
  try {
    await scenarioA(videos);
    await scenarioB(videos);
    await scenarioC(videos);
  } finally {
    server.kill("SIGKILL");
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} e2e steps passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
