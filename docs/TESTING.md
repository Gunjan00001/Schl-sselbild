# Testing

Verification is layered so everything provable without a headset is proven
deterministically, and the hardware-only gaps are stated plainly.

```bash
npm test            # node --test tests/unit/*.test.mjs   → 66 tests
npm run test:e2e    # node tests/e2e/e2e.mjs              → 19 steps + screenshots
```

Requirements: Node 22+ (built-in `node:test`, `WebSocket`, `fetch`), Google
Chrome (`CHROME_PATH` to override `/bin/google-chrome`), and `python3` with
`cryptography` for the live OpenSSL interop test (that one test skips cleanly if
the oracle is unavailable). On a fresh clone run `node scripts/install-deps.mjs`
once first — it extracts `pngjs` (used only by the test helpers to read PNG
fixtures) and the libraries that `scripts/vendor.mjs` copies into `app/vendor/`.
The app itself needs none of this to run.

## Unit tests — 66 (`tests/unit/`)

| File | Tests | What is proven |
|---|---|---|
| `bytes-keys.test.mjs` | 10 | Hex/base64/base64url round-trips, UTF-8 fatal decode, `parseKey` accepted forms (64 hex, `0x`, grouping separators, base64/url) and structured rejection codes, random key generation, SHA-256 key fingerprint format/stability. |
| `crypto.test.mjs` | 9 | Blob layout `nonce(12)‖tag(16)‖ciphertext` verified against raw WebCrypto output; round-trips for empty / unicode / 255 / 256 / 512 / 1000 / 4096-byte and emoji secrets; fresh nonce + ciphertext each encryption; **every byte** of the blob is authenticated (bit flip → `AUTH_FAILED`); wrong key → `AUTH_FAILED`; short blobs → `BLOB_TOO_SHORT`; key length validation; Python/OpenSSL known-answer vectors re-encrypt byte-identically; **live interop**: JS→Python and Python→JS via `tests/oracle/gcm_oracle.py`. |
| `envelope.test.mjs` | 8 | 256-byte chunk rule incl. empty payload and boundary sizes (256/257, 512/513); 255-chunk limit; every `parseEnvelope` rejection (short, length mismatch, chunk > 256, total 0, index out of range); order-independent reassembly incl. duplicates; reassembly rejections (empty, missing, conflicting duplicate, inconsistent total, out-of-range); `ChunkCollector` accumulation across frames, page-change restarts, malformed input leaving state intact. |
| `qr-page.test.mjs` | 15 | Frozen layout constants (48/36/24/3, 10 px modules, 4-module quiet zone, default title); grid dimensions; title scale 1×–3×; QR matrices round-trip raw binary payloads (0..255, 260 bytes, all-0xFF) through zxing-wasm; tile size = `(modules+8)×10` like the Python oracle; exact grid/page geometry for a 3-QR page; compose→decode round-trips for 8 secrets (empty, unicode, 256 B, 740 B/3 QR, 1024 B/5 QR, emoji×400); multi-row wrapping; empty-title layout; **Python fixtures → JS** (`page_short.png`, `page_multi.png` to their exact secrets); wrong key on fixtures → `AUTH_FAILED`; downscaled pages still decode; blank image → `NO_QR_FOUND`; stray QR → `NOT_AN_ENVELOPE`; tampered blob wrapped in a valid QR → `AUTH_FAILED`; secret size guards. |
| `scanner.test.mjs` | 12 | Single-frame decode; **cross-frame collection** (chunk 0 → duplicate → blank frame → chunk 2 → chunk 1 → decoded, collector reset); wrong key → `INVALID/AUTH_FAILED` + recovery after `setKey`; missing key → `INVALID/KEY_MISSING`; blank/no-QR and stray QR; thorough profile only tried when the cheap pass found nothing; envelope-looking QR → `NOT_AN_ENVELOPE` with header `cause`; mixing chunks of two pages never yields a false plaintext (restart on conflict); tampered complete set → `AUTH_FAILED`; `profilesForFrame` schedule; Python 3-QR fixture through the scanner.; still-image profile union (balanced sees 2/3, thorough sees 1/2 → merged completes the page, unmerged reports 2/3 missing). |
| `scan-loop.test.mjs` | 2 | `decodeEdgeFor`: quick/balanced frames cap at 1280 px, any profile list containing `thorough` gets 1920 px; `ScanLoop` can be constructed without a DOM and idling/stopping is a no-op. |
| `settings-camera.test.mjs` | 10 | Settings defaults / coercion / persistence / change-only notifications / corrupt storage / storage-less mode; camera scoring and source detection (`Mixed Reality Link Passthrough` beats avatar and webcams), saved-device preference and stale-id fallback, UI descriptions, DOMException → `CAMERA_*` mapping, `CameraSession` list/start/stop with injected `mediaDevices`, `KeyStore` first-run generation, persistence, hex import, rotate, clear, corrupt-storage recovery. |

### Python oracle

`tests/oracle/gcm_oracle.py` uses only `cryptography` (OpenSSL) and no project
code. `tests/fixtures/gcm_vectors.json` holds deterministic vectors (fixed key,
fixed nonces) for empty, short, unicode, 256-byte and 1000-byte secrets; the
test suite checks both decrypt and byte-identical re-encrypt, and spawns the
oracle live for two-way interop.

### Compatibility evidence (Python ↔ MRL app)

- **Python → app:** `tests/fixtures/page_short.png` (1 QR) and
  `page_multi.png` (3 QRs, 584-char secret) were composed by the original
  `legacy/python` pipeline. Unit tests decode both; the E2E suite imports
  `page_multi.png` through the real Scan screen UI.
- **App → Python (format):** the page layer writes the same envelope bytes into
  QR symbols with the same byte mode/ECC-H geometry, and the Python vectors
  prove the crypto blob is byte-identical. Full page-level Python decode of an
  app-composed PNG needs `qrcode`/`pyzbar`/`zxing-cpp` on the Python side and is
  not part of `npm test` (the Python oracle's QR dependencies are not
  installable on every dev box); the legacy Unity port's interop test remains
  the reference for that direction.

## End-to-end suite — 19 steps (`tests/e2e/e2e.mjs`)

Drives the real `index.html` in headless Google Chrome via a small built-in
CDP client (`tests/e2e/cdp.mjs`, Node 22 WebSocket — no Puppeteer). Chrome runs
with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream
--use-file-for-fake-video-capture=<y4m>`, so the app's **actual
`getUserMedia` → `<video>` → canvas → zxing-wasm → AES-GCM path** is exercised
against synthetic camera video. Videos are generated per run from QR pages
(`tests/e2e/y4m.mjs`, I420/Y4M):

| Video | Content |
|---|---|
| `short-page.y4m` | 1280×720 frame with the Python `page_short.png` fixture centred (valid page) |
| `pan-page.y4m` | A freshly composed 3-QR page (`"A" × 740`, equal tiles) shown **one QR at a time**, 24 frames each, looping — the fake camera "pans" across the page |
| `blurry-page.y4m` | The Short page shrunk to 96 px and blown back up, so no decoder can lock on — used for the plain SCANNING state and screenshots |

### Scenario A — walkthrough + live camera scan (14 steps)

1. Boots on Home with the fixture key loaded; fingerprint pill formatted.
2. Help dialog opens with the MRL guide; `Esc` closes it.
3. Create: empty state, live counter, *Encrypt & preview* enables preview canvas, meta = `1 QR code`, `PAGE READY`.
4. Create: a 1024-char secret shows `5 QR codes` and composes a 5-QR page.
5. Create: *Self-test* passes (encrypt → QR → decode → decrypt exact match).
6. Create: *Simulate scan* opens Decoded with the exact plaintext and source label "Demo page".
7. Key dialog rejects invalid text with an inline error, then loads the fixture key from grouped hex.
8. Settings: text size L scales root font size; colour-blind toggle flips `--ok` to `#58a6ff`; sensitivity switches; all persist across a reload; restored to defaults.
9. **Scan (fake camera, valid page):** Start scanning → scanning state → **Decoded via Live camera** with `secret_short.txt`; scanning stops.
10. **Return to Scan after a decode:** Decoded → Home → Scan shows the clean idle state — viewport `idle`, chip `READY`, hidden progress bar and banner, `Chunks 0 / 0`, placeholder visible (regression guard for the leftover 100% bar found in the resolution simulation, D33).
11. **Wrong key (reload with flipped key):** camera decodes the complete page → chip `INVALID — AUTH FAILED`, banner "Wrong key, or the page was altered", scanning continues on the Scan screen; Stop resets.
12. **Import image:** `page_multi.png` through the hidden file input → Decoded, exact 584-char secret, `3 QR chunks authenticated`, source "Imported image".
13. Importing a synthetic blank PNG → `NO QR FOUND` banner, stays on Scan.
14. Zero console errors / uncaught exceptions across the whole walkthrough.

### Scenario B — cross-frame chunk collection (2 steps)

15. With `pan-page.y4m`: reaching `collecting` state (progress bar visible, `COLLECTING CHUNKS` banner, `Chunks 1/3` or `2/3`) → then **Decoded** with the full 740-char secret, `3 QR chunks authenticated`, source `camera`. This is the end-to-end proof of the sharpened engine: no single frame ever contains the whole page.
16. Zero console errors.

### Scenario C — scanning state with an undecodable page (3 steps)

17. Idle viewport shows the camera-off placeholder (`14-scan-idle.png`).
18. Start scanning against `blurry-page.y4m`: viewport state `scanning`, chip `SCANNING…`, rolling fps and ms stats non-zero, banner present, stays on Scan (`04-scan-live.png`); `Esc` stops scanning.
19. Zero console errors.

The suite writes `docs/screenshots/01-…14-….png` as it runs (toasts cleared
before each capture).

## Verified vs. hardware-only

| Verified automatically | How |
|---|---|
| Wire format, crypto, envelope, QR encode/decode, page layout | Unit tests + Python oracle |
| Python-made pages decrypt to exact secrets | Unit tests + E2E import step |
| Camera → decode → decrypt → Decoded screen | E2E with fake webcam Y4M video |
| Still images union detections across decode profiles | Unit test with partial decoders; E2E import step |
| Multi-QR page collected across frames | E2E Scenario B + unit tests |
| Wrong key / tampered page → INVALID, no plaintext | Unit tests + E2E Scenario A step 11 |
| Camera preference logic for `Mixed Reality Link Passthrough` | Unit tests (`pickCameraDevice`, scoring) |
| Settings/key persistence, accessibility attributes, dialogs | E2E Scenario A + unit tests |

| Needs real hardware (not machine-verified) | Why |
|---|---|
| The actual `Mixed Reality Link Passthrough` device label and stream quality (resolution, fps, focus, latency) | Only exists during a live MRL session between a paired Windows 11 PC and a Quest 3 / 3S |
| Camera permission prompt on Windows 11 + Edge | Browser/OS UI, simulated with Chrome's fake UI in E2E |
| Optical robustness in a real room (glare, distance, page size in frame) | The fake camera video is clean; the Python oracle's `gate_page.py` remains the degradation study for the QR format |
| Readability and comfort of the UI at MRL's virtual-monitor distance | Subjective; the S/M/L type scale and 16:10 layout are designed for it |

When reporting results, quote them as: **66/66 unit tests, 19/19 E2E steps;
real MRL passthrough still to be confirmed on a paired Quest 3.**
