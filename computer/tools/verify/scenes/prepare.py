from pathlib import Path
import numpy as np, trimesh as tm, struct
from PIL import Image
import argparse, hashlib, shutil, zipfile

parser = argparse.ArgumentParser(
    description="Prepare the two reference fixtures in a fresh copy of World"
)
parser.add_argument("world", type=Path)
parser.add_argument("sponza_zip", type=Path)
parser.add_argument("chess_glb", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
if args.output.exists() or args.output.resolve().is_relative_to(args.world.resolve()):
    parser.error("Choose a fresh output directory outside World")
for path, expected in [
    (
        args.sponza_zip,
        "cf2a45b1d99eb8613db88c343537ec5643d54e4a89d047ff46de635e29953248",
    ),
    (
        args.chess_glb,
        "bd7133b4b322aae97c589b8839dae8155ad2546acb35ae32a127e722a959d007",
    ),
]:
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        parser.error(f"Unrecognised fixture {path}")
args.output.mkdir(parents=True)
with zipfile.ZipFile(args.sponza_zip) as archive:
    archive.extractall(args.output / "atrium")
shutil.copytree(
    args.world,
    args.output / "scene",
    ignore=shutil.ignore_patterns("target", "node_modules", ".git"),
)
data = args.output / "scene" / "data"
(data / "textures").mkdir(exist_ok=True)
(data / "models").mkdir(exist_ok=True)


def word(n):
    return struct.pack("<I", n)


for name, file, scale in [
    ("atrium", args.output / "atrium/sponza.obj", 1.0),
    ("chess", args.chess_glb, 18.0),
]:
    s = tm.load_scene(file, process=False)
    prefix = name[:2]
    x, z = (0, 5) if name == "chess" else (-10, 0)
    stuff = [
        f'kind = "spawn" role = "player" pos = vec3({x},0.02,{z}) yaw = 0',
        'kind = "box" mat = "ink" min = vec3(-18,-0.3,-9) max = vec3(18,0,9)',
    ]
    mats = {}
    for i, (key, mesh) in enumerate(s.geometry.items()):
        tag = f"{prefix}{i:02d}"
        m = mesh.visual.material
        im = getattr(m, "image", None) or getattr(m, "baseColorTexture", None)
        color = "0.17,0.16,0.14" if "Black" in m.name else "0.84,0.78,0.64"
        if name == "chess":
            # The FBMD importer already flips glTF V back to top-down PNG.
            folder = data / "textures"
            if im is None:
                f = m.baseColorFactor[:3] / 255
                rgb = np.where(
                    f <= 0.0031308, 12.92 * f, 1.055 * f ** (1 / 2.4) - 0.055
                )
                im = Image.new("RGB", (4, 4), tuple((rgb * 255).round().astype(int)))
            sources = {
                "albedo": im.convert("RGB"),
                "normal": m.normalTexture.convert("RGB"),
                "roughness": m.metallicRoughnessTexture.getchannel("G"),
                "metallic": m.metallicRoughnessTexture.getchannel("B"),
            }
            mat = "textures = { "
            for channel, img in sources.items():
                fname = f"{tag}_{channel}.png"
                img.save(folder / fname, compress_level=1)
                mat += f'{channel} = "data/textures/{fname}" '
            mat += "} pbr = { roughness = 1 metallic = 1 normal_scale = 1 }"
            mats[tag] = m.name
        elif im:
            t = im.convert("RGB")
            tag = mats.setdefault((t.size, t.tobytes()), tag)
            t.save(data / "textures" / f"{tag}.png")
            mat = f'textures = {{ albedo = "data/textures/{tag}.png" }}'
        else:
            mat = f"pbr = {{ albedo_tint = color({color},1) roughness = 0.45 }}"
        (data / "materials" / f"{tag}.fmat").write_text(
            '// fbag format:mat version:1\n{ roles = ["wall","prop"] ' + mat + " }\n"
        )
        p = np.asarray(mesh.vertices) * scale
        uv = mesh.visual.uv.copy()
        uv[:, 1] = 1 - uv[:, 1]
        if "vertex_normals" in mesh._cache.cache:
            n = mesh.vertex_normals
        else:
            n = np.zeros_like(p)
            for j in range(3):
                np.add.at(n, mesh.faces[:, j], mesh.face_normals)
            n /= np.maximum(1e-8, np.linalg.norm(n, axis=1)[:, None])
        verts = np.ones((len(p), 9), dtype="<f4")
        verts[:, :8] = np.column_stack([p, n, uv])
        verts.view("<u4")[:, 8] = 0xFFFFFFFF
        indices = np.asarray(mesh.faces, dtype="<u4")
        path = f"{prefix}{i:02d}.fbmd"
        (data / "models" / path).write_bytes(
            b"FBMD"
            + word(1)
            + word(1)
            + word(len(tag))
            + tag.encode()
            + word(verts.nbytes)
            + verts.tobytes()
            + word(indices.size)
            + indices.tobytes()
        )
        for node in s.graph.nodes_geometry:
            transform, k = s.graph[node]
            if k != key:
                continue
            yaw = np.rad2deg(np.arctan2(transform[0, 2], transform[0, 0]))
            assert np.allclose(transform[1, :3], [0, 1, 0], atol=1e-5), transform
            pos = transform[:3, 3] * scale
            if name == "atrium":
                pos[1] -= 0.09
            stuff.append(
                f'kind = "model" model = "res://data/models/{path}" rot = vec3(0,{yaw:.4f},0) pos = vec3({pos[0]:.6f},{pos[1]:.6f},{pos[2]:.6f})'
            )
    if name == "atrium":
        lights = [(x, 9, 1, 48, 18) for x in [-10, 0, 10]] + [
            (x, 3, z, 8, 8) for z in [-5, 5] for x in [-10, -3, 3, 10]
        ]
    else:
        lights = [(-4, 6, 4, 32, 17), (4, 7, -4, 35, 18), (0, 8, 0, 16, 14)]
    for i, (a, b, c, power, rng) in enumerate(lights):
        col = "1,0.8,0.57" if i % 2 == 0 else "0.67,0.83,1"
        stuff.append(
            f'kind = "light" pos = vec3({a},{b},{c}) energy = {power} color = color({col},1) range = {rng} shadows = true'
        )
    folder = data / "maps" / name
    folder.mkdir(exist_ok=True)
    (folder / "map.fmap").write_text(
        '// fbag format:map version:1\n{ world = { display_name = "'
        + name
        + '" default_mode = "sandbox" enclosed = true sky = { preset = "studio" sun_energy = 0 ambient_energy = 0.32 light_spacing = 0.6 fog_density = 0 shadows = true } bounds = { min = vec3(-20,-3,-12) max = vec3(20,18,12) } }\nbrushes = [\n'
        + "".join(
            " { id = " + str(i + 1) + " " + item + " }\n"
            for i, item in enumerate(stuff)
        )
        + "]\n}\n"
    )
    print(name, len(stuff), len(mats))
