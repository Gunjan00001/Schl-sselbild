// Inline stroke icons (24x24 grid, currentColor). Keeps the app dependency-free
// and crisp at every text scale.

const PATHS = {
  lock: '<rect x="3" y="11" width="18" height="11" rx="2.2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 20 3M16 7l3 3M13.5 9.5l2.5 2.5"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3.2v3.2H14zM20 14v.01M14 20v.01M20 20v.01M20 17.2h.01M17.2 20h.01"/>',
  scan: '<path d="M3 7.5V5a2 2 0 0 1 2-2h2.5M16.5 3H19a2 2 0 0 1 2 2v2.5M21 16.5V19a2 2 0 0 1-2 2h-2.5M7.5 21H5a2 2 0 0 1-2-2v-2.5M4 12h16"/>',
  settings: '<path d="M4 21v-6.5M4 10V3M12 21v-8.5M12 8.5V3M20 21v-4.5M20 12V3M1.5 14.5h5M9.5 8.5h5M17.5 16.5h5"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.1 9a3 3 0 0 1 5.83 1c0 2-3 2.6-3 2.6M12 17h.01"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  camera: '<path d="M22.5 7.5 16 12l6.5 4.5v-9z"/><rect x="1.5" y="5.5" width="14.5" height="13" rx="2.4"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  copy: '<rect x="9" y="9" width="12.5" height="12.5" rx="2.2"/><path d="M5.5 15H4.5a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2H13a2 2 0 0 1 2 2v1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  refresh: '<path d="M22 4.5v6h-6M2 19.5v-6h6"/><path d="M4.2 9.2a8.5 8.5 0 0 1 14-3.4L22 10.2M2 13.8l3.8 4.4a8.5 8.5 0 0 0 14-3.4"/>',
  play: '<path d="M6 3.8 20 12 6 20.2V3.8z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2.5" fill="currentColor" stroke="none"/>',
  shield: '<path d="M12 21.5s7.5-3.6 7.5-9.3V5.5L12 2.6 4.5 5.5v6.7c0 5.7 7.5 9.3 7.5 9.3z"/><path d="m9 11.8 2.2 2.2 4-4.2"/>',
  sparkles: '<path d="M11 3.5l1.7 4.3 4.3 1.7-4.3 1.7L11 15.5l-1.7-4.3L5 9.5l4.3-1.7L11 3.5zM19 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1zM5 14l.7 1.8 1.8.7-1.8.7L5 19l-.7-1.8-1.8-.7 1.8-.7L5 14z"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15.5l-4.5-4.5L5.5 21"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 16.5V11M12 7.7h.01"/>',
  alert: '<path d="M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4.5M12 17h.01"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2.4"/><path d="M8 21h8M12 17v4"/>',
  eye: '<path d="M1.5 12S5.5 4.5 12 4.5 22.5 12 22.5 12 18.5 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M3 6h18M8 6V4.2A2.2 2.2 0 0 1 10.2 2h3.6A2.2 2.2 0 0 1 16 4.2V6M19 6l-.9 13.8a2 2 0 0 1-2 1.9H7.9a2 2 0 0 1-2-1.9L5 6"/>',
  wand: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5M15 9h.01"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  fingerprint: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4M14 13.12c0 2.38 0 6.38-1 8.88M17.29 21.02c.12-.6.43-2.3.5-3.02M2 12a10 10 0 0 1 18-6M2 16h.01M21.8 16c.2-2 .131-5.354 0-6M5 19.5C5.5 17 7 12 7 12a7 7 0 0 1 .34-2.66M8.65 22c.21-.66.45-1.32.57-2M9 6.8a6 6 0 0 1 9 5.2v2"/>',
  clipboardCheck: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M9 14l2 2 4-4"/>',
};

/**
 * @param {keyof typeof PATHS} name
 * @param {number} [size]
 * @param {string} [extraClass]
 */
export function icon(name, size = 20, extraClass = "") {
  const body = PATHS[name] || PATHS.info;
  return (
    `<svg class="icon ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
  );
}
