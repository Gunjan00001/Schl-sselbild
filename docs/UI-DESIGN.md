# UI design — Soft Glass 2.0 “Aurora”

The interface is a responsive desktop web app designed for a 16:10 / 16:9
Mixed Reality Link virtual monitor (shown in passthrough inside Quest 3), read
from about a metre away. It uses the **Soft Glass** direction chosen for the
Quest port (D21) — deep navy, frosted glass, one violet accent — rebuilt for
DOM and refined with an aurora backdrop, stronger typography and clearer
hierarchy.

Reference screenshots live in [`docs/screenshots/`](screenshots/) (regenerated
by the E2E suite on every run).

## Design tokens (`app/styles.css` `:root`)

| Token | Value | Use |
|-------|-------|-----|
| `--bg` / `--bg-2` | `#070a14` / `#0b1020` | Deep navy base |
| `--text` / `--muted` / `--faint` | `#f2f4fa` / `#a7b0c8` / `#7d87a2` | Primary, secondary, tertiary text |
| `--accent` / `--accent-2` | `#7a65ff` / `#9c8cff` | Actions, focus, glow, links |
| `--ok` / `--warn` / `--bad` | `#3dd68c` / `#f5b54a` / `#f26d6d` | Status (✓ OK / … SCANNING / × INVALID) |
| Colour-blind-safe overrides | `#58a6ff` / `#c9d2de` / `#ff9a3d` | Same roles with `data-colorblind="true"` |
| `--line` / `--line-strong` | `rgba(255,255,255,.09)` / `.17` | Card borders and separators |
| `--glass` | top-lit white gradient `.075 → .028` | Frosted card surface |
| Radii | 1.85rem cards · 1.35rem inner panels · 1.05rem buttons · 999px pills | Soft, rounded geometry |
| Shadows | `--shadow-card` deep drop + inset top highlight | Glass depth without blurring content |
| Font | Segoe UI Variable Display / Segoe UI / system stack | Native look on Windows 11 |
| Mono | Cascadia Code / Consolas | Key fingerprints, stats, hex |
| Text scale | S 0.9× · M 1.0× · L 1.2× on `html` `font-size` | Everything is in `rem`, so all text scales evenly |

**Backdrop:** three blurred aurora blobs (violet top-left, blue top-right,
magenta bottom) drifting slowly, a masked 3.4rem grid and a faint SVG noise
layer. Motion stops under *Reduce motion* or `prefers-reduced-motion`.

## Components

- **Top bar** (sticky, blurred): emblem + wordmark + edition; pill nav
  (Home / Create / Scan) with an accent-gradient active state; status pills
  for **camera** (dot colour + label: *Camera not checked* → *MRL Passthrough
  ready*) and **key** (fingerprint); Help and Settings icon buttons.
- **Cards** (`.card`): glass surface, 1px border, top sheen overlay, soft
  inner highlight; `card--` variants are composed per screen.
- **Buttons**: `.btn--primary` (violet gradient, glowing drop shadow, top
  highlight), `.btn--soft` (raised glass), `.btn--ghost` (outline), `.btn--danger`
  (red-tinted outline), `.btn--lg`, `.btn--icon-ghost`. All have hover lift,
  active press and disabled states; busy buttons swap to a spinner label.
- **Chips**: uppercase status chips (`chip--scan` amber, `chip--ok` green,
  `chip--bad` red, `chip--idle`) and the translucent camera label overlay.
- **Banners**: icon + bold word + sentence in the matching status colour
  (`.banner--ok/warn/bad/info`), used on Create and Scan as `role="status"`.
- **Pills / meta chips**: key fingerprint, QR count, ciphertext bytes,
  "ciphertext only", recovery source and time.
- **Form fields**: uppercase micro-labels, inset dark inputs with an accent
  focus ring, monospaced variant for keys.
- **Segmented control**: S/M/L text size and Quick/Balanced/Thorough
  sensitivity, `aria-pressed` reflects the active option.
- **Switch**: pill track with spring thumb; focus ring on the track.
- **Modals** (`<template>`-driven): blurred dim backdrop, glass panel, head
  with eyebrow + title + close button; click-outside and `Esc` close; focus
  returns to the opener.
- **Toasts**: bottom-centre pills, auto-dismiss after 3.2 s, max three.

## Screens

| Screen | Purpose | Highlights |
|--------|---------|------------|
| **Home** | Orient and route | Eyebrow "Meta Quest 3 · Mixed Reality Link", large headline with gradient phrase, lead paragraph, *Create a page* / *Scan a page* CTAs, fact row; emblem card with floating step chips (Blender render); three "how it works" cards (Encrypt, Compose, Reveal); **Mixed Reality Link** card with live camera-source tile, key tile, *Check camera* / *Setup guide* and a "Before you scan" checklist. |
| **Create** | Secret → page PNG | Left: secret textarea with live counter (`N characters · N bytes · about K QR codes`), key fingerprint hint, editable page title, *Encrypt & preview*, *Self-test*, status banner. Right: page preview (white page canvas on a glowing stage, or dashed empty state), meta chips, *Export PNG*, *Simulate scan*, nonce fine print. `Ctrl+Enter` composes. |
| **Scan** | Camera → plaintext | 16:10 viewport with live `<video>`, corner brackets, animated scan line, top chips for status and camera source, bottom stats (chunks, fps, ms), chunk progress bar, idle placeholder, drag-over highlight. Controls: Start/Stop, camera select (*Auto (best camera)* or a specific ★ device), refresh, *Import image* — one row down to a 1280-px-wide window. Banner for SCANNING / COLLECTING CHUNKS / INVALID / OK. Side cards: Camera source (badge, device label, guidance, *Detect cameras*, *Demo page — no camera needed*) and Scan tips. |
| **Decoded** | The reveal | Centred card with green halo, `✓ OK — DECRYPTED` chip, source + time, large plaintext panel (pre-wrap, scrollable, focusable), chips (QR chunks authenticated, characters, key fingerprint), *Copy text* (focused), *Scan another* (restarts the camera), *Home*. |
| **Settings** | Comfort & trust | Appearance (text size, colour-blind-safe status, reduce motion), Camera & scanning (preferred camera, sensitivity), Encryption key (SHA-256 fingerprint, *Copy key (hex)*, *Replace key…*, *New random key* with confirm), About (version, target, wire format, engine, storage). |
| **Dialogs** | Help, Load a key | Help: idea, where MRL fits, what a desktop app cannot do through MRL, quick start, controls, privacy, troubleshooting. Key: hex/base64 textarea, inline error, current fingerprint, *Use this key*, *Generate a new random key*. |

Text-scale and colour-blind preview variants: `13-settings-large.png`.

## Status vocabulary (icon + word + colour)

| State | Icon | Word | Colour token |
|-------|------|------|--------------|
| Scanning, nothing found yet | `…` (scan icon) | `SCANNING…` | `--warn` |
| Partial page collected | `…` | `COLLECTING… 2/3` | `--warn` |
| Authenticated | `✓` | `OK — DECRYPTED` | `--ok` |
| Authentication failed / tampered | `×` | `INVALID — AUTH FAILED` | `--bad` |
| Foreign QR | `×` | `INVALID — NOT A SCHLÜSSELBILD PAGE` | `--bad` |
| Camera missing / error | `×` | `CAMERA ERROR` + sentence | `--bad` |

Every state is also announced through banner text, chip text and ARIA live
regions — colour is never the only signal.

## Accessibility checklist

- Text size S/M/L (0.9× / 1.0× / 1.2×) scales the whole layout via rem units;
  verified in E2E that `font-size` changes and persists across reloads.
- Colour-blind-safe palette swaps only the status hues (blue / grey / orange),
  leaving contrast ratios intact (AA).
- *Reduce motion* (setting) and `prefers-reduced-motion` (OS) disable aurora
  drift, emblem bob, scan line, fades and transitions.
- Focus-visible ring on every interactive element; switch and segmented
  controls use real inputs/buttons with `aria-pressed`; skip link to `#stage`.
- Minimum target height 2.5rem (≈ 40 px) for icon buttons, 2.9rem for buttons,
  3.35rem for primary CTAs — comfortable for a mouse on a virtual monitor.
- Scrollable plaintext is focusable (`tabindex="0"`) with an accessible label.
- Dialogs are `role="dialog" aria-modal="true"`, labelled by their title,
  close on `Esc`/backdrop and restore focus.

## Motion

| Animation | Duration / curve | Where |
|-----------|------------------|-------|
| Screen enter (fade + 0.7rem rise + 0.988→1 scale) | 360 ms `cubic-bezier(.22,.8,.28,1)` | `showScreen` restarts it per navigation |
| Modal enter | 280 ms, backdrop fade 200 ms | Dialogs |
| Scan line sweep | 2.4 s (scanning) / 1.5 s (collecting) alternate | Viewport |
| Aurora drift, emblem bob, glow pulse | 26–38 s alternate | Backdrop / Home |
| Toast in/out | 280 ms / 220 ms | Bottom centre |

All of the above collapse to ≤ 1 ms under *Reduce motion*.
