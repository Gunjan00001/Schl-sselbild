// Local key persistence. The browser app runs on the Windows PC, so
// localStorage is the Mixed Reality Link analogue of the Quest port's key.bin
// in persistentDataPath: one 32-byte AES-256 key, created on first run,
// never committed, never shown on a composed page.

import { ErrorCodes, SchlusselbildError } from "./errors.js";
import { fromBase64, toBase64, toHex } from "./bytes.js";
import { KEY_SIZE, formatKeyHex, generateKey, keyFingerprint, parseKey } from "./keys.js";

export const KEY_STORAGE_KEY = "schlusselbild.mrl.key.v1";

export class KeyStore {
  /**
   * @param {{getItem:Function,setItem:Function,removeItem?:Function}} [storage]
   * @param {string} [storageKey]
   */
  constructor(storage, storageKey = KEY_STORAGE_KEY) {
    this.storage = storage || null;
    this.storageKey = storageKey;
    this.key = this._read();
  }

  _read() {
    if (!this.storage) return null;
    try {
      const text = this.storage.getItem(this.storageKey);
      if (!text) return null;
      const bytes = fromBase64(text);
      return bytes.length === KEY_SIZE ? bytes : null;
    } catch {
      return null;
    }
  }

  _persist(key) {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, toBase64(key));
    } catch {
      /* storage unavailable: the key lives for this session only */
    }
  }

  hasKey() {
    return this.key instanceof Uint8Array && this.key.length === KEY_SIZE;
  }

  /** @returns {Uint8Array|null} copy of the key */
  load() {
    return this.hasKey() ? this.key.slice() : null;
  }

  /** Load the stored key, or generate + persist a fresh one on first run. */
  ensureKey() {
    if (!this.hasKey()) {
      this.key = generateKey();
      this._persist(this.key);
    }
    return this.key.slice();
  }

  /** Replace the key from raw bytes. */
  set(key) {
    if (!(key instanceof Uint8Array) || key.length !== KEY_SIZE) {
      throw new SchlusselbildError(ErrorCodes.KEY_INVALID_LENGTH, `Key must be ${KEY_SIZE} bytes`);
    }
    this.key = key.slice();
    this._persist(this.key);
    return this.key.slice();
  }

  /** Replace the key from user text (hex or base64). */
  setFromText(text) {
    return this.set(parseKey(text));
  }

  /** Generate and store a brand-new random key. */
  rotate() {
    return this.set(generateKey());
  }

  clear() {
    this.key = null;
    if (this.storage) {
      try {
        if (this.storage.removeItem) this.storage.removeItem(this.storageKey);
        else this.storage.setItem(this.storageKey, "");
      } catch {
        /* ignore */
      }
    }
  }

  toHex() {
    return toHex(this.key || new Uint8Array(0));
  }

  async fingerprint() {
    if (!this.hasKey()) return "";
    return keyFingerprint(this.key);
  }
}

export { formatKeyHex };
