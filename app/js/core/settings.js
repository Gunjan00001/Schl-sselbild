// Persisted preferences. Pure logic: storage is injected (localStorage in the
// browser, a Map-backed fake in tests). VR-only knobs from the Quest app (UI
// distance, seated mode, snap turn) are gone — they have no meaning on a
// virtual monitor — and camera/scan preferences took their place.

export const TEXT_SCALES = Object.freeze(["small", "medium", "large"]);
export const TEXT_SCALE_FACTORS = Object.freeze({ small: 0.85, medium: 1, large: 1.25 });
export const SCAN_SENSITIVITIES = Object.freeze(["quick", "balanced", "thorough"]);

export const DEFAULT_SETTINGS = Object.freeze({
  textScale: "medium",
  colorblindSafe: false,
  reduceMotion: false,
  cameraDeviceId: "",
  scanSensitivity: "balanced",
});

export const SETTINGS_STORAGE_KEY = "schlusselbild.mrl.settings";

/** Coerce anything (old data, tampered storage) into a valid settings object. */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    textScale: TEXT_SCALES.includes(source.textScale) ? source.textScale : DEFAULT_SETTINGS.textScale,
    colorblindSafe: source.colorblindSafe === true,
    reduceMotion: source.reduceMotion === true,
    cameraDeviceId: typeof source.cameraDeviceId === "string" ? source.cameraDeviceId.slice(0, 512) : "",
    scanSensitivity: SCAN_SENSITIVITIES.includes(source.scanSensitivity)
      ? source.scanSensitivity
      : DEFAULT_SETTINGS.scanSensitivity,
  };
}

export class SettingsStore {
  /**
   * @param {{getItem:Function,setItem:Function,removeItem?:Function}} [storage]
   * @param {string} [storageKey]
   */
  constructor(storage, storageKey = SETTINGS_STORAGE_KEY) {
    this.storage = storage || null;
    this.storageKey = storageKey;
    this.listeners = new Set();
    this.value = this._load();
  }

  _load() {
    if (!this.storage) return { ...DEFAULT_SETTINGS };
    try {
      const text = this.storage.getItem(this.storageKey);
      return normalizeSettings(text ? JSON.parse(text) : null);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  get() {
    return { ...this.value };
  }

  /** Apply a partial update, persist, and notify subscribers if anything changed. */
  update(patch) {
    const next = normalizeSettings({ ...this.value, ...(patch || {}) });
    const changed = Object.keys(next).some((key) => next[key] !== this.value[key]);
    if (!changed) return this.get();
    this.value = next;
    if (this.storage) {
      try {
        this.storage.setItem(this.storageKey, JSON.stringify(next));
      } catch {
        /* private mode / quota: settings still apply for this session */
      }
    }
    for (const listener of this.listeners) listener(this.get());
    return this.get();
  }

  reset() {
    return this.update({ ...DEFAULT_SETTINGS });
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
