# Decision log — Mixed Reality Link edition

Decisions **D1–D21** belong to the native Quest port and are archived unchanged
in [`legacy/quest-unity/docs/DECISIONS.md`](../legacy/quest-unity/docs/DECISIONS.md).
The format stays the same: **Decision — Reason — Consequence.** New decisions
are appended and the `rules.md` ledger records the version each shipped in.

## D22 — Retarget runtime to Mixed Reality Link (desktop web app on the PC)

- **Decision:** Replace the native Quest 3 Android app as the primary target with
  a static web app that runs in Edge/Chrome on the Windows 11 PC and is shown on
  a Mixed Reality Link virtual monitor. The Unity project moves verbatim to
  `legacy/quest-unity/`.
- **Reason:** Since MRL PC app `26.9105.9070.0`, Windows sees the Quest 3
  passthrough camera as an ordinary webcam (`Mixed Reality Link Passthrough`).
  Anything that can open a webcam — a browser, Blender, Unity, a native app —
  can therefore use the headset camera, with no APK, ADB, Android toolchain or
  headset install. MRL is the lowest-friction path to "look at the page in the
  headset, read the secret on your screen".
- **Consequence:** Architecture break → major version `1.0.0`. The headset now
  shows the app on a spatial virtual monitor instead of a world-space canvas
  (see D23); the Unity port is kept for the world-anchored variant and can be
  reopened from `legacy/quest-unity/`.

## D23 — Accept the 2D camera stream: overlay lives on the virtual monitor

- **Decision:** Do not attempt to pin the plaintext to the physical page in 3D.
  The plaintext appears on the MRL virtual monitor while the page stays visible
  in headset passthrough around it.
- **Reason:** MRL exposes the passthrough camera to Windows as a plain 2D video
  feed with no pose, intrinsics or depth. Any "AR anchoring" would be fake
  math. Honest 2D reveal is robust and works everywhere.
- **Consequence:** Documented prominently in-app (Help) and in
  `docs/MIXED-REALITY-LINK.md`. Revisit if MRL ever exposes camera pose or a
  camera-access API with tracking.

## D24 — Browser stack: vanilla ES modules, vendored WASM decoder, zero build

- **Decision:** Ship plain HTML/CSS/ES modules with no bundler or framework.
  Vendor `zxing-wasm` 3.1.9 (reader build, 0.9 MB wasm) and `qrcode-generator`
  2.0.4 ESM under `app/vendor/`.
- **Reason:** No toolchain to install or keep current; the whole app is
  diff-friendly text; `zxing-wasm` returns exact raw payload bytes (`result.bytes`)
  for multiple symbols per frame at native speed, and `qrcode-generator`'s byte
  mode maps characters with `& 0xff` so arbitrary ciphertext survives.
  Vendoring keeps the app fully offline — MRL sessions may have no network.
- **Consequence:** `app/vendor/` is committed (~1 MB). Refreshing dependencies
  is `node scripts/install-deps.mjs && node scripts/vendor.mjs`.

## D25 — Local static server for a secure context

- **Decision:** Serve the app from `node server/server.mjs` on `127.0.0.1`
  (default port 4173, next free port on conflict) and launch with `start.cmd`
  (Windows, Edge app mode) / `start.sh`.
- **Reason:** `getUserMedia` and WebCrypto require a secure context;
  `http://localhost` qualifies, `file://` and LAN `http://` do not. A
  zero-dependency Node server avoids Python versions and Windows firewall
  prompts (loopback only).
- **Consequence:** Node.js 18+ is the single prerequisite on the PC. The server
  never serves dot-folders, `node_modules` or `legacy/`.

## D26 — Key and settings storage: browser profile

- **Decision:** Store the 32-byte key (base64) and settings in
  `localStorage`; generate a random key on first run; expose *Copy key (hex)*,
  *Replace key…* (hex / base64 / base64url) and *New random key*.
- **Reason:** `localStorage` is the desktop-web analogue of the Quest port's
  `key.bin` in `persistentDataPath`; no filesystem permission prompt is needed.
  Keeping the key out of any server round-trip preserves the local-key trust
  model (D5).
- **Consequence:** Clearing site data loses the key unless it was copied first;
  documented in Settings and Help. Private windows keep the key for the session.

## D27 — Sharpen the scan engine: cross-frame collection and profiled passes

- **Decision:** Accumulate QR envelopes **across frames** in a `ChunkCollector`
  (order-independent; restart on page change or conflict), decode each frame
  with a cheap profile first and escalate to the thorough profile only when
  nothing was found or on scheduled frames, and return structured statuses
  instead of throwing.
- **Reason:** A 5-QR page never fits one passthrough frame at readable module
  size; the old engine required all chunks in a single frame. Re-running the
  expensive profile on every frame wastes the PC's time. A camera loop must
  treat every bad read as a normal outcome.
- **Consequence:** New statuses `collecting {have,total,missing}`; a complete
  set is consumed after one decrypt attempt (success or `AUTH_FAILED`); a
  foreign QR is reported as `NOT_AN_ENVELOPE` instead of a header error. Covered
  by unit tests and by the E2E pan scenario (three QRs shown one at a time).

## D28 — UI rebuilt as a responsive Soft Glass 2.0 "Aurora" web interface

- **Decision:** Keep the Soft Glass direction (navy, glass, violet accent,
  rounded shapes) but rebuild it as a responsive DOM/CSS design: aurora
  background, frosted cards with sheen, gradient primary buttons, top bar with
  camera and key status pills, tab-like nav, and five screens plus Help and Key
  dialogs.
- **Reason:** A virtual monitor is a 16:10/16:9 desktop window read from a
  headset at a metre or two; typography, contrast and a calm single-column
  flow matter more than VR-specific widgets. DOM gives crisp text at any scale
  and full keyboard/screen-reader support for free.
- **Consequence:** VR-only settings (UI distance, seated mode, snap turn) and
  the in-world keypad are removed; text size S/M/L, colour-blind-safe palette
  and reduce-motion remain, plus camera and scan-sensitivity settings. The app
  icon and hero emblem are a real 3D model rendered in Blender (D29).

## D29 — Blender for brand assets and concept key art

- **Decision:** Model the Schlüsselbild emblem (glass tile + 3D key + ring) in
  Blender with a scripted, headless pipeline (`blender/build_assets.py`):
  Cycles renders become the app icon, favicon and home illustration; the model
  is exported as GLB; a second scene renders the MRL reveal key art used in the
  README. `.blend` sources and renders are committed.
- **Reason:** A distinctive, ownable visual identity rendered reproducibly from
  source instead of binary-only art; GLB makes the emblem reusable in Unity or
  any MR tool; Blender's scripting keeps it reproducible in CI-like fashion.
- **Consequence:** Regenerating assets needs Blender 4.5 LTS (optional — the
  rendered PNGs are committed). See `blender/README.md`.

## D30 — Testing: DOM-free engine in Node, real browser with a fake webcam

- **Decision:** Unit-test the engine with `node:test` against Python-made
  fixtures and an OpenSSL oracle; run a headless-Chrome E2E suite that plays Y4M
  video of real QR pages into Chrome's fake webcam (`--use-file-for-fake-video-capture`),
  including a panned 3-QR page, wrong-key INVALID, and image import. Drive
  Chrome through a tiny built-in CDP client (Node 22 WebSocket) — no Puppeteer.
- **Reason:** The engine is pure logic and should be provable without a
  browser; the camera → decode → decrypt path deserves a real browser test as
  close to the device as possible. A fake webcam makes the optical loop
  deterministic on any Linux/Windows/macOS dev box.
- **Consequence:** `npm test` (66 tests at 1.0.1) and `npm run test:e2e` (18 steps +
  screenshots) run without headset hardware. Still hardware-only: real MRL
  passthrough quality and the actual `Mixed Reality Link Passthrough` device
  label on a paired PC.

## D31 — Versioning continues in `rules.md`

- **Decision:** Keep the `major.minor.bugs` ledger. Retargeting to Mixed Reality
  Link is the breaking architecture change → `1.0.0`; the engine sharpening, UI
  rebuild and Blender brand assets ship inside that same retarget release.
- **Reason:** Same rule as D15: one ledger, in-app version mirrored from
  `app/js/version.js`, a git tag per release. One architecture change, one
  major entry.
- **Consequence:** Tag `1.0.0` marks the retarget; later engine/UI polish that
  does not break the architecture bumps the minor or bugs field as usual.

## D32 — Second engine pass: profile union for stills, full-res thorough frames (1.0.1)

- **Decision:** (a) For still images (import, demo, simulate, self-test) run
  every decode profile and **union** their envelopes (`mergeProfiles`), instead
  of stopping at the first profile that saw a QR. (b) In the live loop, draw
  frames scheduled with a `thorough` pass at up to 1920 px
  (`decodeEdgeFor`), keeping quick/balanced frames capped at 1280 px. (c) Do
  not rewrite the Scan banner when its tone/title/text are unchanged.
- **Reason:** (a) A balanced pass can see two of three QRs and the thorough pass
  the missing one; one frame of a still image is all there is, so partial
  results should be combined. (b) Downscaling to 1280 px throws away detail the
  passthrough camera provided exactly when the cheap pass has failed and the
  thorough pass is trying hardest. (c) Rebuilding the banner DOM 18×/s while
  the status is unchanged is wasted work and can flicker.
- **Consequence:** No wire-format change. New unit tests cover the union and
  the edge cap (unit total 63 → 66); E2E stays 18/18. Version `1.0.1`.

## D33 — Simulation-found UI fixes: idle Scan state and the control row (1.0.3)

- **Decision:** Entering the Scan screen when not scanning always resets the
  viewport to idle (chip `READY`, placeholder text, hidden progress bar, hidden
  banner, `Chunks 0 / 0`), and a silent stop clears the progress bar too. The
  scan control row's camera select shrinks (flex-basis 9rem, min 6rem) and the
  spacer can collapse so the controls fit one row down to ~1280 px wide.
- **Reason:** A 1280×800 / 1920×1080 simulation run exposed that returning to
  Scan after a successful decode showed the finished run's full violet progress
  bar in the idle state, and that "Demo page" wrapped to a second row at
  1280 px. Neither is caught by the functional E2E steps.
- **Consequence:** No engine or wire-format change; a new E2E regression step
  checks the clean idle state (E2E 18 → 19 steps) and screenshots are
  regenerated. A resolution pass over 1920×1080, 1600×1000,
  1366×768, 1280×800 and 1024×768 on all five screens reports no horizontal
  overflow and no clipped controls.
