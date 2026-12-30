"""Cook The Base Mesh CC0 exports. Run with the directory containing the original ZIPs."""
from hashlib import sha256
from math import hypot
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


def cook(name, parts):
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
                key = pack("<8fI", *p, *(v/length for v in n), p[u], p[v], 0xffffffff)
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
