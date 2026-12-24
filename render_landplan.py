# Renders a Land plan scene (the GLB exported from the 3D Earth page) with Blender's Cycles path tracer.
#
#   blender.exe -b -P render_landplan.py -- scene.glb out.png [--cam x y z tx ty tz] [--res 2560 1440]
#                                           [--samples 256] [--hour 15] [--lens 35] [--exposure 0.1] [--cpu]
#
# --cam is the camera position and the point it looks at, in the page's own 3D coordinates: x east, y up
# (metres above the middle of the site's elevation range), z south. Without it the camera takes a three-quarter
# view of the whole site. --hour is the time of day for the sun (6 to 18).
# The page's simple materials are replaced by name (lp_water, lp_glass, lp_leaf, ...) with physically based ones.
import bpy, sys, math, time, random, argparse
from mathutils import Vector

ap = argparse.ArgumentParser()
ap.add_argument("glb"); ap.add_argument("out")
ap.add_argument("--cam", type=float, nargs=6); ap.add_argument("--res", type=int, nargs=2, default=[2560, 1440])
ap.add_argument("--samples", type=int, default=256); ap.add_argument("--hour", type=float, default=15.0)
ap.add_argument("--exposure", type=float, default=0.1); ap.add_argument("--lens", type=float, default=35.0); ap.add_argument("--cpu", action="store_true")
ap.add_argument("--south", action="store_true", help="site is in the southern hemisphere (sun passes to the north)")
a = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
t0 = time.time()

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=a.glb)
scene = bpy.context.scene
meshes = [o for o in scene.objects if o.type == "MESH"]
print("LP imported: %d objects, %d meshes, materials: %s" % (len(scene.objects), len(meshes), sorted({m.name for m in bpy.data.materials})))

# ---------------------------------------------------------------- where things are
lo = Vector((1e18, 1e18, 1e18)); hi = Vector((-1e18, -1e18, -1e18)); terrain = None
for o in meshes:
    if any(s.material and s.material.name.startswith("lp_terrain") for s in o.material_slots): terrain = o
if terrain is None: terrain = max(meshes, key=lambda o: len(o.data.vertices))
for c in terrain.bound_box:
    w = terrain.matrix_world @ Vector(c)
    lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z))); hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
size = max(hi.x - lo.x, hi.y - lo.y); mid = (lo + hi) / 2
print("LP terrain: %.0f x %.0f m, z %.1f to %.1f" % (hi.x - lo.x, hi.y - lo.y, lo.z, hi.z))

# ---------------------------------------------------------------- renderer and device
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
device = "CPU"
if not a.cpu:
    for kind in ("OPTIX", "CUDA", "ONEAPI", "HIP", "METAL"):
        try:
            prefs.compute_device_type = kind; prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == kind]
            if gpus:
                for d in prefs.devices: d.use = d.type == kind
                device = "GPU"; print("LP device: %s %s" % (kind, [d.name for d in gpus])); break
        except Exception as e:
            pass
if device == "CPU": print("LP device: CPU (no supported graphics card found)")
scene.cycles.device = device
scene.cycles.samples = a.samples; scene.cycles.use_adaptive_sampling = True; scene.cycles.adaptive_threshold = 0.015
scene.cycles.use_denoising = True
try: scene.cycles.denoiser = "OPENIMAGEDENOISE"
except Exception: pass
scene.cycles.max_bounces = 8; scene.cycles.glossy_bounces = 4; scene.cycles.transmission_bounces = 6
scene.render.resolution_x, scene.render.resolution_y = a.res; scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"; scene.render.filepath = a.out
try:
    scene.view_settings.view_transform = "AgX"; scene.view_settings.look = "AgX - Medium High Contrast"
except Exception: pass

# ---------------------------------------------------------------- sky and sun
el = max(4.0, 62.0 * math.sin(math.pi * (a.hour - 6.0) / 12.0)); az = 90.0 + (-1 if a.south else 1) * (a.hour - 6.0) * 15.0   # degrees from north, clockwise
world = bpy.data.worlds.new("sky"); scene.world = world; world.use_nodes = True
nt = world.node_tree; nt.nodes.clear()
sky = nt.nodes.new("ShaderNodeTexSky"); bg = nt.nodes.new("ShaderNodeBackground"); out = nt.nodes.new("ShaderNodeOutputWorld")
sky.sky_type = "NISHITA"; sky.sun_disc = False; sky.sun_elevation = math.radians(el); sky.sun_rotation = math.radians(az)
sky.air_density = 1.0; sky.dust_density = 1.2; sky.ozone_density = 1.0; sky.altitude = 100
bg.inputs["Strength"].default_value = 0.22
nt.links.new(sky.outputs["Color"], bg.inputs["Color"]); nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
sun_dir = Vector((math.sin(math.radians(az)) * math.cos(math.radians(el)), math.cos(math.radians(az)) * math.cos(math.radians(el)), math.sin(math.radians(el))))
sd = bpy.data.lights.new("sun", "SUN"); sd.energy = 4.2; sd.angle = math.radians(0.9)
warm = max(0.0, min(1.0, (25.0 - el) / 21.0)); sd.color = (1.0, 0.96 - 0.22 * warm, 0.9 - 0.45 * warm)
so = bpy.data.objects.new("sun", sd); scene.collection.objects.link(so)
so.rotation_euler = (-sun_dir).to_track_quat("-Z", "Y").to_euler()
scene.view_settings.exposure = a.exposure

# ---------------------------------------------------------------- materials
def principled(m):
    if not m.use_nodes: m.use_nodes = True
    for n in m.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED": return n
    return None

def tint_by_instance(m, colors, seed):
    """Multiply the base colour by one of a few colours, picked at random for each house, tree or car."""
    p = principled(m); nt = m.node_tree
    if p is None: return
    info = nt.nodes.new("ShaderNodeObjectInfo"); ramp = nt.nodes.new("ShaderNodeValToRGB"); mix = nt.nodes.new("ShaderNodeMix")
    ramp.color_ramp.interpolation = "CONSTANT"; els = ramp.color_ramp.elements
    random.seed(seed)
    for i, c in enumerate(colors):
        e = els[i] if i < len(els) else els.new(i / len(colors))
        e.position = i / len(colors); e.color = (c[0], c[1], c[2], 1.0)
    mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"; mix.inputs[0].default_value = 1.0
    nt.links.new(info.outputs["Random"], ramp.inputs["Fac"])
    src = p.inputs["Base Color"].links[0].from_socket if p.inputs["Base Color"].links else None
    if src is not None: nt.links.new(src, mix.inputs[6])
    else: mix.inputs[6].default_value = (1, 1, 1, 1)
    nt.links.new(ramp.outputs["Color"], mix.inputs[7]); nt.links.new(mix.outputs[2], p.inputs["Base Color"])

def srgb(h): return tuple(((((h >> s) & 255) / 255.0) ** 2.2) for s in (16, 8, 0))

for m in bpy.data.materials:
    p = principled(m); n = m.name; nt = m.node_tree if m.use_nodes else None
    if p is None: continue
    if n.startswith("lp_water"):
        for l in list(p.inputs["Base Color"].links): nt.links.remove(l)
        for l in list(p.inputs["Normal"].links): nt.links.remove(l)
        p.inputs["Base Color"].default_value = (0.012, 0.045, 0.05, 1); p.inputs["Roughness"].default_value = 0.03; p.inputs["Metallic"].default_value = 0.0
        p.inputs["IOR"].default_value = 1.333; p.inputs["Alpha"].default_value = 1.0
        for l in list(p.inputs["Alpha"].links): nt.links.remove(l)
        tc = nt.nodes.new("ShaderNodeTexCoord"); noise = nt.nodes.new("ShaderNodeTexNoise"); bump = nt.nodes.new("ShaderNodeBump")
        noise.inputs["Scale"].default_value = 0.9; noise.inputs["Detail"].default_value = 6.0; bump.inputs["Strength"].default_value = 0.08; bump.inputs["Distance"].default_value = 0.3
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"]); nt.links.new(noise.outputs["Fac"], bump.inputs["Height"]); nt.links.new(bump.outputs["Normal"], p.inputs["Normal"])
    elif n.startswith("lp_glass"):
        p.inputs["Roughness"].default_value = 0.04; p.inputs["Metallic"].default_value = 0.85
    elif n.startswith("lp_store") or n.startswith("lp_flats"):
        p.inputs["Roughness"].default_value = 0.45
    elif n.startswith("lp_leaf"):
        tint_by_instance(m, [srgb(c) for c in (0x4f7f3a, 0x5c8a42, 0x466f30, 0x6a934a, 0x3e6732, 0x76904a, 0x355c33)], 1)
        p.inputs["Roughness"].default_value = 0.55
        try: p.inputs["Subsurface Weight"].default_value = 0.15; p.inputs["Subsurface Radius"].default_value = (0.4, 0.8, 0.2)
        except Exception: pass
    elif n.startswith("lp_wall"):
        tint_by_instance(m, [srgb(c) for c in (0xf2efe8, 0xe6dccb, 0xd9d4cc, 0xcfd6da, 0xe9e2d2, 0xdcc9b0, 0xc9cfc4)], 2)
    elif n.startswith("lp_roofH"):
        tint_by_instance(m, [srgb(c) for c in (0x4a4744, 0x5b4a40, 0x3c4248, 0x6a5a4e, 0x55504a, 0x444a50)], 3); p.inputs["Roughness"].default_value = 0.8
    elif n.startswith("lp_carTop"):
        p.inputs["Base Color"].default_value = (0.01, 0.012, 0.015, 1); p.inputs["Roughness"].default_value = 0.03; p.inputs["Metallic"].default_value = 0.9
    elif n.startswith("lp_car"):
        tint_by_instance(m, [srgb(c) for c in (0xf2f2f0, 0x1d1f22, 0x8d9296, 0xb3262b, 0x2c4a7a, 0xd8d5cc, 0x4d5357, 0x1f5a45)], 4)
        p.inputs["Roughness"].default_value = 0.18; p.inputs["Metallic"].default_value = 0.7
        try: p.inputs["Coat Weight"].default_value = 1.0
        except Exception: pass
    elif n.startswith("lp_trunk"):
        p.inputs["Base Color"].default_value = (0.05, 0.035, 0.022, 1); p.inputs["Roughness"].default_value = 0.95
    elif n.startswith("lp_terrain"):
        p.inputs["Roughness"].default_value = 0.92; p.inputs["Metallic"].default_value = 0.0
        tex = next((x for x in nt.nodes if x.type == "TEX_IMAGE"), None)
        if tex is not None:   # a little relief from the photo's own light and dark, so grass and pavement do not look printed
            bw = nt.nodes.new("ShaderNodeRGBToBW"); bump = nt.nodes.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.25; bump.inputs["Distance"].default_value = 0.25
            nt.links.new(tex.outputs["Color"], bw.inputs["Color"]); nt.links.new(bw.outputs["Val"], bump.inputs["Height"]); nt.links.new(bump.outputs["Normal"], p.inputs["Normal"])

# smooth shading on the ground
for poly in terrain.data.polygons: poly.use_smooth = True

# ---------------------------------------------------------------- ground beyond the site, so the model does not float
bpy.ops.mesh.primitive_plane_add(size=size * 60, location=(mid.x, mid.y, lo.z - 0.5))
ground = bpy.context.active_object; gm = bpy.data.materials.new("lp_beyond"); gm.use_nodes = True
gp = principled(gm); gp.inputs["Base Color"].default_value = (0.16, 0.19, 0.12, 1); gp.inputs["Roughness"].default_value = 1.0; ground.data.materials.append(gm)

# ---------------------------------------------------------------- camera
cam = bpy.data.cameras.new("cam"); cam.lens = a.lens; cam.clip_start = 0.5; cam.clip_end = size * 100; cam.sensor_width = 36
co = bpy.data.objects.new("cam", cam); scene.collection.objects.link(co); scene.camera = co
if a.cam: pos = Vector((a.cam[0], -a.cam[2], a.cam[1])); tgt = Vector((a.cam[3], -a.cam[5], a.cam[4]))
else: pos = Vector((mid.x - 0.55 * size, mid.y - 0.95 * size, hi.z + 0.45 * size)); tgt = Vector((mid.x, mid.y, mid.z))
co.location = pos; co.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()

print("LP set up in %.1f s; rendering %dx%d at %d samples on %s" % (time.time() - t0, a.res[0], a.res[1], a.samples, device))
t1 = time.time(); bpy.ops.render.render(write_still=True)
print("LP rendered in %.1f s -> %s" % (time.time() - t1, a.out))
