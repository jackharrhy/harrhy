"""Cook The Base Mesh CC0 exports. Run with the directory containing the original ZIPs."""
from hashlib import sha256
from math import hypot, cos, sin, pi
from pathlib import Path
from struct import pack
from sys import argv
from zipfile import ZipFile


DATA = Path(__file__).resolve().parents[1] / "data"


def islands(name, digest):
    with ZipFile(Path(argv[1]) / (name + ".zip")) as src:
        obj = src.read(name + ".obj")
    if sha256(obj).hexdigest() != digest:
        raise ValueError(f"{name} changed, check the connected parts before assigning finishes")

    tables = {"v": [], "vn": []}
    faces = []
    for line in obj.decode().splitlines():
        tokens = line.split()
        if not tokens:
            continue
        tag, *values = tokens
        if tag in tables:
            tables[tag].append(tuple(map(float, values)))
        elif tag == "f":
            faces.append([tuple(int(i)-1 for i in v.split("/")) for v in values])

    # These OBJ files have a single Blender object each. Separate the
    # tube, casing, etc. by position connectivity before splitting UV seams.
    parent = list(range(len(tables["v"])))

    def root(i):
        while i != parent[i]:
            i = parent[i]
        return i

    for face in faces:
        for i, _, _ in face:
            parent[root(i)] = root(face[0][0])
    groups = {}
    for face in faces:
        part = groups.setdefault(root(face[0][0]), [])
        part.append([(tables["v"][i], tables["vn"][n]) for i, _, n in face])
    return list(groups.values())


def cook(name, parts, uv_maps=None):
    # FBMD v1, one indexed submesh per finish.
    buffers = {}
    for finish, faces, scale, offset in parts:
        if not (DATA / "materials" / (finish + ".fmat")).is_file():
            raise ValueError(f"{name} refers to unknown finish {finish}")
        vertices, indices = buffers.setdefault(finish, ({}, []))
        for face in faces:
            polygon = []
            # Stock is measured in metres, independent of the OBJ unwrap.
            # The tabletop and front both keep their grain along local X.
            axis = max(range(3), key=lambda k: abs(sum(n[k] for _, n in face) / scale[k]))
            u, v = ((2, 1), (0, 2), (0, 1))[axis]
            for position, normal in face:
                p = [v*s+d for v, s, d in zip(position, scale, offset)]
                n = [v/s for v, s in zip(normal, scale)]
                length = hypot(*n)
                uv = uv_maps[finish](position) if uv_maps and finish in uv_maps else (p[u],p[v])
                key = pack("<8fI", *p, *(v/length for v in n), *uv, 0xffffffff)
                polygon.append(vertices.setdefault(key, len(vertices)))
            # All faces in the pinned exports are triangles or convex polygons.
            for i in range(2, len(polygon)):
                indices.extend((polygon[0], polygon[i-1], polygon[i]))
    path = DATA / "models" / (name + ".fbmd")
    path.parent.mkdir(exist_ok=True)
    with path.open("wb") as out:
        out.write(pack("<4sII", b"FBMD", 1, len(buffers)))
        for finish, (vertices, indices) in buffers.items():
            out.write(pack("<I", len(finish)) + finish.encode())
            out.write(pack("<I", 36*len(vertices)) + b"".join(vertices))
            out.write(pack(f"<I{len(indices)}I", len(indices), *indices))


if len(argv) == 4 and argv[2] == "--arcade":
    DATA = Path(argv[3])
    parts = islands("arcade_machine_01", "256d1c8d0f4bedca3e98b66ff41cb2b207b9a1c80073693d30dd9e7b54e51c58")
    # Front, edge strips, sides, console, then two sets of controls.
    finishes = ["ink", "ochre", "ochre", "enamel", "enamel", "gunmetal",
                "signal_enamel", *(["safety_abs"] * 6), "aged_ivory",
                *(["aged_ivory"] * 6), "safety_abs", "signal_enamel"]
    # The two halves of the glass share a centre seam in the original OBJ.
    # Preserve all four original faces, their tilt and winding. Give the
    # material a single continuous UV rectangle independent of model scale.
    panel = parts[5]
    glass = [panel[i] for i in (112, 113, 114, 115)]
    parts[5] = [face for face in panel if face not in glass]
    xs, ys, _ = zip(*(p for face in glass for p, _ in face))
    def screen_uv(p):
        return ((p[0]-min(xs))/(max(xs)-min(xs)),(max(ys)-p[1])/(max(ys)-min(ys)))
    scale = (1.36,) * 3
    cook("arcade_machine_01", [
        (finish, faces, scale, (0, 0, 0)) for finish, faces in zip(finishes, parts, strict=True)
    ] + [("glass", glass, scale, (0,0,0))], {"glass": screen_uv})
    raise SystemExit


back, case, bulb = islands("fluorescent_light", "812ca871bebfd6abb8ae5c8dbe69846d759889b241731680344bff48af631743")
cook("fluorescent_pair", [
    (finish, faces, (2.5, -1.85, -2), (0, 0, z))
    for z in (-0.072, 0.072)
    for finish, faces in (("powder_coat", back), ("powder_coat", case), ("lamp", bulb))
])

# Remove stand and glass. Fit the bezel aperture to the active World print.
glass, bezel, *_ = islands("computer_screen_01", "061b165d839a8f4ae1983cacc1e7dc05479c38a7724b5cbba24727afa0fe6dc9")
points = [p for face in glass for p, _ in face]
x, y, z = zip(*points)
sy = 4 / (max(y)-min(y))
cook("wall_bezel", [("ink", bezel, (6.4/(max(x)-min(x)), sy, 12), (0, -sy*(max(y)+min(y))/2, -12*z[0]))])


def prop(name, digest, default, output=None, **overrides):
    parts = islands(name, digest)
    materials = [default] * len(parts)
    for finish, indices in overrides.items():
        for i in indices:
            materials[i] = finish
    cook(output or name, [(mat, part, (1, 1, 1), (0, 0, 0)) for mat, part in zip(materials, parts)])

prop("office_desk", "e9c6d00256908f5ee39dd82ae691c9b05ff02ea0d129ddc7efc7ce909f03c851", "gunmetal", enamel=[2, 5, 6, 9], worktop=[10])
prop("folding_chair_01", "07635b89788091ce621b2cafdea8f3b5ba9f9465a432b7868eb8fffc2ac74185", "gunmetal", canvas_teal=[3, 4])
prop("crt_monitor", "0dcc70fdefe13a2382e9c1e5cd5696de8ef6fa7bcd60b9e20611d4a7f18234f8", "aged_ivory", ink=[1, 5, 6, 7, 8, 9, 10], ochre=[0])
prop("retro_computer", "fd8d9ef8cbb3fa1b1f4862970ea8e55ba0007d8efde1bd57b7eef52a8f769079", "aged_ivory", ink=[0, 2, 3, 6, 7, 10, 11, 12], jade=[4, 5])
prop("computer_keyboard_01", "6a74e288f4cbd9a1a544cf7049a1ec8e3f56cb68e2dc6d677dc140abf2f46a32", "ink", aged_ivory=[4], ochre=[0])
prop("computer_mouse_01", "30ff2ae1acf9f99ad162ac7b9a8593a8515d96fc8dfb80b8a9e963b43f70c7c8", "aged_ivory", ink=[1])
prop("desk_lamp", "908ac1835ee3b65bf5b13b6b5f631d7ec506bbefc7b3000d66d6ca6fed31dfc0", "signal_enamel", gunmetal=[0, 3, 4], lamp=[5])
prop("mug", "08ab40ddcf1a7f64a56ae1488f9ffb25016fb77e96710097fb41ef0fe96e2fab", "jade")
prop("clipboard", "604fadfc64b22da6e3df9e7fdc23e6443767233c8f2316760b51258ff937be4e", "gunmetal", worktop=[1])
prop("paper_pad_01", "7b4666b532aaaf428f1549440391e8f794d8770b6c1dacc613ed3f815508a26b", "chalk")
def filing_cabinet():
    parts = islands("filing_cabinet", "f18d0d4e772f437b5217cf87a906edca7b05e36b7741693195f11a5b93328663")
    for i in (3, 5, 7, 9):
        # The export has four touching boxes. Leave a 4 mm reveal between
        # drawers, keeping the recess and pull mounting points stationary.
        part = parts[i]
        heights = [p[1] for face in part for p, _ in face]
        low, high = min(heights), max(heights)
        def edge(y):
            return y + 0.002 if y == low else y - 0.002 if y == high else y
        parts[i] = [[((x, edge(y), z), n) for (x, y, z), n in face] for face in part]
    finishes = ["gunmetal", "enamel", "enamel"] + ["cabinet_steel", "gunmetal"] * 4
    cook("filing_cabinet", [(mat, part, (1, 1, 1), (0, 0, 0))
                            for mat, part in zip(finishes, parts, strict=True)])


filing_cabinet()
prop("storage_shelving_01", "36a46ff6ee494ada4a8eacd466cfb1ab9a0b2c8ee29a7e755c289dad0d70c256", "gunmetal", cabinet_steel=[2, 3, 4, 5])
prop("storage_box_01", "56fed8598e836e6e1082037557cfe96ec85ace77a00efe89727c2bb4c64ebf08", "aged_ivory", ink=[1])
prop("storage_box_01", "56fed8598e836e6e1082037557cfe96ec85ace77a00efe89727c2bb4c64ebf08", "signal_enamel", output="parts_bin", ink=[1])
prop("safety_helmet", "506550540d20bdbe26aa5482da11eaa93a7a875199a09ae7669ee8885061ad25", "safety_abs")


# The installation is built in metres. Camera and projector origins coincide
# with their optical pupils. Keep the mesh behind the near plane.

def panel(mat, center, size, radius=0.01):
    """Extrude a rounded rectangle along local Z with a mitred lip."""
    x, y, z = center
    a, b, d = (v/2 for v in size)
    r = min(radius, a, b)
    lip = min(d/2, r/2, .008)
    rings = []
    for inset, height in [(lip,-d), (0,-d+lip), (0,d-lip), (lip,d)]:
        ring = []
        for k,(sx,sy) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
            for i in range(4):
                t = (k + i/3)*pi/2
                ring.append((x+sx*(a-r)+(r-inset)*cos(t), y+sy*(b-r)+(r-inset)*sin(t), z+height))
        rings.append(ring)
    return loft(mat, rings)


def barrel(mat, x, y, *profile):
    return loft(mat, [[(x+r*cos(i*pi/12), y+r*sin(i*pi/12), z)
                       for i in range(24)] for z,r in profile])


def loft(mat, rings):
    polys = [rings[0][::-1], rings[-1]]
    for u,v in zip(rings,rings[1:]):
        for i in range(len(u)):
            polys.append([u[i-1],u[i],v[i],v[i-1]])
    faces = []
    for poly in polys:
        a,b,c = poly[:3]
        u = [n-m for n,m in zip(b,a)]
        v = [n-m for n,m in zip(c,a)]
        normal = tuple(u[i-2]*v[i-1]-u[i-1]*v[i-2] for i in range(3))
        if hypot(*normal) > 1e-12:
            faces.append([(p,normal) for p in poly])
    return mat,faces,(1,1,1),(0,0,0)


vent = islands("vent_01", "bbca231f6576abcbafef88747aa712b62bcafc52addc25599152716ffcdb652f")
dial, = islands("knurled_knob_dial", "de0828708fa271091f2c05dd7e8687b8ba32ef8086d9572f25762e2be516b186")
pc = islands("retro_computer", "fd8d9ef8cbb3fa1b1f4862970ea8e55ba0007d8efde1bd57b7eef52a8f769079")


def rotate_part(part, transform):
    return [[(transform(*p),transform(*n)) for p,n in face] for face in part]


def grille(parts, pos, scale, side=0):
    # Rotate the stock louvres onto either side of the projector.
    for i,part in enumerate(vent):
        if side:
            part = rotate_part(part, lambda x,y,z: (side*z,y,-side*x))
        parts.append(("gunmetal" if i==3 else "ink",part,scale,pos))


def build_rack():
    # A floor rack with a removable CPU, blanking plates and a recessed I/O bay.
    parts = [
        panel("enamel",(0,.925,-.037),(1.40,1.80,.78),.06),
        panel("gunmetal",(0,.92,.357),(1.32,1.69,.022),.03),
        panel("ink",(0,.064,0),(1.28,.128,.74),.024),
        panel("cabinet_steel",(0,1.39,.398),(1.30,.36,.05)),
        panel("aged_ivory",(0,.88,.388),(1.29,.60,.04),.02),
        panel("ink",(0,.88,.412),(1.23,.545,.012)),
        panel("cabinet_steel",(0,.345,.39),(1.29,.40,.042)),
    ]
    for i,part in enumerate(pc):
        mat = "aged_ivory" if i in (1,9,13,14) else "jade" if i in (4,5) else "ink"
        parts.append((mat,part,(2.54,2.37,1.45),(0,.706,.057)))
    for x in (-.315,.315):
        grille(parts,(x,.35,.419),(1.26,1.08,1))
    for x in (-.664,.664):
        parts.append(panel("powder_coat",(x,.964,.395),(.052,1.66,.08)))
        for y in (.20,.58,1.17,1.58,1.72):
            parts.append(barrel("gunmetal",x,y,(.434,.013),(.441,.013),(.445,.008)))
    for i in range(4):
        x = (i-1.5)*.34
        parts += [
            panel("ink",(x,1.39,.428),(.269,.308,.026)),
            barrel("gunmetal",x,1.39,(.44,.094),(.462,.094),(.468,.081)),
            barrel("ink",x,1.39,(.468,.063),(.469,.063)),
            panel("aged_ivory",(x,1.509,.443),(.16,.035,.01)),
        ]
        # Index marks on the ceramic legends, visible from the side.
        for k in range(i+1):
            parts.append(panel("ink",(x+(k-i/2)*.024,1.509,.449),(.012,.021,.004),.002))
    parts += [panel("aged_ivory",(0,1.67,.397),(1.29,.177,.07)),
              panel("gunmetal",(-.36,1.67,.439),(.45,.103,.018)),
              panel("ochre",(-.49,1.67,.451),(.13,.047,.008))]
    knob = rotate_part(dial,lambda x,y,z:(x,-z,y))
    for x in (.375,.535):
        parts.append(("gunmetal",knob,(5,5,5),(x,1.67,.43)))
    cook("stitch_rack",parts)


def build_optic(projector):
    # Asymmetric lamp bay on the throw. The lens stays on the Z axis.
    w,h,d = (.78,.31,.64) if projector else (.305,.235,.365)
    x = .157 if projector else 0
    r = .117 if projector else .088
    front = -.137
    back = front-d
    parts = [
        panel("aged_ivory",(x,0,front-d/2),(w,h,d),.046),
        panel("gunmetal",(x,0,front),(w-.023,h-.023,.036),.035),
        panel("enamel",(x,0,back),(w-.02,h-.02,.032),.028),
        barrel("ink",0,0,(-.127,r),(-.095,r),(-.086,r*.89),(-.02,r*.89)),
        barrel("gunmetal",0,0,(-.028,r*.96),(-.009,r*.96),(-.002,r*.89)),
        barrel("ink",0,0,(-.002,r*.78),(0,r*.78)),
    ]
    for side in (-1,1):
        grille(parts,(x+side*w/2,0,front-d*.58),(.7,h*2.05,d*1.28),side)
        parts.append(panel("gunmetal",(x,0,back+d*.20),(w+.012,h+.012,.016),.044))
    for j in range(4):
        z = -.082+j*.013
        parts.append(barrel("gunmetal",0,0,(z,r*.94),(z+.005,r*.94)))
    if projector:
        grille(parts,(.322,0,-.11),(.78,.72,1))
        for j in range(10):
            parts.append(panel("ink",(.33,-.156,back+.12+j*.037),(.262,.007,.018),.002))
    else:
        parts.append(panel("enamel",(0,h*.49,-.188),(w+.033,.033,.342)))
        parts.append(panel("ochre",(0,h*.49,-.016),(w*.67,.014,.006),.003))
    cook("ceiling_projector" if projector else "room_camera", parts)


build_rack()
build_optic(False)
build_optic(True)
