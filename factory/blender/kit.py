"""Blender without its window: what every scene here needs. Start a script with

    import sys; sys.path.insert(0, "factory/blender")
    from kit import *

and run it with `node factory/scripts/blender.mjs run <script.py>`. How to work with it: the `blender` skill.
Lengths are metres, times are seconds. Rendering is Cycles on the processor, because a cloud machine has no graphics card.
"""
import math
import os

import bpy  # first: it brings the next two with it
import bmesh
from mathutils import Vector

FPS = 24


# ---------- time ----------
def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def part(t, a, b):
    """How far t is between a and b, from 0 to 1."""
    return clamp((t - a) / (b - a))


def ease(x):
    """Starts slowly and settles: for heavy things."""
    x = clamp(x)
    return x * x * x * (x * (6 * x - 15) + 10)


def mix(a, b, x):
    return a + (b - a) * x


# ---------- scene, light, camera ----------
def scene(width, height, samples=32, threads=3, motion_blur=True):
    """An empty scene. 8 to 16 samples to judge, 32 to 64 for the final frames; the denoiser does the rest."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    c, r = s.cycles, s.render
    c.device = "CPU"
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.02
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.max_bounces = 8
    c.caustics_reflective = c.caustics_refractive = False
    c.sample_clamp_indirect = 6
    c.seed = 7
    r.threads_mode = "FIXED"
    r.threads = threads
    r.resolution_x, r.resolution_y, r.resolution_percentage = width, height, 100
    r.fps = FPS
    r.use_persistent_data = True
    r.use_motion_blur = motion_blur
    r.motion_blur_shutter = 0.5
    r.image_settings.file_format = "PNG"
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    return s


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def aim(o, target):
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = (Vector(target) - Vector(o.location)).to_track_quat("-Z", "Y")
    return o


def lamp(at, target, size, power, colour=(1, 1, 1)):
    """A soft lamp. Realism is mostly one large lamp at the side, a weaker one behind, and dark elsewhere."""
    d = bpy.data.lights.new("lamp", "AREA")
    d.energy, d.color, d.size = power, colour, size
    o = link(bpy.data.objects.new("lamp", d))
    o.location = at
    return aim(o, target)


def surroundings(hdri, strength=0.4, turn=0.0):
    """A photographed place (.hdr or .exr) that lights the scene and shows in reflections."""
    w = bpy.data.worlds.new("place")
    bpy.context.scene.world = w
    w.use_nodes = True
    n, l = w.node_tree.nodes, w.node_tree.links
    env, move, where = n.new("ShaderNodeTexEnvironment"), n.new("ShaderNodeMapping"), n.new("ShaderNodeTexCoord")
    env.image = bpy.data.images.load(os.path.abspath(hdri))
    move.inputs["Rotation"].default_value = (0, 0, turn)
    l.new(where.outputs["Generated"], move.inputs["Vector"])
    l.new(move.outputs["Vector"], env.inputs["Vector"])
    l.new(env.outputs["Color"], n["Background"].inputs["Color"])
    n["Background"].inputs["Strength"].default_value = strength


def camera(at, target, lens=85, fstop=5.6, focus=None):
    """A long lens (70 to 100) and a shallow focus make small things look photographed; a wide one makes them look like a game."""
    d = bpy.data.cameras.new("camera")
    d.lens, d.clip_start = lens, 0.005
    d.dof.use_dof = True
    d.dof.aperture_fstop = fstop
    d.dof.focus_distance = (Vector(focus or target) - Vector(at)).length
    o = link(bpy.data.objects.new("camera", d))
    o.location = at
    bpy.context.scene.camera = o
    return aim(o, target)


# ---------- things ----------
def material(name, colour=(0.5, 0.5, 0.5), rough=0.5, metal=0.0, wear=0.15, grain=0.05, picture=None):
    """A surface that isn't perfect: `wear` makes the gloss uneven, `grain` gives it a fine relief. `picture` replaces the colour."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b, where = n["Principled BSDF"], n.new("ShaderNodeTexCoord")
    b.inputs["Base Color"].default_value = (*colour, 1)
    b.inputs["Metallic"].default_value = metal
    blotch, fine, gloss, bump = n.new("ShaderNodeTexNoise"), n.new("ShaderNodeTexNoise"), n.new("ShaderNodeMapRange"), n.new("ShaderNodeBump")
    blotch.inputs["Scale"].default_value, blotch.inputs["Detail"].default_value = 30, 6
    fine.inputs["Scale"].default_value = 1200
    gloss.inputs["To Min"].default_value, gloss.inputs["To Max"].default_value = clamp(rough - wear), clamp(rough + wear)
    bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = grain, 0.0002
    for x in (blotch, fine):
        l.new(where.outputs["Object"], x.inputs["Vector"])
    l.new(blotch.outputs[0], gloss.inputs["Value"])
    l.new(gloss.outputs[0], b.inputs["Roughness"])
    l.new(fine.outputs[0], bump.inputs["Height"])
    l.new(bump.outputs[0], b.inputs["Normal"])
    if picture:
        t = n.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(os.path.abspath(picture))
        l.new(where.outputs["UV"], t.inputs["Vector"])
        l.new(t.outputs["Color"], b.inputs["Base Color"])
    return m


def body(name, bm, m, bevel=0.0):
    me = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(name, me))
    me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(35))
    if bevel:  # no real edge is sharp; the thin light on it is what makes a thing look made
        x = o.modifiers.new("edge", "BEVEL")
        x.width, x.segments, x.limit_method, x.harden_normals = bevel, 3, "ANGLE", True
    return o


def box(name, size, at, m, bevel=0.001):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    o = body(name, bm, m, bevel)
    o.location = at
    return o


def turned(name, outline, at, m, bevel=0.0, around=96):
    """A round thing from its outline, a list of (radius, height) from the bottom to the top."""
    bm = bmesh.new()
    rings = [[bm.verts.new((r * math.cos(2 * math.pi * i / around), r * math.sin(2 * math.pi * i / around), z)) for i in range(around if r > 1e-7 else 1)] for r, z in outline]
    for a, b in zip(rings, rings[1:]):
        for i in range(around):
            j = (i + 1) % around
            corners = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            bm.faces.new(list(dict.fromkeys(corners)))
    o = body(name, bm, m, bevel)
    o.location = at
    return o


# ---------- for the browser ----------
def clip(seconds, pose, moving, first=0.0):
    """Keys a movement on every frame, so that it goes into the model as an animation. `pose(t)` puts everything where it is at
    second t; `moving` lists what it moves. The page then plays it, or moves it with the scroll (three.js: AnimationMixer.setTime)."""
    a, b, last = round(first * FPS), round((first + seconds) * FPS), {}
    for f in range(a, b + 1):
        pose(f / FPS)
        for o in moving:
            if o.rotation_mode == "QUATERNION":
                q = o.rotation_quaternion.normalized()
                if o in last and last[o].dot(q) < 0:
                    q = -q  # the short way round
                last[o] = q.copy()
                o.rotation_quaternion = q
            for p in ("location", "rotation_quaternion" if o.rotation_mode == "QUATERNION" else "rotation_euler", "scale"):
                o.keyframe_insert(p, frame=f - a)
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 0, b - a


def bake(o, size=1024, samples=64):
    """Computes light, shadow and surface of a thing that doesn't move into one picture on it, so that the browser only shows it
    (three.js: MeshBasicMaterial with that picture). What moves keeps its own material and is lit in the browser."""
    s = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    for x in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=x.name)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    picture = bpy.data.images.new(f"{o.name} light", size, size)
    for m in o.data.materials:
        n = m.node_tree.nodes
        t = n.new("ShaderNodeTexImage")
        t.image = picture
        n.active = t
    before, s.cycles.samples = s.cycles.samples, samples
    bpy.ops.object.bake(type="COMBINED", margin=8)
    s.cycles.samples = before
    picture.pack()
    m = bpy.data.materials.new(f"{o.name} baked")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    t = n.new("ShaderNodeTexImage")
    t.image = picture
    b = n["Principled BSDF"]
    b.inputs["Roughness"].default_value = 1
    l.new(t.outputs["Color"], b.inputs["Base Color"])
    o.data.materials.clear()
    o.data.materials.append(m)
    return picture


def still(path):
    """One picture: to compare with the browser, for reduced motion, for no JavaScript and as the first picture."""
    half = f"{path}.half.png"  # a stopped render never leaves a broken picture behind
    bpy.context.scene.render.filepath = os.path.abspath(half)
    bpy.ops.render.render(write_still=True)
    os.replace(half, path)


def model(path, only=None):
    """The scene, or only these things, as a .glb for the browser, with its animation. Check it: `blender.mjs size <file>`."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in only or []:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(path), export_apply=True, use_selection=bool(only), export_animations=True, export_image_format="WEBP")
    print(f"{path}: {os.path.getsize(path) // 1024} KB")
