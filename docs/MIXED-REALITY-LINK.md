# Mixed Reality Link — what it supports and how Schlüsselbild uses it

This note records what Microsoft's **Mixed Reality Link** (MRL) exposes to a
Windows desktop app as of late 2026, and why the project was redesigned around
it. Product details move quickly; the version numbers below are the ones the
design relies on.

## What Mixed Reality Link is

- Microsoft's Windows 11 PC app that pairs with **Virtual Display / Windows
  App** on **Meta Quest 3 and 3S** and streams the Windows desktop into the
  headset as up to **three virtual monitors**, composited over the headset's
  colour passthrough.
- Not to be confused with **Quest Link** (PC VR rendering for games). MRL only
  streams 2D windows and selected devices; the app itself runs natively on the
  PC.
- **Connection:** Wi‑Fi, or **USB‑C** since PC build `26.10120.9280.1`
  (Nov 2026; Quest USB data cable, "USB connection for apps" enabled on the
  headset, Horizon OS v81+). PC requirement: Windows 11 22H2 or newer.
- **Input:** keyboard and mouse on the PC drive the streamed desktop; newer
  builds can pass the PC pointer out of the window into Horizon OS.

## Headset camera and microphone on Windows

Since PC app **`26.9105.9070.0`** (September 2026) Windows sees the headset as
ordinary input devices:

| Windows device name | What it is |
|---|---|
| `Mixed Reality Link Passthrough` | The headset's forward-facing cameras — shows your room. Only available while an MRL session is active. |
| `Mixed Reality Link Avatar Camera` | A Meta avatar rendered as a camera feed. Not useful for scanning. |
| `Mixed Reality Link Microphone` | The headset microphone. |

Later builds (e.g. `26.11050.1020.0`) fixed the cameras on AMD graphics PCs, so
use the newest PC app available.

## Support matrix for Schlüsselbild

| Capability needed by the project | Native Quest app (archived `legacy/quest-unity`) | Desktop app through MRL (this edition) |
|---|---|---|
| Read the forward RGB passthrough camera | `Meta.XR.PassthroughCameraAccess` (device-only, Horizon OS v74+) | ✅ `Mixed Reality Link Passthrough` webcam via `getUserMedia` — a normal 2D video stream |
| Decode many QR codes from one frame | ZXing.Net | ✅ zxing-wasm reader (WASM, offline) |
| Show plaintext while wearing the headset | World-space canvas pinned in front of the user | ✅ On a Mixed Reality Link virtual monitor, with headset passthrough around it |
| Pin the overlay to the physical page in 3D | ✅ World-space overlay (no tracking of the page itself) | ❌ MRL exposes no camera pose or intrinsics — only pixels |
| Input | Touch Plus controllers / hand tracking | ✅ Physical mouse & keyboard; any PC app (Blender, Unity, a browser) is usable through MRL |
| Install / deploy | Android APK over ADB | ✅ Nothing to install on the headset; open a local web app on the PC |
| Work without a headset | Editor only (camera unavailable) | ✅ Any webcam, image import, drag-drop, paste, demo page, self-test |
| Offline | ✅ | ✅ App, WASM decoder and QR encoder are local files; the server is `127.0.0.1` |

**Consequence:** the "AR overlay" is a spatial *window* in the room (the MRL
virtual monitor) that reveals the plaintext while the real page is visible
through passthrough — not a texture glued to the paper. That trade is what makes
the app run everywhere with zero headset tooling, and the archived Quest port
remains for the world-anchored variant.

## Setup checklist

1. **Windows 11** 22H2 or newer on the PC; install/update **Mixed Reality Link**
   from the Microsoft Store (`26.9105.9070.0`+; latest recommended).
2. **Quest 3 / 3S**: update Horizon OS, open **Virtual Display** (Windows App),
   pair with the PC, turn on colour passthrough and start the session (Wi‑Fi or
   USB‑C data cable; for USB enable *Settings → Link → USB connection for apps*).
3. **Allow camera access on Windows**: Settings → Privacy & security → Camera →
   let desktop apps access the camera; in the browser, allow camera permission
   for `http://localhost:4173`.
4. **Start Schlüsselbild** on the PC: double-click `start.cmd` (or
   `node server/server.mjs --open`). Edge opens the app in a standalone window,
   which Mixed Reality Link shows on the virtual monitor.
5. **Scan screen → Start scanning.** The app lists cameras, gives
   `Mixed Reality Link Passthrough` the highest score and selects it
   automatically (the username "★" marks it in the list). The *Camera source*
   card confirms "MRL Passthrough · Detected".
6. **Show the page** to the headset: hold the printed or phone-displayed page
   in view, fill the passthrough frame with one or two QRs, and pan slowly for
   multi-QR pages.

> **Do not open the app through the Quest Browser inside the headset.** The
> headset browser cannot see the passthrough camera through the web camera API;
> the app belongs on the PC side, where MRL supplies the webcam.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| No `Mixed Reality Link Passthrough` in the camera list | MRL PC app older than `26.9105.9070.0`; no active Virtual Display session; camera privacy setting blocks desktop apps; browser permission denied. Update MRL, start the session, press **Detect cameras**. |
| Camera list is empty or labels are blank | Press **Detect cameras** / **Start scanning** (needs a click so the browser can ask for permission). Opening the app over a non-localhost URL also hides cameras — always use `http://localhost:4173` from the start script. |
| `INVALID — AUTH FAILED` | A complete page was decoded and failed GCM authentication: wrong key, or the page was altered. Load the key it was created with. Scanning continues. |
| `Chunks 2 / 5` never completes | Some QR codes are outside the camera view, cropped or blurred. Step back a little, fill the view, and pan over the entire page. |
| Stream is choppy on the PC | Set *Settings → Scan sensitivity → Quick*, close other camera consumers, or use USB‑C instead of Wi‑Fi for the link. |
| Window is too small / text hard to read | Use *Settings → Text size → L*, maximise the Edge app window, or press F11 for full-screen on the virtual monitor. |

## Sources

- Microsoft Tech Community — *Stream your Windows PC over USB with Mixed Reality Link* (Nov 2026): <https://techcommunity.microsoft.com/blog/mixed-reality-link/stream-your-windows-pc-over-usb-with-mixed-reality-link/4570762>
- Microsoft Tech Community — *Mixed Reality Link November 2026 release notes*: <https://techcommunity.microsoft.com/blog/mixed-reality-link/mixed-reality-link-november-2026-release-notes/4569706>
- Microsoft Tech Community — *Mixed Reality Link 26.11050.1020.0 release notes*: <https://techcommunity.microsoft.com/blog/mixed-reality-link/mixed-reality-link-26-11050-1020-0-release-notes/4573921>
- Microsoft Support — *About Windows Mixed Reality Link*: <https://support.microsoft.com/en-us/windows/experience/compatibility/about-windows-mixed-reality-link>
- VR.org — *Quest's Virtual Display Now Runs Windows Over a USB Cable…* (28 Nov 2026): <https://vr.org/articles/quest-virtual-display-mixed-reality-link-usb-cable-computer-inputs-2026>
