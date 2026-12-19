"""Schlüsselbild — Blender asset builder (headless).

Run from the repository root:
    blender -b --python blender/build_assets.py -- [emblem] [concept]

Outputs (all inside the repo):
    blender/exports/schlusselbild_emblem.glb     3D brand emblem (tile + key)
    blender/schlusselbild_emblem.blend           editable source for the emblem
    blender/renders/emblem-1024.png              transparent Cycles render
    app/assets/emblem-512.png, emblem-256.png, icon-512.png, favicon.png
    blender/schlusselbild_mrl_concept.blend      Mixed Reality Link reveal concept
    blender/renders/mrl-concept.png              concept key art (rendered with `concept`)
"""

import math
import os
import sys

import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
BLENDER_DIR = os.path.join(ROOT, "blender")
EXPORTS = os.path.join(BLENDER_DIR, "exports")
RENDERS = os.path.join(BLENDER_DIR, "renders")
ASSETS = os.path.join(ROOT, "app", "assets")
SHOTS = os.path.join(ROOT, "docs", "screenshots")
FIXTURES = os.path.join(ROOT, "tests", "fixtures")

for folder in (EXPORTS, RENDERS, ASSETS):
    os.makedirs(folder, exist_ok=True)


def log(message):
    print(f"[build_assets] {message}", flush=True)


# ── small helpers ───────────────────────────────────────────────────────────
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.008, 0.011, 0.03, 1.0)
    bg.inputs["Strength"].default_value = 0.6
    scene.world = world
    return scene


def aim(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def add_area_light(name, location, target, energy, size, color=(1, 1, 1)):
    data = bpy.data.lights.new(name, type="AREA")
    data.energy = energy
    data.size = size
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)
    return obj


def add_spot_light(name, location, target, energy, size, angle_deg, color=(1, 1, 1)):
    data = bpy.data.lights.new(name, type="SPOT")
    data.energy = energy
    data.shadow_soft_size = size
    data.spot_size = math.radians(angle_deg)
    data.spot_blend = 0.6
    data.color = color
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)
    return obj


def principled(name, base, roughness=0.3, metallic=0.0, emission=None, emission_strength=0.0,
               coat=0.0, coat_roughness=0.05, alpha=1.0, transmission=0.0, ior=1.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*base, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Alpha"].default_value = alpha
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def emission_material(name, color, strength=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    for node in list(nodes):
        nodes.remove(node)
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*color, 1.0)
    emit.inputs["Strength"].default_value = strength
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def image_emission_material(name, image_path, strength=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    for node in list(nodes):
        nodes.remove(node)
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(image_path)
    tex.interpolation = "Cubic"
    emit.inputs["Strength"].default_value = strength
    links.new(tex.outputs["Color"], emit.inputs["Color"])
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat, tex


def add_rounded_slab(name, width, height, depth, radius, location, material, rotation=(0, 0, 0), bevel_segments=10):
    """A rounded-rectangle slab: cube scaled to width x depth x height, heavily bevelled."""
    bpy.ops.mesh.primitive_cube_add(size=2.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (width / 2.0, depth / 2.0, height / 2.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = obj.modifiers.new("Bevel", "BEVEL")
    bevel.width = radius
    bevel.segments = bevel_segments
    bevel.limit_method = "ANGLE"
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    obj.data.materials.append(material)
    return obj


def add_plane(name, width, height, location, rotation, material):
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (width, height, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(material)
    return obj


# ── emblem: glass tile + 3D key ────────────────────────────────────────────
def build_emblem():
    reset_scene()
    scene = bpy.context.scene

    glass = principled(
        "GlassViolet",
        base=(0.13, 0.075, 0.62),
        roughness=0.16,
        coat=1.0,
        coat_roughness=0.04,
        emission=(0.10, 0.055, 0.62),
        emission_strength=0.16,
    )
    tile = add_rounded_slab("EmblemTile", 2.0, 2.0, 0.42, 0.46, (0, 0, 0), glass)
    tile.rotation_euler = (math.radians(0), 0, math.radians(0))

    # Rim: a slightly larger dark-violet slab behind for depth
    rim_mat = principled("GlassRim", base=(0.05, 0.035, 0.22), roughness=0.25, coat=0.8)
    add_rounded_slab("EmblemRim", 2.08, 2.08, 0.26, 0.5, (0, 0.16, 0), rim_mat)

    key_mat = principled(
        "KeyPearl",
        base=(0.94, 0.93, 1.0),
        roughness=0.22,
        metallic=0.15,
        coat=1.0,
        emission=(0.62, 0.56, 1.0),
        emission_strength=0.85,
    )

    # Key: bow (torus) + shaft (cylinder) + two teeth, lying diagonally in XZ.
    y = -0.26
    c = Vector((-0.34, y, -0.34))
    d = Vector((math.cos(math.radians(45)), 0, math.sin(math.radians(45))))       # along the shaft
    p = Vector((math.sin(math.radians(45)), 0, -math.cos(math.radians(45))))      # tooth direction

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.31, minor_radius=0.085, major_segments=64, minor_segments=20,
        location=c, rotation=(math.radians(90), 0, 0),
    )
    bow = bpy.context.active_object
    bow.name = "KeyBow"
    bpy.ops.object.shade_smooth()
    bow.data.materials.append(key_mat)

    shaft_center = c + d * 0.86
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48, radius=0.078, depth=1.16, location=shaft_center,
        rotation=(0, math.radians(45), 0),
    )
    shaft = bpy.context.active_object
    shaft.name = "KeyShaft"
    bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    shaft.data.materials.append(key_mat)

    teeth = []
    for index, t in enumerate((0.98, 1.2)):
        pos = c + d * t + p * 0.19
        bpy.ops.mesh.primitive_cube_add(size=2.0, location=pos, rotation=(0, math.radians(45), 0))
        tooth = bpy.context.active_object
        tooth.name = f"KeyTooth{index + 1}"
        tooth.scale = (0.115, 0.075, 0.075)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bev = tooth.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.025
        bev.segments = 4
        bpy.ops.object.modifier_apply(modifier=bev.name)
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
        tooth.data.materials.append(key_mat)
        teeth.append(tooth)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in [bow, shaft, *teeth]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = bow
    bpy.ops.object.join()
    key = bpy.context.active_object
    key.name = "EmblemKey"

    # A thin glowing ring behind the key for that "soft glass" sheen
    ring_mat = principled("RingInlay", base=(0.7, 0.62, 1.0), roughness=0.2, emission=(0.55, 0.45, 1.0), emission_strength=2.2)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.74, minor_radius=0.016, major_segments=96, minor_segments=12,
                                     location=(0, -0.215, 0), rotation=(math.radians(90), 0, 0))
    ring = bpy.context.active_object
    ring.name = "EmblemRing"
    bpy.ops.object.shade_smooth()
    ring.data.materials.append(ring_mat)

    # Lighting
    add_area_light("KeyLight", (-2.4, -3.6, 3.0), (0, 0, 0), 260, 4.5, (1.0, 0.98, 1.0))
    add_area_light("RimViolet", (2.8, -1.2, 1.6), (0, 0, 0), 320, 3.0, (0.55, 0.42, 1.0))
    add_area_light("UnderBlue", (0.8, -2.2, -3.0), (0, 0, 0), 180, 3.5, (0.35, 0.5, 1.0))

    cam_data = bpy.data.cameras.new("EmblemCam")
    cam_data.lens = 62
    cam = bpy.data.objects.new("EmblemCam", cam_data)
    bpy.context.collection.objects.link(cam)
    cam.location = (0.22, -4.85, 0.2)
    aim(cam, (0.02, 0.0, 0.0))
    scene.camera = cam

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    scene.render.film_transparent = True
    scene.cycles.samples = 64
    scene.render.filepath = os.path.join(RENDERS, "emblem-1024.png")

    # Save the .blend and GLB before rendering (selection: tile, rim, key, ring)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDER_DIR, "schlusselbild_emblem.blend"))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [tile, key, ring, bpy.data.objects["EmblemRim"]]:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(EXPORTS, "schlusselbild_emblem.glb"),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )
    log("exported blender/exports/schlusselbild_emblem.glb")

    log("rendering emblem (Cycles CPU)…")
    bpy.ops.render.render(write_still=True)
    log(f"rendered {scene.render.filepath}")


def build_concept():
    """Mixed Reality Link reveal concept: a floating virtual monitor running the
    app, a physical QR page on the desk, and the decrypted plaintext as a glass
    card floating between them."""
    reset_scene()
    scene = bpy.context.scene
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.cycles.samples = 96
    world = scene.world
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.006, 0.008, 0.024, 1.0)
    bg.inputs["Strength"].default_value = 0.35

    # Glossy dark navy desk
    floor_mat = principled("Floor", base=(0.016, 0.02, 0.048), roughness=0.24, coat=0.6)
    add_plane("Floor", 60, 60, (0, 0, 0), (0, 0, 0), floor_mat)
    back_wall = principled("BackWall", base=(0.012, 0.016, 0.04), roughness=0.6)
    add_plane("BackWall", 40, 20, (0, 8.5, 6.0), (math.radians(90), 0, 0), back_wall)
    glow_mat = emission_material("BackGlow", (0.14, 0.09, 0.5), 0.38)
    add_plane("BackGlow", 13, 9, (-2.2, 8.4, 4.0), (math.radians(90), 0, 0), glow_mat)
    glow_mat2 = emission_material("BackGlowBlue", (0.04, 0.10, 0.38), 0.34)
    add_plane("BackGlowBlue", 10, 7, (3.4, 8.4, 3.0), (math.radians(90), 0, 0), glow_mat2)

    # ── Floating virtual monitor (Mixed Reality Link) ────────────────────────
    frame_mat = principled("MonitorFrame", base=(0.025, 0.03, 0.06), roughness=0.2, coat=1.0)
    add_rounded_slab("VirtualMonitor", 4.72, 3.06, 0.12, 0.2, (0.0, 3.2, 3.02),
                     frame_mat, rotation=(0, 0, 0), bevel_segments=8)
    screen_mat, _ = image_emission_material("HomeScreen", os.path.join(SHOTS, "01-home.png"), 2.1)
    add_plane("HomeScreen", 4.46, 2.79, (0.0, 3.13, 3.02), (math.radians(90), 0, 0), screen_mat)
    strip_mat = emission_material("MonitorGlow", (0.48, 0.38, 1.0), 4.5)
    add_plane("MonitorGlowBar", 4.2, 0.028, (0.0, 3.15, 1.52), (0, 0, 0), strip_mat)
    # tiny glowing "stand-less" hover shadow under the monitor
    add_area_light("MonitorBounce", (0.0, 2.2, 2.2), (0.0, 1.0, 0.0), 260, 3.2, (0.55, 0.48, 1.0))

    # ── Physical QR page, propped up on the desk ─────────────────────────────
    page_mat, _ = image_emission_material("PageTexture", os.path.join(FIXTURES, "page_short.png"), 1.0)
    nodes = page_mat.node_tree.nodes
    links = page_mat.node_tree.links
    out = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
    emit = next(n for n in nodes if n.type == "EMISSION")
    tex = next(n for n in nodes if n.type == "TEX_IMAGE")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.65
    mix = nodes.new("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = 0.62
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(tex.outputs["Color"], emit.inputs["Color"])
    emit.inputs["Strength"].default_value = 1.25
    links.new(emit.outputs["Emission"], mix.inputs[1])
    links.new(bsdf.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])

    page_w = 1.24
    page_h = page_w * (621.0 / 586.0)
    tilt = math.radians(78)
    page_center = Vector((-0.05, -1.55, 0.98))
    page = add_plane("QRPage", page_w, page_h, page_center, (tilt, 0, math.radians(-5)), page_mat)
    back_mat = principled("PaperBack", base=(0.62, 0.62, 0.7), roughness=0.8)
    add_plane("QRPageBack", page_w + 0.025, page_h + 0.025, page_center + Vector((0.0, 0.03, -0.012)),
              (tilt, 0, math.radians(-5)), back_mat)

    # ── Decrypted plaintext glass card floating between page and monitor ─────
    card_y, card_z = -0.45, 2.28
    card_tilt = math.radians(-5)
    rim_mat = emission_material("CardRim", (0.42, 0.33, 1.0), 1.8)
    add_rounded_slab("RevealCardRim", 3.34, 1.06, 0.035, 0.2, (0.0, card_y + 0.05, card_z),
                     rim_mat, rotation=(card_tilt, 0, 0), bevel_segments=8)
    card_mat = principled("RevealCard", base=(0.03, 0.028, 0.085), roughness=0.14, coat=1.0,
                          emission=(0.045, 0.035, 0.16), emission_strength=0.55, alpha=0.93)
    add_rounded_slab("RevealCard", 3.26, 0.98, 0.05, 0.175, (0.0, card_y, card_z),
                     card_mat, rotation=(card_tilt, 0, 0), bevel_segments=8)
    accent_mat = emission_material("RevealAccent", (0.52, 0.43, 1.0), 5.0)
    add_plane("RevealBar", 0.05, 0.6, (-1.4, card_y - 0.04, card_z), (math.radians(90) + card_tilt, 0, 0), accent_mat)

    def add_text(name, body, size, location, material, align="LEFT"):
        curve = bpy.data.curves.new(name, type="FONT")
        curve.body = body
        curve.size = size
        curve.extrude = 0.004
        curve.align_x = align
        curve.align_y = "CENTER"
        obj = bpy.data.objects.new(name, curve)
        bpy.context.collection.objects.link(obj)
        obj.location = location
        # FONT curves lie in XY facing +Z; X=+90 deg turns them to face the camera (-Y),
        # and adding the card's own tilt keeps the ink parallel to the glass.
        obj.rotation_euler = (math.radians(90) + card_tilt, 0, 0)
        obj.data.materials.append(material)
        return obj

    add_text("RevealTag", "OK  —  DECRYPTED", 0.1, (-1.21, card_y - 0.045, card_z + 0.26),
             emission_material("RevealOk", (0.20, 0.88, 0.58), 3.0))
    add_text("RevealText", "meet at dawn - 0400 pier 7", 0.2, (-1.21, card_y - 0.045, card_z - 0.03),
             emission_material("RevealInk", (0.96, 0.95, 1.0), 3.4))
    add_text("RevealFoot", "AES-256-GCM  ·  1 QR chunk authenticated", 0.075, (-1.21, card_y - 0.045, card_z - 0.29),
             emission_material("RevealMuted", (0.62, 0.64, 0.85), 1.8))

    # ── Floating glass chips: QR chunks in transit from page to card ─────────
    chip_mat = principled("ChunkChip", base=(0.42, 0.33, 1.0), roughness=0.1, coat=1.0,
                          emission=(0.42, 0.33, 1.0), emission_strength=2.4)
    for i, (x, y, z, s, rz) in enumerate([
        (-2.42, -1.05, 2.28, 0.19, 14), (-2.12, -1.45, 1.58, 0.13, -10), (2.46, -1.05, 2.2, 0.16, 20),
        (2.72, -1.55, 2.72, 0.12, -16), (-2.55, -1.65, 1.05, 0.12, 8), (2.3, -2.0, 0.95, 0.15, 26),
    ]):
        add_rounded_slab(f"ChunkChip{i + 1}", s, s, 0.03, 0.045, (x, y, z), chip_mat,
                         rotation=(math.radians(14 * (1 if i % 2 else -1)), math.radians(18 * (1 if i % 3 else -1)), math.radians(rz)), bevel_segments=6)

    # ── Lighting ─────────────────────────────────────────────────────────────
    add_area_light("KeyLight", (-4.2, -5.6, 5.4), (0.0, -1.0, 1.2), 380, 5.0, (1.0, 0.97, 1.0))
    add_area_light("RimRight", (4.6, 0.4, 4.2), (0.0, 1.0, 2.0), 420, 4.0, (0.42, 0.5, 1.0))
    add_spot_light("PageSpot", (-1.6, -5.4, 6.0), (-0.05, -2.1, 0.8), 700, 1.0, 30, (1.0, 0.96, 1.0))
    add_area_light("UnderGlow", (0.0, -1.6, 0.12), (0.0, -1.6, 2.0), 90, 2.0, (0.4, 0.34, 1.0))

    cam_data = bpy.data.cameras.new("ConceptCam")
    cam_data.lens = 42
    cam = bpy.data.objects.new("ConceptCam", cam_data)
    bpy.context.collection.objects.link(cam)
    cam.location = (0.75, -9.3, 2.5)
    aim(cam, (0.0, 0.3, 2.05))
    scene.camera = cam

    scene.render.film_transparent = False
    scene.render.filepath = os.path.join(RENDERS, "mrl-concept.png")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLENDER_DIR, "schlusselbild_mrl_concept.blend"))
    log("rendering MRL concept key art (Cycles CPU, 96 samples)…")
    bpy.ops.render.render(write_still=True)
    log(f"rendered {scene.render.filepath}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    tasks = argv or ["emblem"]
    if "emblem" in tasks:
        build_emblem()
    if "concept" in tasks:
        build_concept()
    log("done")


if __name__ == "__main__":
    main()
