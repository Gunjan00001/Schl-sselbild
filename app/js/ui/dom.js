// Tiny DOM helpers used by main.js. No framework, no build step.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/** Escape text for safe innerHTML interpolation. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Format a timestamp as HH:MM:SS (local). */
export function formatTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Simple event bus for toasts (main.js wires the DOM). */
const toastListeners = new Set();
export function onToast(listener) {
  toastListeners.add(listener);
  return () => toastListeners.delete(listener);
}
export function toast(message, tone = "info") {
  for (const listener of toastListeners) listener({ message, tone });
}

/** Copy text with a graceful fallback when the async clipboard is blocked. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Trigger a browser download for a Blob. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Put a short status message inside a banner element with icon+word+colour. */
export function setBanner(element, { tone = "info", iconHtml = "", title = "", text = "" } = {}) {
  if (!element) return;
  element.className = `banner banner--${tone}`;
  element.innerHTML =
    `<span class="banner__icon">${iconHtml}</span>` +
    `<span class="banner__body">${title ? `<strong class="banner__title">${escapeHtml(title)}</strong>` : ""}` +
    `<span class="banner__text">${escapeHtml(text)}</span></span>`;
  element.hidden = false;
}

export function hideBanner(element) {
  if (!element) return;
  element.hidden = true;
  element.innerHTML = "";
}
