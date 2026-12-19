# Blender assets

Everything visual that is not CSS comes from one scripted Blender pipeline:
[`build_assets.py`](build_assets.py). It is deterministic and headless — no
manual modelling, no add-ons, no network.

| File | What it is |
|---|---|
| `build_assets.py` | Builds both scenes from scratch, exports the GLB, saves `.blend` files, renders with Cycles (CPU) |
| `schlusselbild_emblem.blend` | Editable emblem scene (glass tile, 3D key, inlay ring, lights, camera) |
| `schlusselbild_mrl_concept.blend` | Editable key-art scene (floating virtual monitor, reveal card, QR page, chunks) |
| `exports/schlusselbild_emblem.glb` | The emblem as GLB — reusable in Unity, Babylon, three.js, etc. |
| `renders/emblem-1024.png` | Transparent Cycles render (source for the app icons) |
| `renders/emblem-cropped.png` | Alpha-cropped intermediate |
| `renders/mrl-concept.png` | README / docs hero image |

The app uses `app/assets/emblem-512.png`, `emblem-256.png`, `icon-512.png` and
`favicon.png`, which are cropped, squared and downscaled from
`renders/emblem-1024.png` with Pillow (see `docs/BUILD-AND-DEPLOY.md`).

## Regenerate

```bash
mkdir -p .scratch/blender/config .scratch/blender/scripts .scratch/tmp
export BLENDER_USER_CONFIG="$PWD/.scratch/blender/config"
export BLENDER_USER_SCRIPTS="$PWD/.scratch/blender/scripts"
export TMPDIR="$PWD/.scratch/tmp"

# emblem only (~7 s on 32 cores)
blender -b --python blender/build_assets.py -- emblem

# everything; the concept scene textures docs/screenshots/01-home.png,
# so run the E2E suite first if you want the latest UI in the key art
blender -b --python blender/build_assets.py -- emblem concept
```

Tested with **Blender 4.5.18 LTS**. The script creates its output folders if
they are missing and never writes outside the repository when the environment
variables above are set.

## Scene notes

- **Emblem:** rounded glass-violet tile (`EmblemTile`, bevel-induced radius),
  dark rim slab, torus bow + cylinder shaft + two bevelled teeth joined into
  `EmblemKey`, and a glowing `EmblemRing` inlay. Materials are Principled BSDF
  with coat + emission; renders with `film_transparent = True` so the PNG drops
  straight into the UI.
- **MRL concept:** dark navy desk, floating `VirtualMonitor` whose screen is an
  emissive image texture of the app's Home screenshot, a `RevealCard` glass slab
  with the decrypted plaintext (`OK — DECRYPTED`, the short fixture secret and a
  format footer), the Python fixture QR page propped below it, six violet
  "chunk" chips drifting between them, and a three-point area/spot light rig.
- Font objects face the camera with `X = 90° + card tilt`; the image planes
  keep a 16:10 aspect so the screenshots are not distorted.
