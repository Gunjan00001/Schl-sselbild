# Architecture

Schlüsselbild for Mixed Reality Link is a static web app plus a zero-dependency
local server. The engine is DOM-free ES modules under `app/js/core/`, so the
exact same code runs in Edge/Chrome on the Windows PC and in Node for tests.

## Layers

```
ENCODE  (Create screen / core/page.js)
  secret string
      │  crypto.js  aesGcmEncrypt      WebCrypto AES-256-GCM, random 96-bit nonce
      ▼
  nonce(12) ‖ tag(16) ‖ ciphertext
      │  envelope.js  splitBlob        ≤255 chunks of 256 bytes
      ▼
  [index:1][total:1][len:2 BE][chunk]  per QR
      │  qr.js  encodeQrMatrix → renderQrTile   qrcode-generator, byte mode, ECC-H, 10 px modules, 4-module quiet zone
      ▼
  QR tiles ── page.js composePage (48 px margin, 36 px gutter, 24 px title gap, 3 cols, title band) ──▶ RGBA Raster
      │  ui/canvas-title.js (browser) or page-font.js bitmap (headless)
      ▼
  <canvas> preview ── Export PNG ──▶ downloads/schlusselbild-page-<stamp>.png

DECODE  (Scan screen / ui/scan-controller.js → core/scanner.js)
  <video> (Mixed Reality Link Passthrough webcam via getUserMedia)
      │  hidden canvas, ≤1280 px long edge (60 fps preview stays untouched)
      ▼
  RGBA frame
      │  qr-decode.js  decodeQrRgba    zxing-wasm reader, profiles: quick → thorough
      ▼
  QR payloads (raw bytes)
      │  envelopesFromResults          self-consistent headers only; strays/malformed separated
      ▼
  ChunkCollector (envelope.js)         ACROSS frames: add → complete → blob
      │  crypto.js  aesGcmDecrypt      tag verified by WebCrypto
      ▼
  plaintext ── handleScanResult ──▶ Decoded screen (only ever on ScanStatus.DECODED)
```

## Engine sharpening (what is different from a naive one-frame decoder)

| Mechanism | Where | Why it matters with MRL |
|---|---|---|
| **Cross-frame `ChunkCollector`** | `core/envelope.js` | A multi-QR page rarely fits one passthrough frame. Chunks are accumulated in any order across frames and the page completes while the viewer pans. A different `total` or a conflicting chunk for a held index restarts collection on the new page; a completed set is always consumed (reset) after the decrypt attempt. |
| **Profiled decode passes** | `core/qr-decode.js`, `core/scanner.js` | `quick` (no tryHarder, no invert/denoise) runs every frame; `thorough` (+tryHarder, invert, denoise) is tried only when the cheap pass found nothing, on a schedule set by the sensitivity setting (`profilesForFrame`). |
| **Still-image profile union** | `core/scanner.js` `mergeProfiles` | An imported PNG, demo page or self-test never changes, so *every* profile runs and their envelopes are unioned into the collector: a QR only the thorough pass can read completes a page whose other QRs the balanced pass saw. |
| **Full-resolution thorough frames** | `ui/scan-controller.js` `decodeEdgeFor` | Quick/balanced frames are capped at 1280 px for speed; frames scheduled with a `thorough` pass are drawn at up to 1920 px, the passthrough stream's native resolution, so small or distant QRs keep their modules. |
| **Structured results, never exceptions** | `core/errors.js`, `core/scanner.js` | Every frame yields `no-qr`, `collecting {have,total,missing}`, `decoded {plaintext,chunkCount}`, or `invalid {reason}` with stable codes (`AUTH_FAILED`, `NOT_AN_ENVELOPE`, `ENVELOPE_BAD_LENGTH`, `KEY_MISSING`, …). The camera loop cannot be wedged by a bad frame. |
| **Self-consistent envelope gate** | `core/page.js` `envelopesFromResults` | A random QR (URL, menu) has ≥4 bytes but no valid header → reported as `NOT_AN_ENVELOPE` with the header reason kept in `cause`, instead of leaking a misleading "chunk length" error. |
| **Strict header validation** | `core/envelope.js` `parseEnvelope` | Rejects short envelopes, declared/carried length mismatch, chunks > 256 bytes, `total == 0`, `index ≥ total`; `reassemble` additionally rejects inconsistent totals, conflicting duplicates and missing indices, and tolerates identical duplicates. |
| **Every error path fails closed** | `core/crypto.js` | Wrong key, tampered nonce/tag/ciphertext or a flipped bit → `AUTH_FAILED`; non-UTF-8 authenticated bytes → `PLAINTEXT_NOT_UTF8`; short blobs → `BLOB_TOO_SHORT` before WebCrypto is touched. Text is only returned after `subtle.decrypt` succeeds. |
| **Single-flight, time-boxed scan loop** | `ui/scan-controller.js` | The next frame is scheduled only after the current decode finishes (55 ms base interval), so slow PCs drop frame rate instead of piling up work. Stats: rolling fps, EMA of decode ms, last total ms. The canvas is created lazily, so the loop is constructible without a DOM. |
| **Fast SIMD-free pixel path** | `core/raster.js` | QR tiles are drawn run-length per module row; page composition and PNG previews work on one RGBA buffer; `downscale` uses an exact area-average box filter so QR edges stay crisp. |
| **Camera preference logic** | `core/camera.js` | Pure scoring: `Mixed Reality Link Passthrough` (100) > other Mixed Reality Link cameras incl. Avatar (80, avatar −20) > generic "passthrough" (60) > webcam (10). A saved device id wins if still present; stale ids fall back to the best match. |

## Module map

| Path | Responsibility | DOM? |
|---|---|---|
| `app/js/core/bytes.js` | UTF-8, hex, base64/base64url, binary-string helpers | no |
| `app/js/core/errors.js` | `SchlusselbildError`, stable codes, human messages, reason labels | no |
| `app/js/core/crypto.js` | AES-256-GCM blob encrypt/decrypt (`nonce‖tag‖ciphertext`) | WebCrypto |
| `app/js/core/keys.js` | Key generation, `parseKey` (hex/base64/base64url, separators), fingerprint (SHA-256) | WebCrypto |
| `app/js/core/envelope.js` | Envelope split/parse/reassemble + `ChunkCollector` | no |
| `app/js/core/qr.js` | QR matrix (`qrcode-generator`) + RGBA tile renderer | no |
| `app/js/core/qr-decode.js` | zxing-wasm reader loader, decode profiles, result mapping to raw bytes | wasm |
| `app/js/core/raster.js` | RGBA pixel buffer: fill, blit, blend, crop, pad, area-average resize | no |
| `app/js/core/page-font.js` | 5×7 title bitmap font (ported from the Quest port) | no |
| `app/js/core/page.js` | Layout constants, `composePage`, `decodePageImage`, chunk estimates | no |
| `app/js/core/scanner.js` | `FrameScanner` state machine over `ChunkCollector`, `profilesForFrame` | no |
| `app/js/core/settings.js` | Validated, persisted preferences (`SettingsStore`) | injected storage |
| `app/js/core/keystore.js` | Local 32-byte key persistence (`KeyStore`) | injected storage |
| `app/js/core/camera.js` | Camera scoring/picking, error mapping, `CameraSession` (getUserMedia wrapper) | thin |
| `app/js/ui/icons.js`, `dom.js` | Inline SVG icon set; `$`, banners, toasts, clipboard, download | yes |
| `app/js/ui/canvas-title.js` | Fitted Canvas-2D title band renderer (blended onto the raster) | yes |
| `app/js/ui/scan-controller.js` | `ScanLoop` (video → canvas → `FrameScanner`), `decodeEdgeFor`, file/image → RGBA | yes (lazy) |
| `app/js/main.js` | App controller: navigation, camera flow, create/scan/decoded/settings wiring, modals | yes |
| `app/js/version.js` | In-app version mirrored from `rules.md` | no |
| `server/server.mjs` | Static server on `127.0.0.1` (default 4173, next free port), MIME types incl. `application/wasm`, blocks dot-paths / `node_modules` / `legacy` | Node |
| `app/vendor/` | zxing-wasm reader ES build + 0.9 MB wasm, qrcode-generator ESM, licences | — |

## Runtime wiring (`app/js/main.js`)

```
boot()
 ├─ SettingsStore(localStorage)        → data-text-scale / data-colorblind / data-reduce-motion on <html>
 ├─ KeyStore(localStorage).ensureKey() → 32 random bytes on first run; fingerprint in pills/settings
 ├─ FrameScanner({ key })              → owns ChunkCollector; setKey() on key change
 ├─ CameraSession()                    → getUserMedia / enumerateDevices wrapper
 ├─ ScanLoop({ scanner, video, … })    → handleScanResult()
 ├─ createCanvasTitleRenderer()
 ├─ wireEvents(), wireToasts()
 └─ showScreen("home") → data-ready="true" → warmupQrDecoder() in the background
```

State lives in one `state` object (`screen`, `settings`, `key`, `composed`,
`scanning`, `camera`, `lastDecoded`). `showScreen(name)` hides all five screens,
shows one, restarts its entrance animation and runs enter hooks (Scan refreshes
the device list; Settings re-syncs controls; Decoded focuses *Copy text*).

### Scan flow

```
click Start scanning
  → refreshCameras({requestPermission:true})  (inside the click gesture, so labels unlock)
  → CameraSession.start(preferredDeviceId, <video>)   ← prefers MRL Passthrough
  → ScanLoop.start()  →  every tick:
        drawImage(video) → getImageData → FrameScanner.processFrame(image, {profiles: profilesForFrame(mode, n)})
        → handleScanResult(result)
             no-qr      → chip "SCANNING…", banner "Looking for a page…" (identical banners are not rewritten)
             collecting → chip "COLLECTING… 2/3", progress bar, missing list
             invalid    → chip "× INVALID — AUTH FAILED" / "NOT A SCHLÜSSELBILD PAGE", banner, 3 s recovery
             decoded    → viewport "found", stop loop + camera, reset collector, open Decoded
```

`Import image`, `Demo page`, `Simulate scan` and the Create screen's
`Self-test` use fresh `FrameScanner` instances with the same key, so a partial
live scan can never mix with an offline decode.

### Title band, preview and export

`composePage` encrypts → splits → renders QR tiles → measures the title via the
injected `titleRenderer` → builds one RGBA `Raster`. The browser renderer draws
the title with Canvas 2D at a size fitted to the grid width and alpha-blends it
into the raster; the headless default uses the 5×7 bitmap font ported from the
Quest port. `main.js` writes the raster into `<canvas id="create-preview-canvas">`
with `putImageData`; the same canvas is the PNG export source (`toBlob`).

## Data-flow guarantees

- **Confidentiality of the artifact:** the page contains only `nonce‖tag‖ciphertext`
  and a public title; the key never leaves the browser profile.
- **Integrity:** plaintext is shown only after WebCrypto verifies the GCM tag of
  a completely reassembled blob; any other outcome is a status, never text.
- **Order independence:** chunks are indexed in their 4-byte header; identical
  duplicates are harmless, conflicting duplicates restart collection.
- **Determinism where it matters:** layout constants, QR sizes and envelope
  bytes are fixed and covered by tests; the nonce is the only random input.

## Storage

| Key | Store | Content |
|---|---|---|
| `schlusselbild.mrl.key.v1` | `localStorage` | base64 of the 32-byte AES-256 key (created on first run, recoverable via *Copy key (hex)*) |
| `schlusselbild.mrl.settings` | `localStorage` | `{textScale, colorblindSafe, reduceMotion, cameraDeviceId, scanSensitivity}` |

If storage is unavailable (private mode / quota), the key and settings live for
the session only. The server never sees either value.

## Archived architecture

The native Quest port (v0.7.0) and its original architecture documentation,
decision log D1–D21, UI design and knowledge graph are preserved under
[`legacy/quest-unity/docs/`](../legacy/quest-unity/docs/).
