"""Builds assets/hospital.glb: every model in the game, made in Blender.

Run with Blender 5.3 (`pip install bpy==5.3.1`, Python 3.13):  python tools/build_models.py
Coordinates here are the game's: x right, y up, z toward the viewer. Models stand on y = 0 and
face +z. `place` turns them into Blender's axes at the end.
"""
import math, os, random, tempfile
import bpy  # must load before bmesh and mathutils
import bmesh
from mathutils import Euler, Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'hospital.glb')
TO_BLENDER = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))).to_4x4()
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(7)

STEEL, IRON, RUST, WOOD, CREAM = '8d9698', '4b5254', '6b3a22', '6d4a2e', 'cfc8b0'
MINT, LINEN, RUBBER, BLOOD = '8fa898', 'bdb59c', '1d1f20', '470b09'


def rgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return Vector([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c])


# ---------- shapes: each returns (bmesh, colour) ----------

def shape(bm, at, rot, color):
    bmesh.ops.transform(bm, matrix=Matrix.Translation(at) @ Euler(rot).to_matrix().to_4x4(), verts=bm.verts)
    return bm, color

def box(size, at, color, rot=(0, 0, 0), bevel=0.012):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, min(size) * 0.4), segments=1, affect='EDGES')
    return shape(bm, at, rot, color)

def cyl(r, h, at, color, rot=(0, 0, 0), top=None, n=10):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r if top is None else top, depth=h)
    bmesh.ops.rotate(bm, matrix=Matrix.Rotation(-math.pi / 2, 3, 'X'), verts=bm.verts)
    return shape(bm, at, rot, color)

def ball(size, at, color, rot=(0, 0, 0), n=12):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=n, v_segments=max(6, n * 2 // 3), radius=0.5)
    bmesh.ops.scale(bm, vec=(size, size, size) if isinstance(size, (int, float)) else size, verts=bm.verts)
    return shape(bm, at, rot, color)

def tube(points, r, color, n=7):
    parts = []
    for a, b in zip(points, points[1:]):
        a, b = Vector(a), Vector(b)
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=n, radius1=r, radius2=r, depth=(b - a).length + r * 0.7)
        q = (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ q, verts=bm.verts)
        parts.append((bm, color))
    return parts

def wheel(r, at, spokes=6, width=0.03):
    parts, x, y, z = [], *at
    ring = [(x, y + math.cos(i / 14 * math.tau) * r, z + math.sin(i / 14 * math.tau) * r) for i in range(15)]
    parts += tube(ring, width / 2, RUBBER, 5)
    for i in range(spokes):
        a = i / spokes * math.pi
        d = Vector((0, math.cos(a) * r, math.sin(a) * r))
        parts += tube([Vector(at) - d, Vector(at) + d], 0.004, STEEL, 4)
    return parts


# ---------- finishing ----------

def join(parts):
    """One bmesh out of many, with the colour of each part kept per face."""
    out, colors = bmesh.new(), []
    layer = out.faces.layers.int.new('part')
    for i, (bm, color) in enumerate(parts):
        me = bpy.data.meshes.new('t')
        bm.to_mesh(me)
        before = len(out.faces)
        out.from_mesh(me)
        bpy.data.meshes.remove(me)
        out.faces.ensure_lookup_table()
        for f in out.faces[before:]:
            f[layer] = i
        colors.append(rgb(color))
    return out, layer, colors

def organic(parts, voxel, faces):
    """Melts the parts into one skin, then colours it from the nearest part."""
    bm, _, colors = join(parts)
    me = bpy.data.meshes.new('t')
    bm.to_mesh(me)
    ob = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel
    m = ob.modifiers.new('s', 'SMOOTH'); m.factor = 0.5; m.iterations = 4
    count = len(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.polygons)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, faces / (count * 2))
    skin = bmesh.new()
    skin.from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).data)
    bpy.data.objects.remove(ob)
    trees = [BVHTree.FromBMesh(b) for b, _ in parts]
    layer = skin.faces.layers.int.new('part')
    for f in skin.faces:
        c = f.calc_center_median()
        f[layer] = min(range(len(trees)), key=lambda i: trees[i].find_nearest(c)[3])
    return skin, layer, colors

def merge(a, b):
    """Adds the finished parts `b` to the skin `a`, so a joint is one mesh."""
    bm, layer, colors = a
    other, other_layer, other_colors = b
    for f in other.faces:
        f[other_layer] += len(colors)
    me = bpy.data.meshes.new('t')
    other.to_mesh(me)
    bm.from_mesh(me)
    return bm, bm.faces.layers.int['part'], colors + other_colors

RAYS = []
for i in range(28):
    z, a = 1 - (i + 0.5) / 28, i * 2.39996
    RAYS.append(Vector((math.cos(a) * math.sqrt(1 - z * z), math.sin(a) * math.sqrt(1 - z * z), z)))

def place(name, baked, parent=None, at=(0, 0, 0), floor=True, grime=0.35, blood=(), smooth=40, glow=None):
    """Bakes shade, dirt and blood into vertex colours and adds the model to the scene."""
    bm, layer, colors = baked
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.normal_update()
    bm.verts.ensure_lookup_table()
    tree, shade = BVHTree.FromBMesh(bm), []
    for v in bm.verts:
        turn = v.normal.to_track_quat('Z', 'Y') if v.normal.length > 0 else None
        hit = 0
        for r in RAYS if turn else ():
            d = turn @ r
            o = v.co + v.normal * 0.004
            blocked = tree.ray_cast(o, d, 0.45)[0] is not None
            hit += blocked or (floor and d.y < 0 and o.y / -d.y < 0.45)
        shade.append(1 - 0.72 * hit / len(RAYS))
    seed = Vector((sum(map(ord, name)), 3.1, 7.7))
    me = bpy.data.meshes.new(name)
    cols = []
    for f in bm.faces:
        for v in f.verts:
            p = v.co + seed
            dirt = max(0, noise.fractal(p * 2.6, 1, 2, 4) + 0.25) * grime + max(0, noise.noise(p * 11)) * grime * 0.5
            c = colors[f[layer]] * (1 - min(dirt, 0.75))
            for (bx, by, bz), r in blood:
                k = 1 - (v.co - Vector((bx, by, bz))).length / r + noise.noise(p * 14) * 0.5
                if k > 0:
                    c = c.lerp(rgb(BLOOD), min(1, k * 2.4))
            cols += [*(c * shade[v.index]), 1]
    bm.to_mesh(me)
    me.transform(TO_BLENDER)
    me.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER').data.foreach_set('color', cols)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(smooth))
    if 'part' in me.attributes:
        me.attributes.remove(me.attributes['part'])
    me.materials.append(GLOW if glow else PAINT)
    return node(name, me, parent, at)

def node(name, data=None, parent=None, at=(0, 0, 0)):
    ob = bpy.data.objects.new(name, data)
    ob.location = TO_BLENDER @ Vector(at)
    ob.parent = parent
    bpy.context.scene.collection.objects.link(ob)
    return ob

def material(name, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.75
    if image:
        t = m.node_tree.nodes.new('ShaderNodeTexImage')
        t.image = image
        m.node_tree.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    return m

PAINT, GLOW = material('paint'), material('glow')


# ---------- surfaces: detailed geometry rendered from straight above into tiling textures ----------

def surface(name, w, h, px, build):
    """Renders a w x h metre panel, lit evenly, and returns the image. It repeats along x."""
    sc = bpy.data.scenes.new(name)
    mats = {}
    def paint(color, amount, dark):
        """Colour with stains that repeat every `w` metres (noise on a circle)."""
        key = (color, amount, dark)
        if key in mats:
            return mats[key]
        m = mats[key] = bpy.data.materials.new('s')
        m.use_nodes = True
        t = m.node_tree
        t.nodes.clear()
        n = lambda kind, **v: _set(t.nodes.new('ShaderNode' + kind), v)
        link = t.links.new
        geo, sep, out = n('NewGeometry'), n('SeparateXYZ'), n('OutputMaterial')
        link(geo.outputs['Position'], sep.inputs[0])
        def ring(axis, size):
            a = n('Math', operation='MULTIPLY'); link(sep.outputs[axis], a.inputs[0]); a.inputs[1].default_value = math.tau / size
            c, s = n('Math', operation='COSINE'), n('Math', operation='SINE')
            link(a.outputs[0], c.inputs[0]); link(a.outputs[0], s.inputs[0])
            return c, s
        cx, sx = ring('X', w)
        cy, sy = ring('Y', h)
        vec = n('CombineXYZ')
        link(cx.outputs[0], vec.inputs[0]); link(sx.outputs[0], vec.inputs[1]); link(cy.outputs[0], vec.inputs[2])
        value = None
        for scale, detail in ((1.1, 9), (5, 6)):
            tex = n('TexNoise', noise_dimensions='4D')
            tex.inputs['Scale'].default_value, tex.inputs['Detail'].default_value = scale, detail
            link(vec.outputs[0], tex.inputs['Vector']); link(sy.outputs[0], tex.inputs['W'])
            if value is None: value = tex.outputs[0]
            else:
                add = n('Math', operation='MULTIPLY_ADD')
                link(value, add.inputs[0]); add.inputs[1].default_value = 0.65
                mul = n('Math', operation='MULTIPLY'); link(tex.outputs[0], mul.inputs[0]); mul.inputs[1].default_value = 0.35
                link(mul.outputs[0], add.inputs[2]); value = add.outputs[0]
        ramp = n('MapRange')
        link(value, ramp.inputs['Value'])
        ramp.inputs['From Min'].default_value, ramp.inputs['From Max'].default_value = 0.46, 0.66
        mix, ao, em = n('Mix', data_type='RGBA'), n('AmbientOcclusion'), n('Emission')
        ao.inputs['Distance'].default_value = 0.05
        k = n('Math', operation='MULTIPLY'); link(ramp.outputs[0], k.inputs[0]); k.inputs[1].default_value = amount
        link(k.outputs[0], mix.inputs['Factor'])
        colours = [s for s in mix.inputs if s.type == 'RGBA']
        colours[0].default_value, colours[1].default_value = (*rgb(color), 1), (*rgb(dark), 1)
        link([s for s in mix.outputs if s.type == 'RGBA'][0], ao.inputs['Color'])
        link(ao.outputs['Color'], em.inputs['Color']); link(em.outputs[0], out.inputs['Surface'])
        return m
    def put(size, at, color, amount=0.6, dark='2c261c', rot=0, bevel=0.004, tilt=0):
        bm, _ = box(size, at, color, (tilt, tilt * 0.7, rot), bevel)
        # Repeat across the seam so the texture tiles. Full-width strips already cross it.
        for dx in {0} if size[0] > w else {0} | ({w} if at[0] - size[0] / 2 < 0 else set()) | ({-w} if at[0] + size[0] / 2 > w else set()):
            me = bpy.data.meshes.new('s'); bm.to_mesh(me); me.materials.append(paint(color, amount, dark))
            ob = bpy.data.objects.new('s', me); ob.location.x = dx; sc.collection.objects.link(ob)
    build(put)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', max(w, h)
    cam.location = (w / 2, h / 2, 5)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine, sc.cycles.samples, sc.cycles.device = 'CYCLES', 24, 'CPU'
    sc.cycles.use_denoising = False
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y = int(w * px), int(h * px)
    sc.render.image_settings.file_format, sc.render.image_settings.quality = 'JPEG', 82
    sc.render.filepath = os.path.join(tempfile.mkdtemp(), name + '.jpg')
    bpy.ops.render.render(write_still=True, scene=sc.name)
    img = bpy.data.images.load(sc.render.filepath)
    img.name = name
    bpy.data.scenes.remove(sc)
    return img

def _set(n, values):
    for k, v in values.items():
        setattr(n, k, v)
    return n

def wall_face(put):
    put((4.2, 3.2, 0.02), (2, 1.5, -0.03), '6f675a', 0.8)                       # bare plaster and grout
    r = random.Random(3)
    for ix in range(20):                                                        # tiles up to 1.4 m
        for iy in range(7):
            if r.random() < 0.035: continue
            put((0.194, 0.194, 0.02), (ix * 0.2 + 0.1, iy * 0.2 + 0.1, r.uniform(-0.002, 0.002)),
                r.choice(('8aa293', '84a08f', '91a698', '7d9787')), 0.85, '3a3222', r.uniform(-0.006, 0.006), 0.006)
    put((4.2, 0.07, 0.05), (2, 1.44, 0), '3f5a4f', 0.6)
    put((4.2, 1.7, 0.02), (2, 2.3, -0.012), 'b9b196', 0.75, '4a3b22')
    for i in range(13):                                                         # plaster showing where the paint fell off
        x, y = r.uniform(0, 4), r.uniform(1.6, 2.95)
        for _ in range(9):
            put((r.uniform(.04, .2), r.uniform(.04, .16), .002), (x + r.gauss(0, .08), min(y + r.gauss(0, .07), 2.98), r.uniform(-.0022, -.0008)), '7d7463', 0.8, '3b3020', r.uniform(0, 3), 0.0005)

def floor_face(put):
    put((4.2, 4.2, 0.02), (2, 2, -0.02), '3b352c', 0.5)
    r = random.Random(5)
    for ix in range(8):
        for iy in range(8):
            if r.random() < 0.05: continue
            put((0.494, 0.494, 0.01), (ix * 0.5 + 0.25, iy * 0.5 + 0.25, r.uniform(-0.003, 0.003)),
                'a59d86' if (ix + iy) % 2 else '57675f', 0.8, '241f17', r.uniform(-0.004, 0.004), 0.003, r.uniform(-0.004, 0.004))

def ceiling_face(put):
    put((4.2, 4.2, 0.02), (2, 2, -0.1), '1a1814', 0.5)
    r = random.Random(9)
    for ix in range(4):
        for iy in range(4):
            if r.random() < 0.07: continue
            put((0.96, 0.96, 0.02), (ix + 0.5, iy + 0.5, 0), '9a937f', 0.95, '4d3a1f', 0, 0.01, r.uniform(-0.008, 0.008))
    for i in range(5):
        put((4.2, 0.03, 0.03), (2, i, 0.01), '6e716d', 0.4)
        put((0.03, 4.2, 0.03), (i, 2, 0.01), '6e716d', 0.4)

def flat(name, corners, uvs, mat):
    """Textured quads. `corners` holds four points per quad, counter-clockwise from the front."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([TO_BLENDER @ Vector(c) for c in corners], [], [tuple(range(i, i + 4)) for i in range(0, len(corners), 4)])
    me.uv_layers.new().data.foreach_set('uv', [x for uv in uvs for x in uv])
    me.materials.append(mat)
    return node(name, me)

def build_surfaces():
    wall = material('wall', surface('wall', 4, 3, 224, wall_face))
    for i in range(4):
        a, b = i / 4, (i + 1) / 4
        flat(f'wall{i}', [(-.5, 0, 0), (.5, 0, 0), (.5, 3, 0), (-.5, 3, 0)], [(a, 0), (b, 0), (b, 1), (a, 1)], wall)
    # The wall around a window: below, above, and the two sides.
    q, uv = [], []
    for x0, x1, y0, y1 in ((-.5, .5, 0, 1), (-.5, .5, 2.4, 3), (-.5, -.38, 1, 2.4), (.38, .5, 1, 2.4)):
        q += [(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)]
        uv += [((x + .5) / 4, y / 3) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    flat('windowwall', q, uv, wall)
    # Above a doorway, and the thickness of the wall beside it.
    q, uv = [], []
    for z, s in ((.5, 1), (-.5, -1)):
        q += [(-s, 2.55, z), (s, 2.55, z), (s, 3, z), (-s, 3, z)]
        uv += [(0, .85), (.5, .85), (.5, 1), (0, 1)]
    flat('lintel', q, uv, wall)
    for name, face in (('floor', floor_face), ('ceiling', ceiling_face)):
        m = material(name, surface(name, 4, 4, 192, face))
        y = 0
        q = [(0, y, 0), (0, y, 4), (4, y, 4), (4, y, 0)] if name == 'floor' else [(0, y, 0), (4, y, 0), (4, y, 4), (0, y, 4)]
        flat(name, q, [(0, 0), (0, 1), (1, 1), (1, 0)] if name == 'floor' else [(0, 0), (1, 0), (1, 1), (0, 1)], m)


# ---------- furniture ----------

def prop(name, parts, **kw):
    place(name, join(parts), **kw)

def legs(w, d, h, r, color, feet=None):
    out = []
    for x in (-w, w):
        for z in (-d, d):
            out.append(cyl(r, h, (x, h / 2, z), color, n=8))
            if feet: out += [ball(feet, (x, feet / 2, z), RUBBER, n=8)]
    return out

def furniture():
    # Iron bed, head at -z.
    p = legs(.42, .95, .5, .018, CREAM, .06)
    for z, h in ((-.97, 1.05), (.97, .8)):
        p += tube([(-.42, .3, z), (-.42, h - .08, z), (-.34, h, z), (.34, h, z), (.42, h - .08, z), (.42, .3, z)], .02, CREAM)
        p += [t for i in range(5) for t in tube([(-.26 + i * .13, .42, z), (-.26 + i * .13, h, z)], .009, CREAM, 6)]
    p += [box((.86, .05, 1.92), (0, .4, 0), IRON), box((.84, .15, 1.86), (0, .5, 0), LINEN, bevel=.05),
          box((.6, .11, .36), (.03, .61, -.72), 'c9c3ae', (.12, .15, .03), .05),
          box((.88, .03, .8), (.02, .585, .5), '6f7f7a', (0, .06, 0), .012), box((.03, .3, .7), (.45, .44, .52), '6f7f7a', (0, 0, .08))]
    prop('bed', p, blood=[((.12, .58, -.1), .34)])

    # Gurney with side rails.
    p = legs(.26, .7, .62, .016, STEEL, .11)
    p += [box((.62, .04, 1.9), (0, .68, 0), STEEL), box((.58, .1, 1.3), (0, .75, .27), '4c5f58', bevel=.03),
          box((.58, .1, .62), (0, .86, -.63), '4c5f58', (.42, 0, 0), .03)]
    for x in (-.33, .33):
        p += tube([(x, .7, -.35), (x, .95, -.35), (x, .95, .55), (x, .7, .55)], .012, STEEL) + tube([(x, .82, -.35), (x, .82, .55)], .008, STEEL)
    p += tube([(-.26, .25, -.7), (.26, .25, .7)], .012, STEEL) + tube([(.26, .25, -.7), (-.26, .25, .7)], .012, STEEL)
    prop('gurney', p, blood=[((-.1, .8, .2), .3)])

    # Wheelchair.
    p = [box((.44, .05, .42), (0, .5, 0), '3c4a45', bevel=.02), box((.44, .46, .04), (0, .77, -.23), '3c4a45', (-.14, 0, 0), .015)]
    for s in (-1, 1):
        x = s * .24
        p += wheel(.3, (s * .3, .31, -.08), 8) + wheel(.08, (x, .09, .32), 2)
        p += tube([(x, .1, .32), (x, .5, .22), (x, .5, -.2), (x, 1.02, -.3), (x, 1.02, -.42)], .012, STEEL)
        p += tube([(x, .5, .16), (x, .72, .16), (x, .72, -.24)], .012, STEEL) + [box((.05, .03, .3), (x, .74, -.02), RUBBER)]
        p += tube([(x, .5, .2), (x * .8, .16, .42)], .011, STEEL) + [box((.15, .015, .13), (s * .13, .15, .45), IRON, (.3, 0, 0), .004)]
    prop('wheelchair', p)

    # Drip stand.
    p = tube([(0, .12, 0), (0, 1.85, 0)], .012, STEEL)
    for i in range(5):
        a = i / 5 * math.tau
        p += tube([(0, .13, 0), (math.cos(a) * .24, .07, math.sin(a) * .24)], .012, STEEL) + [ball(.05, (math.cos(a) * .24, .03, math.sin(a) * .24), RUBBER, n=6)]
    p += tube([(-.13, 1.8, 0), (-.13, 1.85, 0), (.13, 1.85, 0), (.13, 1.8, 0)], .008, STEEL)
    p += [box((.11, .2, .035), (-.13, 1.67, 0), 'a8b5a4', bevel=.016)] + tube([(-.13, 1.57, 0), (-.1, 1.2, .05), (-.03, .95, .06), (.04, 1.15, .04)], .004, 'aa8888', 4)
    prop('drip', p)

    # Medicine cabinet with bottles behind missing glass.
    p = [box((.9, .85, .4), (0, .5, 0), MINT), box((.86, .02, .38), (0, .95, 0), CREAM), box((.9, .9, .03), (0, 1.38, -.185), MINT),
         box((.03, .9, .4), (-.435, 1.38, 0), MINT), box((.03, .9, .4), (.435, 1.38, 0), MINT), box((.94, .05, .44), (0, 1.85, 0), MINT), box((.86, .02, .34), (0, 1.38, 0), CREAM)]
    p += [box((.42, .74, .02), (s * .215, .5, .205), CREAM, bevel=.006) for s in (-1, 1)] + [box((.02, .1, .025), (s * .04, .55, .225), IRON) for s in (-1, 1)]
    p += [box((.03, .84, .025), (s, 1.38, .19), MINT) for s in (-.42, 0, .42)]
    r = random.Random(4)
    for y in (.97, 1.4):
        for i in range(8):
            h = r.uniform(.09, .2); c = r.choice(('6b3b1c', '3f5a3a', '9a9580', '34505e'))
            x = -.36 + i * .1 + r.uniform(-.02, .02); z = r.uniform(-.1, .08)
            p += [cyl(r.uniform(.022, .036), h, (x, y + h / 2, z), c, n=8), cyl(.013, .035, (x, y + h + .015, z), 'cfc8b0', n=6)]
    prop('cabinet', p)

    # Filing cabinet, one drawer open and full of paper.
    p = [box((.48, 1.3, .58), (0, .65, 0), '66706a')]
    for i in range(4):
        z = .28 if i == 2 else 0
        p += [box((.43, .29, .03), (0, .17 + i * .32, .295 + z), '737e77', bevel=.008), box((.12, .02, .03), (0, .22 + i * .32, .32 + z), STEEL), box((.09, .05, .012), (0, .12 + i * .32, .313 + z), CREAM)]
    p += [box((.4, .2, .28), (0, .79, .43), '3a403c')] + [box((.36, .22, .008), (0, .85 + .01 * (i % 2), .34 + i * .035), 'b8b097', (.05 * (i % 3), 0, .02), 0) for i in range(6)]
    prop('files', p)

    # Desk with papers, a lamp and a phone.
    p = [box((1.8, .05, .8), (0, .76, 0), WOOD), box((.45, .7, .7), (-.62, .37, 0), WOOD), box((.45, .7, .7), (.62, .37, 0), WOOD), box((.8, .4, .03), (0, .54, .3), WOOD)]
    p += [box((.39, .19, .02), (s, .14 + i * .22, -.36), '7c5636', bevel=.006) for s in (-.62, .62) for i in range(3)]
    p += [ball(.035, (s, .14 + i * .22, -.38), STEEL, n=6) for s in (-.62, .62) for i in range(3)]
    p += [box((.21, .004, .29), (-.3 + r.uniform(-.3, .5), .79 + i * .003, r.uniform(-.15, .15)), 'bdb59c', (0, r.uniform(-1, 1), 0), 0) for i in range(8)]
    p += [box((.2, .07, .22), (.55, .82, .1), RUBBER, bevel=.02), box((.26, .045, .06), (.55, .885, .1), RUBBER, bevel=.018), cyl(.08, .03, (-.68, .8, .1), IRON)]
    p += tube([(-.68, .8, .1), (-.68, 1.05, .16), (-.62, 1.15, .02)], .011, IRON) + [cyl(.11, .13, (-.6, 1.12, -.03), '3f5a4f', (.5, 0, -.2), .04)]
    prop('desk', p)

    # Wooden chair.
    p = legs(.18, .18, .45, .018, WOOD) + [box((.42, .035, .42), (0, .46, 0), WOOD), box((.4, .09, .025), (0, .88, -.22), WOOD), box((.4, .06, .025), (0, .68, -.205), WOOD)]
    p += tube([(-.18, .45, -.19), (-.18, .93, -.23)], .018, WOOD) + tube([(.18, .45, -.19), (.18, .93, -.23)], .018, WOOD)
    prop('chair', p)

    # Waiting-room bench.
    p = [box((1.8, .04, .1), (0, .45, -.16 + i * .115), WOOD) for i in range(4)] + [box((1.8, .1, .03), (0, .66 + i * .14, -.25 - i * .03), WOOD, (-.18, 0, 0)) for i in range(2)]
    for x in (-.75, .75):
        p += tube([(x, .02, .2), (x, .43, .2), (x, .43, -.2), (x, .85, -.31)], .018, IRON) + tube([(x, .43, -.2), (x, .02, -.24)], .018, IRON)
    prop('bench', p)

    # Bathtub on feet: a shell made by scaling an open bowl.
    def bowl(sx, sy, sz, y, color, flip):
        bm, _ = ball(1, (0, 0, 0), color, n=18)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y > .02], context='VERTS')
        for v in bm.verts:
            v.co = Vector((math.copysign(abs(v.co.x * 2) ** .7, v.co.x) * sx, y + v.co.y * 2 * sy, math.copysign(abs(v.co.z * 2) ** .6, v.co.z) * sz))
        if flip: bmesh.ops.reverse_faces(bm, faces=bm.faces)
        return bm, color
    p = [bowl(.4, .5, .86, .64, 'c4c0b0', False), bowl(.355, .44, .81, .64, 'a9a594', True), box((.44, .01, 1.1), (0, .38, 0), '2b1a12', bevel=0)]
    rim = [(math.copysign(abs(math.cos(a)) ** .7, math.cos(a)) * .4, .645, math.copysign(abs(math.sin(a)) ** .6, math.sin(a)) * .86) for a in [i / 18 * math.tau for i in range(19)]]
    p += tube(rim, .026, 'c4c0b0', 6) + [ball((.1, .16, .1), (x, .09, z), IRON, n=8) for x in (-.25, .25) for z in (-.55, .55)]
    p += tube([(0, 0, -.93), (0, .86, -.93), (0, .86, -.74), (0, .8, -.74)], .018, STEEL) + [ball(.05, (s, .86, -.93), STEEL, n=8) for s in (-.07, .07)]
    prop('bath', p, blood=[((.33, .64, .3), .3)])

    # Sink with a cracked mirror.
    p = [box((.56, .16, .42), (0, .8, -.02), 'c4c0b0', bevel=.045), box((.42, .012, .27), (0, .878, .01), '55503f', bevel=0), cyl(.055, .72, (0, .36, -.1), 'b3af9e')]
    p += tube([(0, .88, -.19), (0, 1.0, -.19), (0, 1.0, -.07), (0, .96, -.07)], .013, STEEL) + [ball(.045, (s, .91, -.18), STEEL, n=8) for s in (-.12, .12)]
    p += [box((.5, .66, .02), (0, 1.55, -.225), IRON), box((.23, .6, .01), (-.115, 1.55, -.21), '7f9492', bevel=0), box((.21, .36, .01), (.12, 1.67, -.211), '748a88', (0, 0, .03), 0)]
    prop('sink', p)

    # Day-room table with a game left unfinished.
    p = [cyl(.62, .045, (0, .74, 0), WOOD, n=20), cyl(.05, .7, (0, .37, 0), WOOD)] + [box((.5, .06, .07), (math.cos(a) * .22, .05, math.sin(a) * .22), WOOD, (0, -a, 0)) for a in (0, math.pi / 2, math.pi, -math.pi / 2)]
    p += [box((.4, .015, .4), (0, .77, 0), 'c9b88c', (0, .3, 0), .003)] + [cyl(.016, .05, (r.uniform(-.17, .17), .8, r.uniform(-.17, .17)), r.choice(('2b2622', 'cfc8b0')), n=7, top=.008) for _ in range(12)]
    prop('table', p)

    # Television on a trolley.
    p = legs(.32, .2, .7, .014, STEEL, .07) + [box((.72, .03, .48), (0, y, 0), IRON) for y in (.25, .7)]
    p += [box((.62, .5, .42), (0, .97, -.02), WOOD, bevel=.03), box((.44, .38, .03), (-.05, .98, .195), '121817', bevel=.012), box((.09, .38, .02), (.24, .98, .195), IRON)]
    p += [cyl(.025, .03, (.24, 1.1 - i * .08, .21), CREAM, (math.pi / 2, 0, 0), n=8) for i in range(2)] + tube([(0, 1.2, -.05), (-.2, 1.55, -.08)], .005, STEEL, 4) + tube([(0, 1.2, -.05), (.18, 1.5, -.1)], .005, STEEL, 4)
    prop('tv', p)

    # Record shelves.
    p = [box((.04, 2.1, .42), (s, 1.05, 0), IRON) for s in (-.95, .95)] + [box((1.9, .03, .42), (0, .1 + i * .48, 0), IRON) for i in range(5)] + [box((1.9, 2.0, .015), (0, 1.05, -.2), '3a4042')]
    for i in range(4):
        x = -.88
        while x < .85:
            w = r.uniform(.03, .075)
            if r.random() < .82:
                h = r.uniform(.28, .38)
                p.append(box((w, h, .28), (x + w / 2, .12 + i * .48 + h / 2, .02), r.choice(('6b5a3c', '7d3d2c', '46574c', '8d8468', '3f4a58')), (0, 0, r.choice((0, 0, 0, .12))), .004))
            x += w + .006
    prop('shelf', p)

    # Lockers, one hanging open.
    p = [box((1.8, 1.9, .45), (0, .98, 0), '4d6660')]
    for i in range(4):
        x, a = -.675 + i * .45, 1.1 if i == 1 else 0
        p += [box((.41, 1.78, .02), (x + (-.205 + math.cos(a) * .205 if a else 0), .98, .235 + math.sin(a) * .205), '5b7a72' if i != 3 else RUST, (0, -a, 0), .005)]
        if a: p.append(box((.38, 1.74, .01), (x, .98, .228), '15191a', bevel=0))
        else: p += [box((.2, .012, .012), (x, 1.6 + j * .05, .248), '22302c', bevel=0) for j in range(3)] + [box((.03, .11, .03), (x + .15, 1.0, .25), STEEL)]
    prop('lockers', p, blood=[((.7, 1.2, .25), .35)])

    # Tiled column.
    p = [box((.5, 3, .5), (0, 1.5, 0), 'a8a189', bevel=.02), box((.54, .16, .54), (0, .08, 0), '3f5a4f'), box((.54, 1.3, .54), (0, .75, 0), '84a08f'), box((.57, .06, .57), (0, 1.42, 0), '3f5a4f')]
    prop('column', p)

    # ----- things that hang on walls or lie about; the player walks past or over them -----
    p = [box((.8, .03, .1), (0, .99, .03), CREAM)]                               # window: frame, bars, sill
    p += [box((.05, 1.44, .08), (s, 1.7, 0), CREAM) for s in (-.38, .38)] + [box((.8, .05, .08), (0, 2.4, 0), CREAM), box((.76, .03, .04), (0, 1.7, -.03), CREAM), box((.03, 1.4, .04), (0, 1.7, -.03), CREAM)]
    p += [t for i in range(5) for t in tube([(-.28 + i * .14, 1.02, .03), (-.28 + i * .14, 2.39, .03)], .009, IRON, 6)] + tube([(-.36, 1.45, .035), (.36, 1.45, .035)], .009, IRON, 6) + tube([(-.36, 1.95, .035), (.36, 1.95, .035)], .009, IRON, 6)
    prop('window', p, floor=False)
    prop('pane', [box((.76, 1.4, .01), (0, 1.7, -.05), 'ffffff', bevel=0)], floor=False, grime=.5, glow=True)

    p = [box((.09, .62, .07), (-.36 + i * .103, .43, .08), CREAM, bevel=.025) for i in range(8)] + tube([(-.44, .68, .08), (-.44, .03, .08)], .014, IRON)
    prop('radiator', p)

    p = []                                                                       # door frame, 2 m wide, one leaf swung open
    for s in (-1, 1):
        p += [box((.08, 2.55, 1.06), (s * .97, 1.275, 0), '5b4a36')]
    p += [box((2.02, .08, 1.06), (0, 2.53, 0), '5b4a36')]
    prop('doorframe', p)
    p = [box((.9, 2.44, .05), (.45, 1.24, 0), '71836f'), box((.94, .3, .06), (.45, .2, 0), STEEL, bevel=.004)]
    p += [box((.3, .42, .056), (.45, 1.6, 0), '1b2422', bevel=0)] + [box((.34, .03, .07), (.45, y, 0), '4f5f50') for y in (1.38, 1.82)] + [box((.03, .46, .07), (x, 1.6, 0), '4f5f50') for x in (.29, .61)]
    p += [ball(.06, (.82, 1.02, s * .06), STEEL, n=8) for s in (-1, 1)]
    prop('door', p, blood=[((.6, 1.15, .03), .28)])

    prop('lamp', [box((1.3, .06, .2), (0, 2.93, 0), CREAM), box((.05, .07, .16), (-.62, 2.88, 0), IRON), box((.05, .07, .16), (.62, 2.88, 0), IRON)], floor=False)
    prop('tubes', [cyl(.018, 1.2, (0, 2.88, z), 'ffffff', (0, 0, math.pi / 2), n=8) for z in (-.045, .045)], floor=False, grime=0, glow=True)

    p = [box((.21, .003, .29), (r.uniform(-.5, .5), .004 + i * .002, r.uniform(-.5, .5)), 'b8b097', (0, r.uniform(0, 3), 0), 0) for i in range(9)]
    prop('papers', p, blood=[((.2, 0, .1), .2)])
    p = [box([r.uniform(.05, .2) for _ in 'xyz'], (r.gauss(0, .24), r.uniform(.02, .07), r.gauss(0, .24)), r.choice(('9a937f', '6f675a', '8aa293')), [r.uniform(0, 3) for _ in 'xyz'], .008) for i in range(16)]
    prop('rubble', p)


# ---------- people who used to work here ----------

def person(kind, skin, top, pants, bulk=1, hair=None, coat=None, mask=False, apron=None, short=True):
    root = node(kind)
    b, dark = bulk, '241a18'
    # Joint positions match poseZombie in src/models.js.
    torso = [ball((.36 * b, .3, .27 * b), (0, .02, 0), pants), ball((.42 * b, .5, .29 * b), (0, .26, 0), top), ball((.6 * b, .42, .33 * b), (0, .47, -.01), top), ball((.62 * b, .17, .2 * b), (0, .575, 0), top), cyl(.075 * (b + 1) / 2, .2, (0, .69, 0), skin, top=.065)]
    if coat:
        torso += [cyl(.27 * b, .62, (0, -.16, -.015), coat, top=.2 * b, n=16)]
    if apron:
        torso += [cyl(.29 * b, .5, (0, -.12, .025), apron, top=.235 * b, n=16), ball((.44 * b, .5, .33 * b), (0, .3, .02), apron)]
    skin_of = organic(torso, .016, 1100)
    if not apron:
        skin_of = merge(skin_of, join([box((.012, .46, .012), (0, .28, .165 * b), dark, (-.06, 0, 0), .002), box((.09, .055, .012), (-.13 * b, .47, .152 * b), 'd8d2b4', (-.1, -.25, .05), .003)]))
    t = place(f'{kind}_torso', skin_of, root, (0, .86, 0), floor=False, blood=[((.06, .32, .17 * b), .26), ((-.1, .02, .16 * b), .16)], smooth=60)

    head = [ball((.225, .27, .26), (0, .06, -.01), skin), ball((.17, .15, .16), (0, -.05, .045), skin), ball((.05, .07, .07), (0, .005, .135), skin), ball((.06, .05, .05), (-.07, -.015, .09), skin), ball((.06, .05, .05), (.07, -.015, .09), skin),
            ball((.17, .045, .07), (0, .078, .085), skin), ball((.03, .08, .05), (-.115, .01, -.01), skin), ball((.03, .08, .05), (.115, .01, -.01), skin), cyl(.06, .16, (0, -.12, -.01), skin)]
    if hair: head += [ball((.245, .19, .28), (0, .125, -.035), hair), ball((.22, .24, .16), (0, .03, -.085), hair)]
    face = [ball(.058, (s * .048, .035, .1), '15100f', n=10) for s in (-1, 1)] + [box((.1, .02, .02), (0, -.062, .118), 'cfc39a', bevel=.003)] + [box((.004, .024, .024), (-.036 + i * .018, -.062, .119), dark, bevel=0) for i in range(5)]
    if mask: face += [box((.15, .075, .015), (0, -.155, .1), '8fb0b5', (.5, 0, .12), .005)] + tube([(-.08, -.15, .09), (-.12, .0, -.02)], .003, 'a9b7b8', 4)
    h = place(f'{kind}_head', merge(organic(head, .009, 900), join(face)), t, (0, .79, 0), floor=False, blood=[((0, -.08, .12), .1), ((.09, .12, .06), .08)], smooth=70)
    place(f'{kind}_eyes', join([ball(.026, (s * .048, .036, .118), 'ffffff', n=8) for s in (-1, 1)]), h, floor=False, grime=0, glow=True)
    jaw = [ball((.15, .07, .14), (0, -.01, .02), skin), ball((.07, .05, .05), (0, -.015, .085), skin)]
    teeth = join([box((.012, .022, .012), (-.036 + i * .018, .025, .075 - abs(i - 2) * .004), 'cfc39a', bevel=.002) for i in range(5)])
    place(f'{kind}_jaw', merge(organic(jaw, .009, 220), teeth), h, (0, -.115, .045), floor=False, blood=[((0, 0, .08), .1)], smooth=70)

    k = 1.5 if b > 1.2 else 1
    for i, s in enumerate((-1, 1)):
        arm = [cyl(.055 * k, .32, (0, -.16, 0), skin, top=.066 * k), ball(.15 * k, (0, -.01, 0), top), cyl(.07 * k, .3 if not short else .17, (0, -.08 if short else -.15, 0), coat or top, top=.074 * k), ball(.1 * k, (0, -.31, 0), skin if short else top)]
        a = place(f'{kind}_arm{i}', organic(arm, .012, 360), t, (s * .33 * b, .58, 0), floor=False, smooth=60)
        low = [cyl(.034 * k, .3, (0, -.15, 0), skin if short else top, top=.05 * k), ball((.055 * k, .1, .085 * k), (0, -.33, 0), skin)]
        low += [cyl(.012 * k, .1, ((j - 1.5) * .004, -.41 + abs(j - 1.5) * .008, (j - 1.5) * .024 * k), skin, ((j - 1.5) * .12, 0, .1 * s), .009 * k, 6) for j in range(4)] + [cyl(.013 * k, .07, (-s * .02, -.35, .045 * k), skin, (-.6, 0, 0), .01 * k, 6)]
        place(f'{kind}_fore{i}', organic(low, .0085, 620), a, (0, -.32, 0), floor=False, blood=[((0, -.4, .02), .12)], smooth=70)
        leg = place(f'{kind}_leg{i}', organic([cyl(.075 * b, .42, (0, -.2, 0), pants, top=.105 * b), ball(.15 * b, (0, -.4, 0), pants)], .014, 320), root, (s * .13, .84, 0), floor=False, smooth=60)
        shin = [cyl(.058 * b, .38, (0, -.19, 0), pants, top=.072 * b), ball((.115, .09, .28), (0, -.4, .06), '26221f'), box((.1, .03, .27), (0, -.427, .06), '15120f', bevel=.01)]
        place(f'{kind}_shin{i}', organic(shin, .012, 420), leg, (0, -.4, 0), floor=False, blood=[((.03, -.1, .06), .09)], smooth=60)

def people():
    person('walker', '7d8071', '7f9091', '3b4247', hair='2a211c', coat='b9b6a6')
    person('runner', '938b78', '56787a', '4c6a6c', bulk=.88, mask=True)
    person('brute', '69705f', '4a5a4c', '2f3a34', bulk=1.35, apron='a79f88')


# ---------- the pistol ----------

def pistol():
    root = node('gun')
    slide = [box((.05, .056, .3), (0, 0, 0), IRON, bevel=.008), box((.01, .016, .014), (0, .034, -.135), RUBBER), box((.012, .016, .014), (-.012, .034, .135), RUBBER), box((.012, .016, .014), (.012, .034, .135), RUBBER), box((.052, .024, .06), (.002, .012, -.01), '15181a', bevel=.003)]
    slide += [box((.054, .042, .005), (0, 0, .085 + i * .013), '2a2f31', bevel=.001) for i in range(5)]
    place('gun_slide', join(slide), root, (0, .03, -.05), floor=False, grime=.2)
    frame = [box((.044, .034, .26), (0, -.012, -.045), '2d3335', bevel=.006), cyl(.013, .05, (0, .03, -.21), '15181a', (math.pi / 2, 0, 0)), box((.042, .15, .064), (0, -.09, .07), WOOD, (-.25, 0, 0), .01), box((.008, .03, .012), (0, -.042, .012), STEEL, (.3, 0, 0), .002)]
    frame += tube([(0, -.028, -.03), (0, -.062, -.022), (0, -.066, .018), (0, -.05, .04)], .004, '2d3335', 6)
    place('gun_frame', join(frame), root, floor=False, grime=.2)
    place('gun_mag', join([box((.032, .13, .048), (0, 0, 0), STEEL, (-.25, 0, 0), .006)]), root, (0, -.1, .073), floor=False)
    skin, cuff = 'b98a6a', '31454f'
    hand = [ball((.075, .12, .1), (.004, -.1, .098), skin), ball((.06, .08, .07), (.008, -.055, .1), skin)]
    for i in range(3):
        y = -.062 - i * .026
        hand += tube([(.03, y, .06 + i * .006), (.018, y, .022 + i * .007), (-.012, y, .02 + i * .007), (-.028, y, .05 + i * .006)], .0125, skin, 8)
    hand += tube([(.028, -.032, .07), (.03, -.03, .015), (.022, -.036, -.015)], .0115, skin, 8) + tube([(-.022, -.04, .1), (-.03, -.022, .05), (-.028, -.018, .02)], .013, skin, 8)
    hand += tube([(.008, -.12, .12), (.012, -.2, .29), (.016, -.28, .47)], .04, skin, 10) + tube([(.0105, -.17, .22), (.016, -.29, .49)], .052, cuff, 12)
    place('gun_hand', organic(hand, .0065, 1500), root, floor=False, grime=.2, smooth=70)


build_surfaces()
furniture()
people()
pistol()
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_yup=True)
tris = sum(len(o.data.polygons) for o in bpy.context.scene.objects if o.type == 'MESH')
print('models', len([o for o in bpy.context.scene.objects if o.parent is None]), 'faces', tris, 'KB', os.path.getsize(OUT) // 1024)
