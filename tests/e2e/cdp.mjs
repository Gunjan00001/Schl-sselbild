// Minimal Chrome DevTools Protocol client over Node's built-in WebSocket.
// Enough to drive the real app in headless Chrome (navigate, evaluate, click,
// type, upload files, screenshots, fake-camera video) without any npm deps.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function launchChrome({
  chromePath = process.env.CHROME_PATH || "/bin/google-chrome",
  userDataDir,
  windowSize = { width: 1600, height: 1000 },
  fakeVideo = null,
  extraArgs = [],
}) {
  mkdirSync(userDataDir, { recursive: true });
  rmSync(join(userDataDir, "DevToolsActivePort"), { force: true });

  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-features=Translate,MediaRouter,OptimizationHints,InterestFeedContentSuggestions",
    "--metrics-recording-only",
    "--mute-audio",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--window-size=${windowSize.width},${windowSize.height}`,
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    ...(fakeVideo ? [`--use-file-for-fake-video-capture=${fakeVideo}`] : []),
    ...extraArgs,
    "about:blank",
  ];

  const proc = spawn(chromePath, args, { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

  const portFile = join(userDataDir, "DevToolsActivePort");
  let port = null;
  let browserPath = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (existsSync(portFile)) {
      const lines = readFileSync(portFile, "utf8").trim().split("\n");
      if (lines.length >= 2) {
        port = Number(lines[0]);
        browserPath = lines[1];
        break;
      }
    }
    if (proc.exitCode !== null) throw new Error(`Chrome exited early (${proc.exitCode}): ${stderr.slice(-800)}`);
    await sleep(100);
  }
  if (!port) {
    proc.kill("SIGKILL");
    throw new Error(`Chrome did not expose a DevTools port: ${stderr.slice(-800)}`);
  }

  const ws = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("DevTools WebSocket failed to open")), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, method } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });

  const send = (method, params = {}, sessionId = undefined) => {
    const id = nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      ws.send(JSON.stringify(payload));
    });
  };
  const onEvent = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const pageSend = (method, params = {}) => send(method, params, sessionId);

  const consoleErrors = [];
  onEvent((message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      consoleErrors.push(`exception: ${details.exception?.description || details.text}`);
    } else if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      consoleErrors.push(`console.error: ${message.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
    } else if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      consoleErrors.push(`log: ${message.params.entry.text} ${message.params.entry.url || ""}`.trim());
    }
  });

  await pageSend("Page.enable");
  await pageSend("Runtime.enable");
  await pageSend("Log.enable");
  await pageSend("Emulation.setDeviceMetricsOverride", {
    width: windowSize.width,
    height: windowSize.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await pageSend("Emulation.setFocusEmulationEnabled", { enabled: true });

  const page = {
    send: pageSend,
    consoleErrors,
    async addInitScript(source) {
      await pageSend("Page.addScriptToEvaluateOnNewDocument", { source });
    },
    async setViewport(width, height, dpr = 1) {
      await pageSend("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
    },
    async navigate(url) {
      const loaded = new Promise((resolve) => {
        const off = onEvent((message) => {
          if (message.sessionId === sessionId && message.method === "Page.loadEventFired") {
            off();
            resolve();
          }
        });
      });
      await pageSend("Page.navigate", { url });
      await Promise.race([loaded, sleep(15000)]);
    },
    async reload() {
      const loaded = new Promise((resolve) => {
        const off = onEvent((message) => {
          if (message.sessionId === sessionId && message.method === "Page.loadEventFired") {
            off();
            resolve();
          }
        });
      });
      await pageSend("Page.reload", { ignoreCache: true });
      await Promise.race([loaded, sleep(15000)]);
    },
    async evaluate(expression, { awaitPromise = true } = {}) {
      const result = await pageSend("Runtime.evaluate", {
        expression,
        awaitPromise,
        returnByValue: true,
        userGesture: true,
      });
      if (result.exceptionDetails) {
        const detail = result.exceptionDetails;
        throw new Error(`evaluate failed: ${detail.exception?.description || detail.text}\n  in: ${expression.slice(0, 200)}`);
      }
      return result.result.value;
    },
    async waitFor(expression, { timeout = 15000, interval = 120, label = expression } = {}) {
      const end = Date.now() + timeout;
      let lastError = null;
      while (Date.now() < end) {
        try {
          const value = await page.evaluate(expression);
          if (value) return value;
        } catch (error) {
          lastError = error;
        }
        await sleep(interval);
      }
      throw new Error(`waitFor timed out after ${timeout} ms: ${label}${lastError ? ` (${lastError.message})` : ""}`);
    },
    async click(selector) {
      const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
      if (!ok) throw new Error(`click: selector not found: ${selector}`);
      await sleep(60);
    },
    async type(selector, text) {
      const ok = await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.focus();
        el.value = ${JSON.stringify(text)};
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw new Error(`type: selector not found: ${selector}`);
    },
    async pressKey(key, { ctrl = false } = {}) {
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ctrlKey: ${ctrl}, bubbles: true }))`);
      await sleep(80);
    },
    async setFileInput(selector, files) {
      const objectId = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) window.__cdpFileInput = el; return !!el; })()`);
      if (!objectId) throw new Error(`setFileInput: selector not found: ${selector}`);
      const { result } = await pageSend("Runtime.evaluate", { expression: "window.__cdpFileInput" });
      await pageSend("DOM.setFileInputFiles", { files, objectId: result.objectId });
      await sleep(80);
    },
    async screenshot(path, { fullPage = false } = {}) {
      const params = { format: "png", fromSurface: true, captureBeyondViewport: fullPage };
      if (fullPage) {
        const metrics = await pageSend("Page.getLayoutMetrics");
        const { width, height } = metrics.cssContentSize;
        params.clip = { x: 0, y: 0, width, height, scale: 1 };
      }
      const { data } = await pageSend("Page.captureScreenshot", params);
      writeFileSync(path, Buffer.from(data, "base64"));
      return path;
    },
    async setOffline() {
      await pageSend("Network.enable");
      await pageSend("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    },
  };

  const close = async () => {
    try {
      await Promise.race([send("Browser.close"), sleep(1500)]);
    } catch {
      /* ignore */
    }
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    await sleep(150);
    if (proc.exitCode === null) proc.kill("SIGKILL");
  };

  return { page, send, close, consoleErrors, port, proc };
}

export { sleep };
