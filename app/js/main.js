// Schlüsselbild — Mixed Reality Link edition · application controller.
// Wires the DOM-free engine (app/js/core/*) to the screens in index.html.

import { FrameScanner, ScanStatus } from "./core/scanner.js";
import { MAX_PLAINTEXT_BYTES, PageLayout, composePage, decodePageImage, estimateChunks, secretsFit } from "./core/page.js";
import { warmupQrDecoder } from "./core/qr-decode.js";
import { describeError, reasonLabel } from "./core/errors.js";
import {
  CAMERA_ERRORS, CameraSession, CameraSource, describeCameraDevice, friendlyCameraLabel, pickCameraDevice,
} from "./core/camera.js";
import { SettingsStore } from "./core/settings.js";
import { KeyStore } from "./core/keystore.js";
import { formatKeyHex, keyFingerprint } from "./core/keys.js";
import { ScanLoop, imageFileToRgba } from "./ui/scan-controller.js";
import { createCanvasTitleRenderer } from "./ui/canvas-title.js";
import {
  $, $$, copyText, downloadBlob, escapeHtml, formatTime, hideBanner, onToast, setBanner, toast,
} from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { VERSION } from "./version.js";

const el = (id) => document.getElementById(id);
const SCREENS = ["home", "create", "scan", "decoded", "settings"];
const SCAN_PLACEHOLDER_DEFAULT = {
  title: "Camera is off",
  text: "Press “Start scanning” to open the camera. Through Mixed Reality Link, pick “Mixed Reality Link Passthrough”.",
};
const DEMO_SECRET = "Meet at dawn — the Schlüsselbild demo secret. 🔑";

const state = {
  screen: "home",
  settings: null,
  keyStore: null,
  key: null,
  composed: null,
  composing: false,
  scanning: false,
  camera: { devices: [], selectedId: "", checked: false, error: null, activeLabel: "" },
  invalidTimer: null,
  modalReturnFocus: null,
  lastDecoded: null,
  scanBannerKey: null,
};

let scanner = null;
let cameraSession = null;
let scanLoop = null;
let titleRenderer = null;
let storage = null;

/* ═════════════════════════════ Storage, settings, key ═════════════════════ */

function safeStorage() {
  try {
    const s = window.localStorage;
    const probe = "__schlusselbild_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

function applySettings() {
  const s = state.settings.get();
  const root = document.documentElement;
  root.dataset.textScale = s.textScale;
  root.dataset.colorblind = String(s.colorblindSafe);
  root.dataset.reduceMotion = String(s.reduceMotion);
  syncSettingsUI();
}

function syncSettingsUI() {
  const s = state.settings.get();
  for (const button of $$("#set-textscale button")) {
    button.setAttribute("aria-pressed", String(button.dataset.value === s.textScale));
  }
  for (const button of $$("#set-sensitivity button")) {
    button.setAttribute("aria-pressed", String(button.dataset.value === s.scanSensitivity));
  }
  el("set-colorblind").checked = s.colorblindSafe;
  el("set-motion").checked = s.reduceMotion;
}

async function refreshKeyUI() {
  const fp = await keyFingerprint(state.key);
  el("key-pill-fp").textContent = fp;
  el("home-key-value").textContent = `Loaded · ${fp}`;
  el("set-key-fp").textContent = fp;
  const modalFp = el("key-current-fp"); // lives inside a <template>, only present while the modal is open
  if (modalFp) modalFp.textContent = fp;
  el("create-key-hint").textContent = `key ${fp.split(" ").slice(0, 2).join(" ")}…`;
}

function onKeyChanged(message) {
  scanner.setKey(state.key);
  refreshKeyUI();
  if (state.lastDecoded) {
    keyFingerprint(state.key).then((fp) => { el("decoded-meta-key").textContent = `Key ${fp}`; });
  }
  if (state.composed) {
    setBanner(el("create-banner"), {
      tone: "info",
      iconHtml: icon("info", 18),
      title: "KEY CHANGED",
      text: "Compose again to preview the page with the new key.",
    });
  }
  if (message) toast(message, "ok");
}

/* ═══════════════════════════════ Navigation ═══════════════════════════════ */

function showScreen(name) {
  if (!SCREENS.includes(name)) name = "home";
  state.screen = name;
  for (const screen of SCREENS) el(`screen-${screen}`).hidden = screen !== name;
  for (const link of $$(".nav-link")) {
    if (link.dataset.nav === name) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const active = el(`screen-${name}`);
  active.style.animation = "none";
  void active.offsetWidth; // restart the entrance animation
  active.style.animation = "";
  window.scrollTo(0, 0);

  if (name === "scan") onScanEnter();
  if (name === "create") el("create-secret").focus({ preventScroll: true });
  if (name === "settings") {
    syncSettingsUI();
    refreshCameras({ requestPermission: false, silent: true });
  }
  if (name === "decoded") el("decoded-copy-btn").focus({ preventScroll: true });
}

/* ══════════════════════════════════ Camera ════════════════════════════════ */

function selectedCameraDevice() {
  const devices = state.camera.devices;
  if (!devices.length) return null;
  return pickCameraDevice(devices, state.camera.selectedId);
}

async function refreshCameras({ requestPermission = true, silent = false } = {}) {
  if (!cameraSession.supported) {
    state.camera.checked = true;
    state.camera.devices = [];
    state.camera.error = {
      code: CAMERA_ERRORS.UNSUPPORTED,
      message: "This browser does not expose camera access. Open the app in Edge or Chrome via http://localhost.",
    };
    updateCameraUI();
    if (!silent) toast(state.camera.error.message, "bad");
    return [];
  }
  try {
    // The permission probe opens and closes a throwaway stream; only do it
    // when permission is not known to be granted yet (fewer races, faster start).
    if (requestPermission && !cameraSession.permissionGranted) await cameraSession.requestPermission();
    const devices = await cameraSession.listDevices();
    state.camera.devices = devices;
    state.camera.checked = true;
    state.camera.error = null;
    const saved = state.settings.get().cameraDeviceId;
    state.camera.selectedId = devices.some((d) => d.deviceId === saved) ? saved : "";
    updateCameraUI();
    if (!silent) {
      const info = describeCameraDevice(selectedCameraDevice());
      if (info.isPassthrough) toast("Mixed Reality Link Passthrough camera detected", "ok");
      else if (devices.length) toast(`Camera ready: ${info.label}`, "info");
      else toast("No camera found — start Mixed Reality Link or connect a webcam", "bad");
    }
    return devices;
  } catch (error) {
    state.camera.checked = true;
    state.camera.devices = [];
    state.camera.error = { code: error.code || CAMERA_ERRORS.FAILED, message: error.message || "Camera check failed" };
    updateCameraUI();
    if (!silent) toast(state.camera.error.message, "bad");
    return [];
  }
}

function updateCameraUI() {
  const devices = state.camera.devices;
  const device = state.camera.error ? null : selectedCameraDevice();
  const info = describeCameraDevice(device);
  const error = state.camera.error;
  const active = state.scanning && state.camera.activeLabel ? describeCameraDevice({ deviceId: "", label: state.camera.activeLabel }) : null;
  const shown = active || info;

  // Top-bar pill
  const dot = el("camera-pill-dot");
  const pillText = el("camera-pill-text");
  dot.className = "dot";
  if (error) {
    dot.classList.add("dot--bad");
    pillText.textContent = "Camera unavailable";
  } else if (!state.camera.checked) {
    pillText.textContent = "Camera not checked";
  } else if (!devices.length) {
    dot.classList.add("dot--warn");
    pillText.textContent = "No camera found";
  } else if (shown.isPassthrough) {
    dot.classList.add("dot--accent");
    pillText.textContent = "MRL Passthrough ready";
  } else {
    dot.classList.add("dot--ok");
    pillText.textContent = "Camera ready";
  }

  // Home status tile
  const homeValue = el("home-camera-value");
  const homeHint = el("home-camera-hint");
  homeValue.className = "status-tile__value";
  if (error) {
    homeValue.textContent = "Camera unavailable";
    homeValue.classList.add("is-bad");
    homeHint.textContent = error.message;
  } else if (!state.camera.checked) {
    homeValue.textContent = "Not checked yet";
    homeHint.textContent = "Press “Check camera” or open Scan.";
  } else if (!devices.length) {
    homeValue.textContent = "No camera found";
    homeHint.textContent = "Start Virtual Display through Mixed Reality Link, then check again.";
  } else if (info.isPassthrough) {
    homeValue.textContent = "Mixed Reality Link Passthrough";
    homeValue.classList.add("is-mrl");
    homeHint.textContent = "Detected — the Quest 3 passthrough camera is streaming to this PC.";
  } else {
    homeValue.textContent = info.label;
    homeHint.textContent = "Not the MRL passthrough camera — start the Mixed Reality Link PC app to expose it.";
  }

  // Selects (Scan + Settings)
  const options = [`<option value="">Auto (best camera)</option>`]
    .concat(devices.map((d) => {
      const described = describeCameraDevice(d);
      const prefix = described.isPassthrough ? "★ " : "";
      return `<option value="${escapeHtml(d.deviceId)}">${prefix}${escapeHtml(d.label)}</option>`;
    }))
    .join("");
  for (const select of [el("scan-camera-select"), el("set-camera")]) {
    select.innerHTML = options;
    select.value = devices.some((d) => d.deviceId === state.camera.selectedId) ? state.camera.selectedId : "";
    select.disabled = devices.length === 0;
  }

  // Scan side card + source chip
  const badge = el("scan-source-badge");
  const label = el("scan-source-label");
  const help = el("scan-source-help");
  const sourceChip = el("scan-source-chip");
  const sourceText = el("scan-source-text");
  badge.className = "source-block__badge";
  sourceChip.classList.remove("is-mrl");
  if (error) {
    badge.textContent = "Error";
    badge.classList.add("is-bad");
    label.textContent = "Camera unavailable";
    help.textContent = error.message;
    sourceText.textContent = "No camera";
  } else if (!state.camera.checked) {
    badge.textContent = "Not checked";
    label.textContent = "Press “Detect cameras”";
    help.innerHTML = "Mixed Reality Link exposes the Quest&nbsp;3 passthrough camera to Windows as <em>Mixed Reality Link Passthrough</em>. The app prefers it automatically.";
    sourceText.textContent = "No camera";
  } else if (!devices.length) {
    badge.textContent = "None found";
    badge.classList.add("is-bad");
    label.textContent = "No camera found";
    help.innerHTML = "Start a Mixed Reality Link session on the Quest&nbsp;3 (PC app <code>26.9105.9070.0</code> or newer), then press <em>Detect cameras</em>. A built-in webcam works too.";
    sourceText.textContent = "No camera";
  } else if (shown.isPassthrough) {
    badge.textContent = "MRL Passthrough";
    badge.classList.add("is-mrl");
    label.textContent = shown.label;
    help.textContent = "Detected. The Quest 3 passthrough camera is streaming to this PC — this is the intended source.";
    sourceChip.classList.add("is-mrl");
    sourceText.textContent = state.scanning ? `MRL Passthrough · ${state.camera.activeLabel || shown.label}` : "MRL Passthrough";
  } else {
    badge.textContent = "Other camera";
    badge.classList.add("is-ok");
    label.textContent = shown.label;
    help.innerHTML = "This is not the Mixed Reality Link passthrough camera. Start Virtual Display on Quest&nbsp;3 with PC app <code>26.9105.9070.0</code> or newer, then press <em>Detect cameras</em> — or keep using this webcam.";
    sourceText.textContent = shown.label;
  }
}

async function onCameraSelectChange(value) {
  state.settings.update({ cameraDeviceId: value });
  state.camera.selectedId = value;
  updateCameraUI();
  if (state.scanning) {
    stopScanning({ silent: true });
    await startScanning();
  }
}

/* ══════════════════════════════════ Scanning ══════════════════════════════ */

function setViewportState(mode) {
  el("scan-viewport").dataset.state = mode;
}

function setChip(tone, text) {
  const chip = el("scan-chip");
  chip.className = `chip chip--${tone === "scan" ? "scan" : tone === "ok" ? "ok" : tone === "bad" ? "bad" : "idle"}`;
  // keep the icon, replace the label
  const label = el("scan-chip-text");
  label.textContent = text;
  const svg = chip.querySelector("svg");
  if (tone === "ok") svg.innerHTML = '<path d="M20 6 9 17l-5-5"/>';
  else if (tone === "bad") svg.innerHTML = '<path d="M18 6 6 18M6 6l12 12"/>';
  else svg.innerHTML = '<path d="M3 7.5V5a2 2 0 0 1 2-2h2.5M16.5 3H19a2 2 0 0 1 2 2v2.5M21 16.5V19a2 2 0 0 1-2 2h-2.5M7.5 21H5a2 2 0 0 1-2-2v-2.5M4 12h16"/>';
}

function setProgress(have, total) {
  const wrap = el("scan-progress");
  if (!total || total <= 0) {
    wrap.hidden = true;
    el("scan-progress-fill").style.width = "0%";
    return;
  }
  wrap.hidden = false;
  el("scan-progress-fill").style.width = `${Math.round((have / total) * 100)}%`;
}

function updateStats(stats) {
  el("scan-stat-fps").textContent = stats.fps ? `${stats.fps} fps` : "— fps";
  el("scan-stat-ms").textContent = stats.emaMs ? `${Math.round(stats.emaMs)} ms` : "— ms";
}

function updateScanToggle() {
  const btn = el("scan-toggle-btn");
  btn.innerHTML = state.scanning
    ? `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/></svg><span id="scan-toggle-text">Stop scanning</span>`
    : `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3.8 20 12 6 20.2V3.8z"/></svg><span id="scan-toggle-text">Start scanning</span>`;
}

function showScanBanner(tone, title, text) {
  // Frames arrive many times per second; skip identical banner writes so the
  // DOM is not rebuilt (and nothing flickers) while the status is unchanged.
  const key = `${tone}|${title}|${text}`;
  if (state.scanBannerKey === key) return;
  state.scanBannerKey = key;
  const icons = { warn: "alert", bad: "x", ok: "check", info: "info" };
  setBanner(el("scan-banner"), { tone, iconHtml: icon(icons[tone] || "info", 18), title, text });
}

function hideScanBanner() {
  state.scanBannerKey = null;
  hideBanner(el("scan-banner"));
}

function showScanInvalid(result) {
  clearTimeout(state.invalidTimer);
  const label = reasonLabel(result.reason);
  const text = describeError({ code: result.reason, message: result.message });
  setChip("bad", `INVALID — ${label}`);
  showScanBanner("bad", `× INVALID — ${label}`, `${text}. Scanning continues…`);
  state.invalidTimer = setTimeout(() => {
    if (!state.scanning) return;
    setChip("scan", "SCANNING…");
    showScanBanner("warn", "… SCANNING", "Looking for a page — fill the view with one or two QR codes.");
  }, 3000);
}

function handleScanResult(result) {
  if (!state.scanning && result.status !== ScanStatus.DECODED) return;
  if (result.status === "error") {
    showScanInvalid({ reason: "ENGINE", message: describeError(result.error) });
    return;
  }
  const have = result.have || 0;
  const total = result.total || 0;
  el("scan-stat-chunks").textContent = `Chunks ${have} / ${total}`;

  switch (result.status) {
    case ScanStatus.NO_QR:
      clearTimeout(state.invalidTimer);
      setViewportState("scanning");
      setChip("scan", "SCANNING…");
      setProgress(0, 0);
      showScanBanner("warn", "… SCANNING", "Looking for a page — fill the view with one or two QR codes, close enough to focus.");
      break;
    case ScanStatus.COLLECTING:
      clearTimeout(state.invalidTimer);
      setViewportState("collecting");
      setChip("scan", `COLLECTING… ${have}/${total}`);
      setProgress(have, total);
      showScanBanner(
        "warn",
        "… SCANNING — COLLECTING CHUNKS",
        `Collected ${have} of ${total} QR chunk${total === 1 ? "" : "s"}${
          result.missing && result.missing.length ? ` — still missing #${result.missing.map((i) => i + 1).join(", #")}` : ""
        }. Pan slowly across the rest of the page.`,
      );
      break;
    case ScanStatus.INVALID:
      setViewportState("scanning");
      setProgress(0, 0);
      showScanInvalid(result);
      break;
    case ScanStatus.DECODED: {
      clearTimeout(state.invalidTimer);
      setViewportState("found");
      setChip("ok", "OK — DECRYPTED");
      setProgress(total || 1, total || 1);
      showScanBanner("ok", "• OK — DECRYPTED", "Page authenticated. Opening the recovered plaintext…");
      stopScanning({ silent: true });
      openDecoded(result, "camera");
      break;
    }
    default:
      break;
  }
}

async function startScanning() {
  if (state.scanning) return;
  clearTimeout(state.invalidTimer);
  hideScanBanner();

  // Re-enumerate once (inside the click gesture) so device labels and the MRL
  // Passthrough preference are fresh.
  if (!state.camera.devices.length || state.camera.error || !state.camera.checked) {
    await refreshCameras({ requestPermission: true, silent: true });
  }
  const device = selectedCameraDevice();
  const deviceId = device ? device.deviceId : "";

  setViewportState("scanning");
  setChip("scan", "OPENING CAMERA…");
  try {
    const active = await openCameraWithRetry(selectedCameraDevice() ? deviceId : state.camera.selectedId);
    state.scanning = true;
    state.camera.activeLabel = friendlyCameraLabel(active.label) || friendlyCameraLabel(device && device.label) || "Camera";
    scanner.reset();
    updateScanToggle();
    updateCameraUI();
    setChip("scan", "SCANNING…");
    setProgress(0, 0);
    el("scan-stat-chunks").textContent = "Chunks 0 / 0";
    showScanBanner("warn", "… SCANNING", "Looking for a page — fill the view with one or two QR codes, close enough to focus.");
    scanLoop.start();
  } catch (error) {
    state.scanning = false;
    state.camera.activeLabel = "";
    updateScanToggle();
    setViewportState("idle");
    setChip("idle", "READY");
    const message = error && error.message ? error.message : "Could not open the camera";
    el("scan-ph-title").textContent = "Camera unavailable";
    el("scan-ph-text").textContent = message;
    showScanBanner("bad", "× CAMERA ERROR", message);
    toast(message, "bad");
  }
}

/**
 * Open the camera, retrying once after a short pause. Cameras (and Chrome's
 * fake capture device) occasionally need a moment to be released after a
 * permission probe or a previous session, reporting NotReadableError/"busy".
 */
async function openCameraWithRetry(deviceId) {
  try {
    return await cameraSession.start(deviceId, el("scan-video"));
  } catch (firstError) {
    await new Promise((resolve) => setTimeout(resolve, 260));
    try {
      return await cameraSession.start(deviceId, el("scan-video"));
    } catch (secondError) {
      throw secondError || firstError;
    }
  }
}

function stopScanning({ silent = false } = {}) {
  clearTimeout(state.invalidTimer);
  if (scanLoop) scanLoop.stop();
  if (cameraSession) cameraSession.stop();
  state.scanning = false;
  state.camera.activeLabel = "";
  updateScanToggle();
  updateCameraUI();
  updateStats({ fps: 0, emaMs: 0 });
  setProgress(0, 0); // never leave a finished run's bar behind, even on a silent stop
  el("scan-stat-chunks").textContent = "Chunks 0 / 0";
  if (scanner) scanner.reset();
  if (!silent) {
    setViewportState("idle");
    setChip("idle", "READY");
    hideScanBanner();
    el("scan-ph-title").textContent = SCAN_PLACEHOLDER_DEFAULT.title;
    el("scan-ph-text").textContent = SCAN_PLACEHOLDER_DEFAULT.text;
  }
}

function onScanEnter() {
  if (!state.scanning) {
    // Returning after a finished scan (Decoded → Scan another / Home → Scan):
    // present a clean "camera is off" state, never the previous run's chips,
    // banner or progress bar.
    setViewportState("idle");
    setChip("idle", "READY");
    setProgress(0, 0);
    hideScanBanner();
    el("scan-stat-chunks").textContent = "Chunks 0 / 0";
    el("scan-ph-title").textContent = SCAN_PLACEHOLDER_DEFAULT.title;
    el("scan-ph-text").textContent = SCAN_PLACEHOLDER_DEFAULT.text;
  }
  refreshCameras({ requestPermission: false, silent: true });
}

async function decodeStill(imageData, { source, profiles = ["balanced", "thorough"] }) {
  // Still images never change, so every profile runs and their detections are
  // merged: a QR only the thorough pass can read still completes the page.
  hideScanBanner();
  try {
    const fresh = new FrameScanner({ key: state.key });
    const result = await fresh.processFrame(imageData, { profiles, mergeProfiles: true });
    if (result.status === ScanStatus.DECODED) {
      openDecoded(result, source);
      return result;
    }
    if (result.status === ScanStatus.COLLECTING) {
      const missing = result.missing.map((i) => `#${i + 1}`).join(", ");
      showScanBanner(
        "warn",
        "… INCOMPLETE PAGE",
        `Only ${result.have} of ${result.total} QR chunks could be read. The image is missing chunk${result.missing.length === 1 ? "" : "s"} ${missing} — show the whole page.`,
      );
      toast(`Incomplete page: ${result.have} of ${result.total} QR codes found`, "bad");
    } else if (result.status === ScanStatus.INVALID) {
      showScanBanner("bad", `× INVALID — ${reasonLabel(result.reason)}`, `${describeError(result)}.`);
      toast(describeError(result), "bad");
    } else {
      showScanBanner("warn", "… NO QR FOUND", "No QR codes were found in that image.");
      toast("No QR codes found in that image", "bad");
    }
    return result;
  } catch (error) {
    showScanBanner("bad", "× COULD NOT READ THAT", describeError(error));
    toast(describeError(error), "bad");
    return null;
  }
}

async function importFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    toast("That file is not an image", "bad");
    return;
  }
  showScanBanner("info", "READING IMAGE…", file.name || "Imported image");
  try {
    const rgba = await imageFileToRgba(file);
    await decodeStill(rgba, { source: "image" });
  } catch (error) {
    showScanBanner("bad", "× COULD NOT READ THAT IMAGE", describeError(error));
    toast("Could not decode that image file", "bad");
  }
}

async function scanDemoPage() {
  showScanBanner("info", "COMPOSING DEMO PAGE…", "Encrypting a demo secret and scanning the page in memory.");
  try {
    const composed = await composePage(DEMO_SECRET, state.key, { titleRenderer });
    await decodeStill(composed.raster.toImageDataLike(), { source: "demo", profiles: ["balanced", "thorough"] });
  } catch (error) {
    showScanBanner("bad", "× DEMO FAILED", describeError(error));
    toast(describeError(error), "bad");
  }
}

/* ═════════════════════════════════ Decoded screen ═════════════════════════ */

function openDecoded(result, source) {
  const at = new Date();
  state.lastDecoded = { ...result, source, at };
  el("decoded-text").textContent = result.plaintext;
  const sourceLabel = source === "camera" ? "Live camera" : source === "image" ? "Imported image" : "Demo page";
  el("decoded-time").textContent = `${sourceLabel} · recovered at ${formatTime(at)}`;
  el("decoded-meta-chunks").textContent = `${result.chunkCount} QR chunk${result.chunkCount === 1 ? "" : "s"} authenticated`;
  const chars = Array.from(result.plaintext).length;
  el("decoded-meta-chars").textContent = `${chars} character${chars === 1 ? "" : "s"}`;
  keyFingerprint(state.key).then((fp) => { el("decoded-meta-key").textContent = `Key ${fp}`; });
  showScreen("decoded");
  toast("Page authenticated and decrypted", "ok");
}

/* ══════════════════════════════════ Create ════════════════════════════════ */

function setButtonBusy(button, busy, label) {
  if (busy) {
    if (!button.dataset.restore) button.dataset.restore = button.innerHTML;
    button.classList.add("is-busy");
    button.disabled = true;
    if (label) button.innerHTML = `${icon("refresh", 18)} ${escapeHtml(label)}`;
  } else {
    button.classList.remove("is-busy");
    if (button.dataset.restore) {
      button.innerHTML = button.dataset.restore;
      delete button.dataset.restore;
    }
  }
}

function updateCreateCounter() {
  const secret = el("create-secret").value;
  const chars = Array.from(secret).length;
  const bytes = new TextEncoder().encode(secret).length;
  const fits = secretsFit(secret);
  const chunks = estimateChunks(secret);
  el("create-counter").textContent = fits
    ? `${chars} character${chars === 1 ? "" : "s"} · ${bytes} byte${bytes === 1 ? "" : "s"} · about ${chunks} QR code${chunks === 1 ? "" : "s"}`
    : `Too long — ${bytes} bytes exceeds the page limit of ${MAX_PLAINTEXT_BYTES.toLocaleString("en-US")} bytes`;
  if (!el("create-encrypt-btn").classList.contains("is-busy")) {
    el("create-encrypt-btn").disabled = chars === 0 || !fits;
  }
  el("create-selftest-btn").disabled = state.composing;
}

function drawPreview(raster) {
  const canvas = el("create-preview-canvas");
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext("2d");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0);
}

async function composePreview() {
  const secret = el("create-secret").value;
  if (!secret || state.composing) return;
  state.composing = true;
  setButtonBusy(el("create-encrypt-btn"), true, "Encrypting…");
  el("create-selftest-btn").disabled = true;
  hideBanner(el("create-banner"));
  try {
    const title = el("create-title").value.trim();
    const composed = await composePage(secret, state.key, { title, titleRenderer });
    state.composed = composed;
    drawPreview(composed.raster);
    el("create-preview-empty").hidden = true;
    el("create-preview-canvas").hidden = false;
    el("create-meta").hidden = false;
    el("create-meta-pill").textContent = "Composed";
    el("create-meta-chunks").textContent = `${composed.chunks} QR code${composed.chunks === 1 ? "" : "s"}`;
    el("create-meta-bytes").textContent = `${composed.blobLength} bytes of ciphertext`;
    el("create-export-btn").disabled = false;
    el("create-sendscan-btn").disabled = false;
    const { pageWidth, pageHeight } = composed.layout;
    setBanner(el("create-banner"), {
      tone: "ok",
      iconHtml: icon("check", 18),
      title: "• OK — PAGE READY",
      text: `${composed.chunks} QR code${composed.chunks === 1 ? "" : "s"} · ${composed.blobLength} bytes · ${pageWidth}×${pageHeight} px. Export the PNG, or press “Simulate scan” to decrypt it in memory.`,
    });
  } catch (error) {
    setBanner(el("create-banner"), {
      tone: "bad",
      iconHtml: icon("x", 18),
      title: "× COULD NOT COMPOSE",
      text: describeError(error),
    });
  } finally {
    state.composing = false;
    setButtonBusy(el("create-encrypt-btn"), false);
    updateCreateCounter();
  }
}

async function exportPng() {
  if (!state.composed) return;
  const canvas = el("create-preview-canvas");
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    toast("PNG export failed in this browser", "bad");
    return;
  }
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  downloadBlob(blob, `schlusselbild-page-${stamp}.png`);
  toast("PNG saved to your Downloads folder", "ok");
}

async function runSelfTest() {
  setButtonBusy(el("create-selftest-btn"), true, "Testing…");
  el("create-encrypt-btn").disabled = true;
  const started = performance.now();
  try {
    const secret = `self-test :: ${Math.random().toString(36).slice(2)} :: 🔑`;
    const composed = await composePage(secret, state.key, { titleRenderer });
    const decoded = await decodePageImage(composed.raster.toImageDataLike(), state.key, { profiles: ["thorough"] });
    if (decoded.plaintext !== secret) throw new Error("Self-test plaintext mismatch");
    const ms = Math.round(performance.now() - started);
    setBanner(el("create-banner"), {
      tone: "ok",
      iconHtml: icon("shield", 18),
      title: "• OK — SELF-TEST PASSED",
      text: `Encrypt → ${composed.chunks} QR code${composed.chunks === 1 ? "" : "s"} → decode → decrypt returned the exact secret in ${ms} ms.`,
    });
    toast("Self-test passed", "ok");
  } catch (error) {
    setBanner(el("create-banner"), {
      tone: "bad",
      iconHtml: icon("x", 18),
      title: "× SELF-TEST FAILED",
      text: describeError(error),
    });
    toast("Self-test failed", "bad");
  } finally {
    setButtonBusy(el("create-selftest-btn"), false);
    state.composing = false;
    updateCreateCounter();
  }
}

async function simulateScan() {
  if (!state.composed) return;
  setButtonBusy(el("create-sendscan-btn"), true, "Scanning…");
  try {
    const fresh = new FrameScanner({ key: state.key });
    const result = await fresh.processFrame(state.composed.raster.toImageDataLike(), {
      profiles: ["balanced", "thorough"],
      mergeProfiles: true,
    });
    if (result.status === ScanStatus.DECODED) {
      openDecoded(result, "demo");
    } else {
      const text = result.status === ScanStatus.INVALID ? describeError(result) : "The composed page did not decode";
      setBanner(el("create-banner"), { tone: "bad", iconHtml: icon("x", 18), title: "× SIMULATED SCAN FAILED", text });
      toast(text, "bad");
    }
  } finally {
    setButtonBusy(el("create-sendscan-btn"), false);
  }
}

/* ══════════════════════════════════ Modals ════════════════════════════════ */

function openModal(templateId, onOpen) {
  const root = el("modal-root");
  state.modalReturnFocus = document.activeElement;
  root.innerHTML = "";
  root.appendChild(el(templateId).content.cloneNode(true));
  root.hidden = false;
  document.body.style.overflow = "hidden";
  root.onclick = (event) => {
    if (event.target === root) closeModal();
  };
  for (const button of $$("[data-modal-close]", root)) button.addEventListener("click", closeModal);
  if (onOpen) onOpen(root);
  const focusable = root.querySelector("textarea, input, .btn--primary, button");
  setTimeout(() => focusable && focusable.focus(), 40);
}

function closeModal() {
  const root = el("modal-root");
  if (root.hidden) return;
  root.hidden = true;
  root.innerHTML = "";
  document.body.style.overflow = "";
  if (state.modalReturnFocus && state.modalReturnFocus.focus) {
    state.modalReturnFocus.focus({ preventScroll: true });
  }
  state.modalReturnFocus = null;
}

function openHelp() {
  openModal("tpl-help");
}

function openKeyModal() {
  openModal("tpl-key", () => {
    const input = el("key-input");
    const errorLine = el("key-error");
    input.value = "";
    errorLine.hidden = true;
    keyFingerprint(state.key).then((fp) => { el("key-current-fp").textContent = fp; });
    el("key-save-btn").addEventListener("click", () => {
      try {
        state.key = state.keyStore.setFromText(input.value);
        closeModal();
        onKeyChanged("Key loaded — pages made with this key can now be read");
      } catch (error) {
        errorLine.textContent = describeError(error);
        errorLine.hidden = false;
      }
    });
    el("key-generate-btn").addEventListener("click", () => {
      state.key = state.keyStore.rotate();
      closeModal();
      refreshKeyUI();
      scanner.setKey(state.key);
      toast("New random key generated — copy it before making pages you want to keep", "info");
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) el("key-save-btn").click();
    });
  });
}

/* ══════════════════════════════════ Events ════════════════════════════════ */

function wireEvents() {
  // Navigation
  el("brand-home").addEventListener("click", () => showScreen("home"));
  for (const link of $$(".nav-link")) link.addEventListener("click", () => showScreen(link.dataset.nav));
  for (const back of $$("[data-back]")) back.addEventListener("click", () => showScreen(back.dataset.back));
  el("home-create-btn").addEventListener("click", () => showScreen("create"));
  el("home-scan-btn").addEventListener("click", () => showScreen("scan"));
  el("camera-pill").addEventListener("click", () => showScreen("scan"));
  el("key-pill").addEventListener("click", openKeyModal);
  el("help-btn").addEventListener("click", openHelp);
  el("home-help-btn").addEventListener("click", openHelp);
  el("settings-btn").addEventListener("click", () => showScreen("settings"));
  el("home-check-camera-btn").addEventListener("click", () => refreshCameras({ requestPermission: true }));

  // Create
  const secret = el("create-secret");
  secret.addEventListener("input", updateCreateCounter);
  el("create-encrypt-btn").addEventListener("click", composePreview);
  el("create-selftest-btn").addEventListener("click", runSelfTest);
  el("create-export-btn").addEventListener("click", exportPng);
  el("create-sendscan-btn").addEventListener("click", simulateScan);

  // Scan
  el("scan-toggle-btn").addEventListener("click", () => {
    if (state.scanning) stopScanning();
    else startScanning();
  });
  el("scan-camera-refresh").addEventListener("click", () => refreshCameras({ requestPermission: true }));
  el("scan-check-btn").addEventListener("click", () => refreshCameras({ requestPermission: true }));
  el("scan-camera-select").addEventListener("change", (event) => onCameraSelectChange(event.target.value));
  el("scan-import-btn").addEventListener("click", () => el("file-input").click());
  el("file-input").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (file) importFile(file);
  });
  el("scan-demo-btn").addEventListener("click", scanDemoPage);

  const viewport = el("scan-viewport");
  viewport.addEventListener("dragover", (event) => {
    event.preventDefault();
    viewport.classList.add("is-dragover");
  });
  viewport.addEventListener("dragleave", () => viewport.classList.remove("is-dragover"));
  viewport.addEventListener("drop", (event) => {
    event.preventDefault();
    viewport.classList.remove("is-dragover");
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) importFile(file);
  });

  // Decoded
  el("decoded-copy-btn").addEventListener("click", async () => {
    if (!state.lastDecoded) return;
    const ok = await copyText(state.lastDecoded.plaintext);
    toast(ok ? "Plaintext copied to clipboard" : "Clipboard is blocked — select the text and copy manually", ok ? "ok" : "bad");
  });
  el("decoded-again-btn").addEventListener("click", () => {
    showScreen("scan");
    if (state.camera.devices.length && !state.scanning) startScanning();
  });
  el("decoded-home-btn").addEventListener("click", () => showScreen("home"));

  // Settings — appearance
  for (const button of $$("#set-textscale button")) {
    button.addEventListener("click", () => {
      state.settings.update({ textScale: button.dataset.value });
      applySettings();
    });
  }
  el("set-colorblind").addEventListener("change", (event) => {
    state.settings.update({ colorblindSafe: event.target.checked });
    applySettings();
  });
  el("set-motion").addEventListener("change", (event) => {
    state.settings.update({ reduceMotion: event.target.checked });
    applySettings();
  });

  // Settings — camera & scanning
  el("set-camera").addEventListener("change", (event) => onCameraSelectChange(event.target.value));
  for (const button of $$("#set-sensitivity button")) {
    button.addEventListener("click", () => {
      state.settings.update({ scanSensitivity: button.dataset.value });
      syncSettingsUI();
      toast(`Scan sensitivity: ${button.dataset.value}`, "info");
    });
  }

  // Settings — key
  el("set-key-export").addEventListener("click", async () => {
    const ok = await copyText(formatKeyHex(state.key));
    toast(ok ? "Key copied as 64 hex characters — keep it private" : "Clipboard is blocked — use Replace key to view it", ok ? "ok" : "bad");
  });
  el("set-key-replace").addEventListener("click", openKeyModal);
  el("set-key-rotate").addEventListener("click", () => {
    const ok = window.confirm(
      "Generate a new random key?\n\nPages made with the current key can only be read if you saved that key. Copy it first from Settings → Encryption key.",
    );
    if (!ok) return;
    state.key = state.keyStore.rotate();
    onKeyChanged("New random key generated");
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!el("modal-root").hidden) {
        closeModal();
        return;
      }
      if (state.screen === "scan" && state.scanning) {
        stopScanning();
        toast("Scanning stopped", "info");
        return;
      }
      if (["create", "settings", "scan", "decoded"].includes(state.screen)) showScreen("home");
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && state.screen === "create") {
      event.preventDefault();
      if (!el("create-encrypt-btn").disabled) composePreview();
    }
  });

  // Paste an image while on the Scan screen
  document.addEventListener("paste", (event) => {
    if (state.screen !== "scan") return;
    const items = (event.clipboardData && event.clipboardData.items) || [];
    for (const item of items) {
      if (item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          importFile(file);
          return;
        }
      }
    }
  });

  // Device hot-plug: refresh silently (labels only update once permission exists)
  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === "function") {
    navigator.mediaDevices.addEventListener("devicechange", () => {
      refreshCameras({ requestPermission: false, silent: true });
    });
  }
}

/* ══════════════════════════════════ Boot ══════════════════════════════════ */

function wireToasts() {
  onToast(({ message, tone }) => {
    const root = el("toast-root");
    const node = document.createElement("div");
    node.className = `toast toast--${tone}`;
    const name = tone === "ok" ? "check" : tone === "bad" ? "alert" : "info";
    node.innerHTML = `${icon(name, 18)}<span>${escapeHtml(message)}</span>`;
    root.appendChild(node);
    while (root.children.length > 3) root.firstElementChild.remove();
    setTimeout(() => {
      node.classList.add("is-leaving");
      setTimeout(() => node.remove(), 260);
    }, 3200);
  });
}

async function boot() {
  storage = safeStorage();
  state.settings = new SettingsStore(storage);
  state.keyStore = new KeyStore(storage);
  state.key = state.keyStore.ensureKey();
  scanner = new FrameScanner({ key: state.key });
  cameraSession = new CameraSession();
  titleRenderer = createCanvasTitleRenderer();

  scanLoop = new ScanLoop({
    scanner,
    video: el("scan-video"),
    getSensitivity: () => state.settings.get().scanSensitivity,
    onUpdate: ({ stats }) => updateStats(stats),
    onResult: handleScanResult,
  });

  // Static labels that mirror the version ledger
  el("about-version").textContent = VERSION;
  el("footer-version").textContent = VERSION;
  document.title = `Schlüsselbild ${VERSION} — Mixed Reality Link edition`;

  el("create-title").value = PageLayout.defaultTitle;
  updateCreateCounter();
  updateScanToggle();
  setViewportState("idle");
  setChip("idle", "READY");
  applySettings();
  wireToasts();
  wireEvents();
  await refreshKeyUI();
  updateCameraUI();
  showScreen("home");
  document.documentElement.dataset.ready = "true";

  // Load the wasm decoder in the background so the first scan is fast.
  warmupQrDecoder().catch(() => {});
}

boot().catch((error) => {
  console.error("Schlüsselbild failed to start", error);
  toast(`Failed to start: ${describeError(error)}`, "bad");
});

// Small, read-only test surface for the end-to-end suite.
window.__schluesselbild = {
  version: VERSION,
  get screen() { return state.screen; },
  get scanning() { return state.scanning; },
  get keyHex() { return formatKeyHex(state.key); },
  get lastDecoded() { return state.lastDecoded; },
  cameraSource: CameraSource,
};
