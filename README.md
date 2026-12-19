# Schlüsselbild — Mixed Reality Link edition

![Schlüsselbild — a virtual monitor running the app, the decrypted plaintext as a glass card, and the QR page below it](blender/renders/mrl-concept.png)

An encrypted-page privacy demo, rebuilt for **Mixed Reality Link**. A secret is
encrypted (AES-256-GCM) and printed onto an ordinary-looking page as one or more
QR codes. Anyone glancing at the page — or scanning a QR with a phone — recovers
only random ciphertext. With the same 32-byte key loaded, the app reads the page
through the **Meta Quest 3 passthrough camera** (exposed to Windows as the
`Mixed Reality Link Passthrough` webcam) and shows the plaintext on your
virtual monitor.

This is a college / proof-of-concept project, **not** a production security product.

## Status

**1.0.3** — retargeted from a native Quest APK to a Mixed Reality Link desktop
app, with a sharpened scan engine, a rebuilt Soft Glass UI and Blender-made
brand assets. Verified by **66 unit tests** and a **19-step headless-Chrome
end-to-end suite** that plays real QR pages into a fake webcam.

| | |
|---|---|
| **Create** | Type a secret → AES-256-GCM → segmented QR page → preview → export PNG |
| **Scan** | Pick the camera (prefers `Mixed Reality Link Passthrough`) → decode every QR → collect chunks across frames → decrypt → show plaintext |
| **Also** | Import a page image (file, drag-drop or paste), in-memory demo page, one-click self-test |
| **UI** | Five screens (Home, Create, Scan, Decoded, Settings) + Help and Key dialogs, Soft Glass 2.0 “Aurora” theme |
| **Engine** | WebCrypto AES-256-GCM · zxing-wasm multi-symbol reader (vendored, offline) · cross-frame `ChunkCollector` · profiled decode passes (quick → thorough, unioned for still images) · full-resolution thorough frames |
| **Compatibility** | Byte-compatible with the Python oracle (`legacy/python`) and the archived Quest port (`legacy/quest-unity`) in both directions |

## How Mixed Reality Link fits

[Mixed Reality Link](docs/MIXED-REALITY-LINK.md) is Microsoft's Windows 11 app
that streams your PC desktop into Quest 3 / 3S as virtual monitors (paired with
Virtual Display on the headset, over Wi‑Fi or USB‑C). Since PC app
**26.9105.9070.0** it also exposes the headset's forward-facing camera to Windows
as an ordinary webcam called **`Mixed Reality Link Passthrough`**.

That is all this project needs:

```text
Quest 3 passthrough camera ──(Mixed Reality Link)──▶ Windows webcam
        │                                                   │ getUserMedia
        │                                                   ▼
        │                            Schlüsselbild (Edge/Chrome on the PC)
        │                              QR decode → chunks → AES-256-GCM
        ▼                                                   │
   paper page in the room                              plaintext on the virtual monitor
```

- **No APK, no ADB, no headset install.** The app is a static web app served
  from `http://localhost` on the PC; Mixed Reality Link shows it on the virtual
  monitor and lights up passthrough around it.
- **What it cannot do through MRL:** the passthrough feed is a plain 2D webcam
  stream with no camera pose or intrinsics, so a desktop app cannot pin the
  plaintext to the paper in 3D. The world-anchored overlay remains in the
  archived native Quest port under [`legacy/quest-unity/`](legacy/quest-unity/).
  See [`docs/MIXED-REALITY-LINK.md`](docs/MIXED-REALITY-LINK.md) for the full
  support matrix.

## Quick start (Windows 11 + Meta Quest 3 / 3S)

1. **Pair the headset.** Install/update **Mixed Reality Link** from the
   Microsoft Store (PC app `26.9105.9070.0` or newer), open **Virtual Display**
   on the Quest and start a session with passthrough on.
2. **Start the app on the PC.** Install Node.js 18+ if needed, then double-click
   **`start.cmd`** (or run `node server/server.mjs --open`). Edge opens
   `http://localhost:4173/` in app mode; allow camera access.
3. **Create a page.** *Create a page* → type a secret → **Encrypt & preview** →
   **Export PNG** → show the PNG full-screen on a phone or print it.
4. **Reveal it.** *Scan a page* → **Start scanning** → pick
   **★ Mixed Reality Link Passthrough** if it is not selected → look at the page.
   The plaintext opens on the virtual monitor.

No headset? Plug in any webcam, or use **Import image**, **Demo page** or
**Simulate scan** — the same engine runs in all cases.

## Compatibility (hard requirement)

The wire format is frozen and identical to `legacy/python` and the archived
Unity port:

| Layer | Format |
|-------|--------|
| Crypto blob | `nonce(12) ‖ tag(16) ‖ ciphertext` — AES-256-GCM, UTF-8 plaintext, fresh random nonce per encryption |
| QR envelope | `[index:1][total:1][chunk_len:2 BE][chunk bytes]`, chunks of 256 bytes, ≤ 255 chunks, order-independent |
| QR symbols | Byte mode, ECC level **H**, 10 px modules, 4-module quiet zone |
| Page layout | 48 px margin, 36 px gutter, 24 px title gap, 3 QR columns; the title band is cosmetic (canvas text in the browser, the same 5×7 bitmap font headlessly) |

A page composed by the Python tool decrypts in this app, and vice versa; the
committed Python-made fixtures (`tests/fixtures/page_short.png`,
`page_multi.png`) decode to their exact secrets in both unit and end-to-end
tests.

## What changed from the native Quest port

| | Quest port (`legacy/quest-unity`, v0.7.0) | Mixed Reality Link edition (v1.0.3) |
|---|---|---|
| Runtime | Unity 6 + Meta XR SDK, ARM64 APK on Quest | Static web app in Edge/Chrome on the Windows PC; shown via MRL virtual monitor |
| Camera | `Meta.XR.PassthroughCameraAccess` in-headset | `getUserMedia` on the MRL Passthrough webcam, preferred automatically by label |
| Spatial overlay | World-space canvas pinned to the page | Plaintext on the virtual monitor (no pose from MRL) |
| Scan engine | Decode every QR in one frame; all chunks must be visible together | **Chunks are collected across frames**, cheap/thorough decode profiles (unioned for still images, full-res on thorough frames), structured statuses, 3-second INVALID recovery |
| Crypto | Pure-managed C# AES-GCM | Browser-native WebCrypto AES-256-GCM |
| QR library | ZXing.Net (`zxing.dll`) | zxing-wasm reader 3.1.9 (vendored, 0.9 MB, offline) |
| UI | World-space uGUI, controller rays + keypad | Responsive DOM/CSS, Soft Glass 2.0, mouse/keyboard, S/M/L type scale, colour-blind palette |
| Input | Touch Plus controllers / hands | Physical keyboard + mouse on the PC, drag-drop / paste images |
| Brand art | Procedural sprites | Blender-modelled 3D emblem (PNG + GLB + `.blend`) and concept key art |

## Repository layout

```text
Schl-sselbild/
├── index.html, app/            # the Mixed Reality Link app (open via the local server)
│   ├── js/core/                #   DOM-free engine: crypto, keys, envelope, QR, page, scanner, camera, settings
│   ├── js/ui/                  #   DOM helpers, icons, canvas title renderer, scan loop
│   ├── vendor/                 #   vendored zxing-wasm + qrcode-generator (committed, offline)
│   ├── assets/                 #   Blender-rendered emblem / icons
│   ├── styles.css, manifest.webmanifest
├── server/server.mjs           # zero-dependency static server on 127.0.0.1 (localhost = secure context)
├── start.cmd / start.sh        # one-click launch (opens Edge app mode on Windows)
├── tests/
│   ├── unit/                   # 66 node:test tests (engine, camera selection, settings, keystore)
│   ├── e2e/                    # 19-step headless-Chrome suite with fake webcam video (Y4M)
│   ├── oracle/gcm_oracle.py    # independent Python/OpenSSL AES-GCM oracle
│   └── fixtures/               # Python-made pages + oracle vectors
├── blender/                    # build_assets.py, .blend sources, emblem .glb, Cycles renders
├── docs/                       # architecture, decisions, UI design, build/deploy, testing, MRL notes, screenshots
├── legacy/python/              # original Kitsune implementation (reference + oracle)
├── legacy/quest-unity/         # archived v0.7.0 native Meta Quest 3 Unity port (+ its docs)
└── rules.md                    # version ledger (major.minor.bugs)
```

## Screens

| Home | Create |
|---|---|
| ![Home](docs/screenshots/01-home.png) | ![Create](docs/screenshots/02-create.png) |
| **Scan — collecting chunks** | **Decoded** |
| ![Scan](docs/screenshots/06-scan-collecting.png) | ![Decoded](docs/screenshots/05-decoded-camera.png) |

More in [`docs/screenshots/`](docs/screenshots/): live scanning, INVALID state,
settings (medium / large type), key dialog, help, imported-image decode.

## Controls & input

- **Mouse / keyboard:** every screen is ordinary DOM; `Tab` / `Enter` / `Space`
  work throughout.
- **Esc** closes dialogs, stops scanning, or goes back Home.
- **Ctrl+Enter** in Create encrypts and previews.
- **Ctrl+V** on Scan pastes an image from the clipboard; files can be dropped
  onto the camera preview.
- The camera selector defaults to *Auto (best camera)* and resolves to the
  highest-priority device — `Mixed Reality Link Passthrough` wins over other
  Mixed Reality Link cameras (avatar), generic passthrough names and webcams
  (marked with ★ in the list).

## Accessibility

- **Icon + word + colour** status everywhere (`✓ OK`, `× INVALID`,
  `… SCANNING`), never colour alone.
- **Text size S / M / L** scales the entire UI (0.9× / 1.0× / 1.2× root size).
- **Colour-blind-safe palette** swaps success/warning/error to blue / grey / orange.
- **Reduce motion** disables fades, glow animation and the scan line; the OS
  `prefers-reduced-motion` setting is honoured too.
- 48 px minimum control heights (56 px primary), visible focus rings, skip
  link, ARIA labels, `role="status"` live regions for banners and toasts.
- Status is always legible at a distance: large 16:10 preview, high-contrast
  chips, monospaced stats.

## Testing

```bash
npm test          # or: node --test tests/unit/*.test.mjs     → 66/66
npm run test:e2e  # or: node tests/e2e/e2e.mjs                → 19/19 + screenshots
```

- Unit tests run in Node 22 with no browser: WebCrypto vectors (incl. live
  interop with Python/OpenSSL), envelope invariants, QR round-trips, Python
  fixture decoding, cross-frame collection, wrong-key and tamper failures, page
  geometry, camera scoring, settings persistence, keystore.
- The E2E suite drives the real page in headless Chrome with a **fake webcam
  playing Y4M video of QR pages**: single-frame decode, a 3-QR page shown one QR
  at a time (cross-frame collection), wrong-key INVALID, image import, modals,
  settings, and console cleanliness. Details in [`docs/TESTING.md`](docs/TESTING.md).

## Toolchain

- **App:** vanilla ES modules + CSS, no build step. Runtime dependencies are
  vendored in `app/vendor/` (zxing-wasm 3.1.9, qrcode-generator 2.0.4);
  `node scripts/install-deps.mjs && node scripts/vendor.mjs` refreshes them;
  run `node scripts/install-deps.mjs` once on a fresh clone before `npm test`
  (it also extracts `pngjs`, which only the Node test helpers use).
- **Tests/dev:** Node.js 22 (built-in `node:test`, `WebSocket`, `fetch`),
  `pngjs` for reading/writing PNGs in Node, Google Chrome for E2E.
- **Blender 4.5 LTS:** `blender/build_assets.py` builds the emblem and concept
  scenes headlessly and renders them with Cycles (see [`blender/README.md`](blender/README.md)).
- **Legacy:** Python 3 + `cryptography` oracle; Unity 6 + Meta XR SDK in
  `legacy/quest-unity/`.

## Documentation

- [`docs/MIXED-REALITY-LINK.md`](docs/MIXED-REALITY-LINK.md) — what MRL supports, what it does not, setup and troubleshooting.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layers, data flow, file map, engine internals.
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — decision log (D22+; D1–D21 archived with the Quest port).
- [`docs/UI-DESIGN.md`](docs/UI-DESIGN.md) — Soft Glass 2.0 tokens, components, screens, accessibility.
- [`docs/BUILD-AND-DEPLOY.md`](docs/BUILD-AND-DEPLOY.md) — running on Windows, rebuilding assets, offline use.
- [`docs/TESTING.md`](docs/TESTING.md) — coverage, E2E design, verified vs hardware gaps.

## Versioning

See [`rules.md`](rules.md). Every update is tagged `major.minor.bugs`, the
in-app version (`app/js/version.js`, Settings → About, footer) mirrors the
ledger, and each release is git-tagged.
