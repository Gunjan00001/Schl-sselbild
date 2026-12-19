# Legacy archives

Everything here predates the Mixed Reality Link retarget (v1.0.0). It is kept
verbatim as reference, oracle and history — nothing in this folder is loaded by
the current app, and the local server refuses to serve `legacy/`.

| Folder | What it is | Why it is kept |
|---|---|---|
| [`python/`](python/) | The original **Kitsune** implementation: AES-256-GCM, segmented QR envelopes, page composition and webcam decode with `qrcode` / `pyzbar` / `zxing-cpp`. | The reference implementation and byte-compatibility oracle. Its `compose_page.py` produced `tests/fixtures/page_short.png` and `page_multi.png`, which the current unit and E2E tests decode. |
| [`quest-unity/`](quest-unity/) | The **native Meta Quest 3 Unity 6 port** (v0.7.0): world-space uGUI UI, `Meta.XR.PassthroughCameraAccess` scanning, Meta XR SDK / MRUK packages, Android build tooling, EditMode tests (111), its own docs (`docs/DECISIONS.md` D1–D21, `ARCHITECTURE.md`, `UI-DESIGN.md`, `BUILD-AND-DEPLOY.md`, `TESTING.md`, knowledge graph) and the original root README. | Preserves the world-anchored AR overlay variant and the pure-managed C# crypto/QR layers. Still openable as a Unity project from `legacy/quest-unity/`. |

The wire format is unchanged between the archives and the current app (see the
root README's compatibility table), so pages interchange freely between the
Python tool, the archived Quest APK and the Mixed Reality Link edition.
