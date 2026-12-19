# Build and deploy

There is nothing to compile: the app is static files served from `127.0.0.1` on
the Windows PC, and Mixed Reality Link shows that desktop on the Quest 3 / 3S
virtual monitor.

## Prerequisites

| On the Windows 11 PC | Why |
|---|---|
| **Windows 11 22H2+** and **Mixed Reality Link** PC app `26.9105.9070.0`+ (latest available) | Streams the desktop into the headset and exposes `Mixed Reality Link Passthrough` as a webcam |
| **Node.js 18+** (22 LTS recommended) | Runs the zero-dependency local server (`server/server.mjs`) |
| **Microsoft Edge** or Chrome | Runs the app; `start.cmd` opens Edge in app mode |
| Camera privacy setting allowing desktop apps | Otherwise Windows hides the MRL webcam from the browser |

| On the headset | Why |
|---|---|
| **Meta Quest 3 / 3S**, Horizon OS up to date | Virtual Display (Windows App) + colour passthrough |
| Paired with the PC (Wi‑Fi, or USB‑C data cable with *Settings → Link → USB connection for apps*) | An active MRL session is what creates the passthrough webcam |

## Run the app (end user)

1. Start the Mixed Reality Link session (Virtual Display in the headset, PC app
   running, passthrough on).
2. Double-click **`start.cmd`** in the repository root (or run
   `node server/server.mjs --open` in a terminal).
3. Edge opens `http://localhost:4173/` in a standalone app window. Click
   **Allow** when asked for camera access (first run only).
4. On *Scan*, press **Start scanning**. The camera selector marks
   `★ Mixed Reality Link Passthrough`; the *Camera source* card shows
   **MRL Passthrough · Detected**.

`start.cmd` picks the next free port (4173 + 1…) if 4173 is occupied; the
console prints the URL. `server.mjs` accepts `--port N`, `--open`, `--quiet`.

Without a headset the same app works with any webcam, **Import image**,
**Demo page**, or **Simulate scan** on the Create screen.

## How deployment works through Mixed Reality Link

```
PC (Windows 11)                                              Quest 3 / 3S
┌─────────────────────────────────────────────┐              ┌──────────────────────────┐
│ start.cmd → node server/server.mjs          │              │ Virtual Display (MRL)    │
│   └─ Edge --app=http://localhost:4173       │              │  └─ virtual monitor #1   │
│        ├─ DOM/CSS UI  (app/js/main.js)      │  MRL stream  │       shows the PC app   │
│        ├─ getUserMedia ──▶ Passthrough cam  │◀────────────▶│  passthrough camera ─────┼──▶ appears in
│        └─ zxing-wasm decode → AES-GCM       │   desktop +  │  (forward RGB)           │    Windows as
│                                             │   webcam     │                          │    "Mixed Reality
└─────────────────────────────────────────────┘              └──────────────────────────┘     Link Passthrough"
```

- The server binds `127.0.0.1` only; no firewall rule, no LAN exposure.
- `http://localhost` is a browser secure context, so WebCrypto and
  `getUserMedia` work without HTTPS certificates. Do **not** serve the folder
  from a LAN IP over plain HTTP — cameras stay hidden there.
- Offline: all code, the WASM decoder, the QR encoder and the UI assets are
  local; MRL keeps working over USB‑C without Wi‑Fi once paired.

### Install as a desktop app (optional)

In Edge: **… → Apps → Install this site as an app** (or Chrome: *Cast, save
and share → Install page as app*). `app/manifest.webmanifest` plus the
Blender-rendered icons give it a Start-menu entry and its own window.

## Repository scripts

```bash
node scripts/install-deps.mjs   # fetch zxing-wasm, qrcode-generator, pngjs tarballs into node_modules
node scripts/vendor.mjs         # copy browser files into app/vendor/ (committed; only needed when updating)
npm start                       # node server/server.mjs
npm test                        # 66 unit tests
npm run test:e2e                # 19-step headless-Chrome E2E + docs/screenshots
```

The committed repo runs without running any of the install scripts — they only
matter for refreshing third-party code. (`install-deps.mjs` downloads registry
tarballs directly because npm's content cache on some shared filesystems fails
with `EEXIST/EBUSY` on rename; `pngjs` is the only dev dependency actually
needed beyond Node and Chrome.)

## Rebuilding the Blender assets (optional)

Requires **Blender 4.5 LTS**. All outputs are committed, so this is only needed
after editing `blender/build_assets.py`.

```bash
# keep Blender's config/cache inside the repo when running on a shared machine
mkdir -p .scratch/blender/config .scratch/blender/scripts .scratch/tmp
export BLENDER_USER_CONFIG="$PWD/.scratch/blender/config"
export BLENDER_USER_SCRIPTS="$PWD/.scratch/blender/scripts"
export TMPDIR="$PWD/.scratch/tmp"

blender -b --python blender/build_assets.py -- emblem concept
```

| Output | What it is |
|---|---|
| `blender/renders/emblem-1024.png` | Transparent Cycles render of the glass-tile emblem |
| `app/assets/emblem-512.png`, `emblem-256.png`, `icon-512.png`, `favicon.png` | Cropped, squared, downscaled copies used by the UI/manifest |
| `blender/exports/schlusselbild_emblem.glb` | Emblem as GLB (reusable in Unity / other MR tools) |
| `blender/schlusselbild_emblem.blend`, `schlusselbild_mrl_concept.blend` | Editable sources |
| `blender/renders/mrl-concept.png` | README / docs key art (uses `docs/screenshots/01-home.png` and the short fixture page as textures) |

Render the concept **after** an E2E run, because its monitor texture is
`docs/screenshots/01-home.png`. On 32 CPU cores the emblem takes ~7 s and the
concept ~10 s with Cycles.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `'node' is not recognized` in `start.cmd` | Install Node.js 18+ from nodejs.org and run `start.cmd` again. |
| Page loads but no camera is listed | Use the `http://localhost` URL from the start script (not a LAN IP or `file://`); press **Detect cameras**; allow camera permission; update the MRL PC app; start the Virtual Display session. |
| `Mixed Reality Link Passthrough` missing on AMD PCs | Update the MRL PC app to `26.11050.1020.0` or newer (camera fix). |
| `INVALID — AUTH FAILED` while scanning your own page | You are using a different key than the one that created the page (key pill → *Replace key…*, or paste the original hex). |
| `Camera is busy in another app` | Close Teams/Zoom/Camera or another tab holding the webcam, then retry. |
| E2E: `Chrome not found` | Set `CHROME_PATH=/path/to/chrome` (or install Google Chrome). |
| E2E flaky on a loaded machine | Re-run; give the pan scenario headroom by closing CPU-heavy jobs (default timeouts: 20–30 s per step). |
