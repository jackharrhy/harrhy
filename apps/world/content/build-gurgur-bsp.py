#!/usr/bin/env python3
"""Pack real GURGUR textures into systems-garden.wad and convert HEAD systems-garden.map -> GoldSrc BSP30."""
from pathlib import Path
import re
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
GURGUR_TEX = HERE.parent / "public" / "textures" / "GURGUR"
SIZE = 128
# Gurgur uses ~39.37 u/m (1 inch/unit), GoldSrc World uses 60 u/m -> scale 1.5x for identical room scale
SCALE = 1.5

MATERIALS = [
    "BUTTON",
    "CAUTION",
    "CONCRETE",
    "DANGER",
    "DOOR",
    "METAL",
    "RAMP",
    "RUBBER",
    "SKIP",
    "STONE",
    "TRIGGER",
    "WOOD",
]


def load_rgb_128(png_path: Path) -> list[tuple[int, int, int]]:
    with tempfile.TemporaryDirectory() as tmp:
        bmp_path = Path(tmp) / "tex.bmp"
        subprocess.run(
            ["sips", "-z", str(SIZE), str(SIZE), "-s", "format", "bmp", str(png_path), "--out", str(bmp_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        raw = bmp_path.read_bytes()
    pixel_offset = struct.unpack_from("<I", raw, 10)[0]
    width, height = struct.unpack_from("<ii", raw, 18)
    bpp = struct.unpack_from("<H", raw, 28)[0]
    bytes_per_px = bpp // 8
    stride = ((SIZE * bytes_per_px + 3) // 4) * 4
    rows = range(SIZE - 1, -1, -1) if height > 0 else range(SIZE)
    pixels: list[tuple[int, int, int]] = []
    for y in rows:
        row_start = pixel_offset + y * stride
        for x in range(SIZE):
            off = row_start + x * bytes_per_px
            b, g, r = raw[off], raw[off + 1], raw[off + 2]
            pixels.append(((r // 8) * 8, (g // 8) * 8, (b // 8) * 8))
    return pixels


def pack_wad3_lump(name: bytes, pixels: list[tuple[int, int, int]]) -> bytes:
    counts: dict[tuple[int, int, int], int] = {}
    for px in pixels:
        counts[px] = counts.get(px, 0) + 1
    top_colors = [c for c, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:256]]
    palette = {c: i for i, c in enumerate(top_colors)}

    def nearest(color: tuple[int, int, int]) -> int:
        idx = palette.get(color)
        if idx is not None:
            return idx
        best = min(top_colors, key=lambda p: (p[0] - color[0]) ** 2 + (p[1] - color[1]) ** 2 + (p[2] - color[2]) ** 2)
        palette[color] = palette[best]
        return palette[best]

    data = bytearray()
    offsets: list[int] = []
    for step in (1, 2, 4, 8):
        offsets.append(40 + len(data))
        for y in range(0, SIZE, step):
            for x in range(0, SIZE, step):
                if step == 1:
                    color = pixels[y * SIZE + x]
                else:
                    block = [pixels[(y + dy) * SIZE + (x + dx)] for dy in range(step) for dx in range(step)]
                    color = (
                        sum(c[0] for c in block) // len(block),
                        sum(c[1] for c in block) // len(block),
                        sum(c[2] for c in block) // len(block),
                    )
                data.append(nearest(color))

    colors_bytes = bytes(ch for c in top_colors for ch in c).ljust(768, b"\0")
    return (
        struct.pack("<16s6I", name, SIZE, SIZE, *offsets)
        + data
        + struct.pack("<H", 256)
        + colors_bytes
        + b"\0\0"
    )


def build_wad() -> None:
    body = bytearray()
    directory = bytearray()
    for mat in MATERIALS:
        src = GURGUR_TEX / f"{mat}.png"
        pixels = load_rgb_128(src)
        encoded = f"GURGUR_{mat}".encode("ascii")
        lump = pack_wad3_lump(encoded, pixels)
        directory.extend(struct.pack("<IIIBBH16s", 12 + len(body), len(lump), len(lump), 0x43, 0, 0, encoded))
        body.extend(lump)
    out = HERE / "systems-garden.wad"
    out.write_bytes(struct.pack("<4sII", b"WAD3", len(MATERIALS), 12 + len(body)) + body + directory)
    print(f"Built {out.name} ({len(MATERIALS)} GURGUR textures, {out.stat().st_size} bytes)")


def fmt(n: float) -> str:
    if abs(n - round(n)) < 1e-4:
        return str(int(round(n)))
    return f"{n:.3f}".rstrip("0").rstrip(".")


def plane_line(p1, p2, p3, tex, u_axis, v_axis, su=1.0, sv=1.0) -> str:
    def pt(p):
        return f"( {fmt(p[0])} {fmt(p[1])} {fmt(p[2])} )"

    return (
        f"{pt(p1)} {pt(p2)} {pt(p3)} {tex} "
        f"[ {u_axis[0]} {u_axis[1]} {u_axis[2]} 0 ] "
        f"[ {v_axis[0]} {v_axis[1]} {v_axis[2]} 0 ] "
        f"0 {su:.6f} {sv:.6f}"
    )


def box_brush(x0, y0, z0, x1, y1, z1, tex) -> str:
    lo_x, hi_x = min(x0, x1), max(x0, x1)
    lo_y, hi_y = min(y0, y1), max(y0, y1)
    lo_z, hi_z = min(z0, z1), max(z0, z1)
    return "\n".join([
        "{",
        plane_line((hi_x, hi_y, lo_z), (lo_x, lo_y, lo_z), (hi_x, lo_y, lo_z), tex, (0, -1, 0), (-1, 0, 0)),
        plane_line((hi_x, hi_y, hi_z), (hi_x, lo_y, hi_z), (lo_x, lo_y, hi_z), tex, (0, -1, 0), (-1, 0, 0)),
        plane_line((hi_x, hi_y, lo_z), (hi_x, lo_y, lo_z), (hi_x, lo_y, hi_z), tex, (0, 1, 0), (0, 0, -1)),
        plane_line((hi_x, lo_y, lo_z), (lo_x, lo_y, lo_z), (lo_x, lo_y, hi_z), tex, (1, 0, 0), (0, 0, -1)),
        plane_line((lo_x, lo_y, lo_z), (lo_x, hi_y, lo_z), (lo_x, hi_y, hi_z), tex, (0, -1, 0), (0, 0, -1)),
        plane_line((lo_x, hi_y, lo_z), (hi_x, hi_y, lo_z), (hi_x, hi_y, hi_z), tex, (-1, 0, 0), (0, 0, -1)),
        "}",
    ])


def convert_gurgur_map() -> None:
    raw = (HERE / "systems-garden.map").read_text(encoding="utf-8")
    # Extract only entity 0 (worldspawn) brushes + func_physics box centers
    lines = raw.splitlines()
    in_entity = False
    entity_idx = -1
    depth = 0
    worldspawn_brushes: list[str] = []
    cur_brush: list[str] = []
    in_brush = False

    func_physics_boxes: list[tuple[float, float, float, float, str]] = []
    cur_ent_class = ""
    cur_ent_pts: list[tuple[float, float, float]] = []
    cur_ent_mat = "WOOD"

    plane_re = re.compile(
        r"^\(\s*([^\s]+)\s+([^\s]+)\s+([^\s]+)\s*\)\s*"
        r"\(\s*([^\s]+)\s+([^\s]+)\s+([^\s]+)\s*\)\s*"
        r"\(\s*([^\s]+)\s+([^\s]+)\s+([^\s]+)\s*\)\s*"
        r"(\S+)(.*)$"
    )

    for line in lines:
        s = line.strip()
        if not s or s.startswith("//"):
            continue
        if s == "{":
            depth += 1
            if depth == 1:
                entity_idx += 1
                in_entity = True
                cur_ent_class = ""
                cur_ent_pts = []
                cur_ent_mat = "WOOD"
            elif depth == 2:
                in_brush = True
                cur_brush = ["{"]
            continue
        if s == "}":
            if depth == 2 and in_brush:
                cur_brush.append("}")
                if entity_idx == 0:
                    worldspawn_brushes.append("\n".join(cur_brush))
                in_brush = False
            elif depth == 1 and in_entity:
                if cur_ent_class == "func_physics" and cur_ent_pts:
                    xs = [p[0] for p in cur_ent_pts]
                    ys = [p[1] for p in cur_ent_pts]
                    zs = [p[2] for p in cur_ent_pts]
                    cx = (min(xs) + max(xs)) / 2.0 * SCALE
                    cy = (min(ys) + max(ys)) / 2.0 * SCALE
                    cz = (min(zs) + max(zs)) / 2.0 * SCALE
                    half_m = max(0.18, min(0.45, ((max(zs) - min(zs)) * SCALE) / 120.0))
                    # Convert GoldSrc (cx, cy, cz) -> World metres (wx=-cy/60, wy=cz/60, wz=-cx/60)
                    func_physics_boxes.append((-cy / 60.0, cz / 60.0, -cx / 60.0, half_m, cur_ent_mat))
                in_entity = False
            depth -= 1
            continue

        if depth == 1 and s.startswith('"classname"'):
            m = re.match(r'^"classname"\s+"([^"]+)"', s)
            if m:
                cur_ent_class = m.group(1)
        elif depth == 2 and in_brush:
            m = plane_re.match(s)
            if m:
                nums = [float(m.group(i)) for i in range(1, 10)]
                tex = m.group(10)
                rest = m.group(11)
                if cur_ent_class == "func_physics":
                    cur_ent_pts.append((nums[0], nums[1], nums[2]))
                    cur_ent_pts.append((nums[3], nums[4], nums[5]))
                    cur_ent_pts.append((nums[6], nums[7], nums[8]))
                    if tex.startswith("GURGUR/") and tex != "GURGUR/SKIP":
                        cur_ent_mat = tex.split("/", 1)[1]
                if entity_idx == 0:
                    scaled = [n * SCALE for n in nums]
                    tex_name = tex.replace("GURGUR/", "GURGUR_")
                    if tex_name == "GURGUR_SKIP":
                        tex_name = "GURGUR_CONCRETE"
                    # Scale texture scale by SCALE too
                    parts = rest.strip().split()
                    if len(parts) >= 13:
                        parts[-2] = fmt(float(parts[-2]) * SCALE)
                        parts[-1] = fmt(float(parts[-1]) * SCALE)
                        rest_out = " " + " ".join(parts)
                    else:
                        rest_out = rest
                    cur_brush.append(
                        f"( {fmt(scaled[0])} {fmt(scaled[1])} {fmt(scaled[2])} ) "
                        f"( {fmt(scaled[3])} {fmt(scaled[4])} {fmt(scaled[5])} ) "
                        f"( {fmt(scaled[6])} {fmt(scaled[7])} {fmt(scaled[8])} ) "
                        f"{tex_name}{rest_out}"
                    )

    # Add a sealed outer concrete/stone skybox shell around the scaled Gurgur courtyard
    # Original bounds approx [-384..384, -400..384, 0..448] -> scaled [-576..576, -600..576, 0..672]
    shell = [
        box_brush(-640, -640, -32, 640, 640, 0, "GURGUR_CONCRETE"),
        box_brush(-640, -640, 704, 640, 640, 736, "GURGUR_STONE"),
        box_brush(-640, -640, 0, -608, 640, 704, "GURGUR_CONCRETE"),
        box_brush(608, -640, 0, 640, 640, 704, "GURGUR_CONCRETE"),
        box_brush(-640, -640, 0, 640, -608, 704, "GURGUR_CONCRETE"),
        box_brush(-640, 608, 0, 640, 640, 704, "GURGUR_CONCRETE"),
    ]

    # Place spawn inside the real Gurgur courtyard (matching original (0, 240, 4) * 1.5 -> (0, 360, 48))
    entities = [
        '{\n"classname" "info_player_start"\n"origin" "0 360 64"\n"angle" "270"\n}',
        '{\n"classname" "light"\n"origin" "0 0 560"\n"_light" "225 245 232 1100"\n"delay" "2"\n}',
        '{\n"classname" "light"\n"origin" "-320 -320 420"\n"_light" "255 232 195 850"\n"delay" "2"\n}',
        '{\n"classname" "light"\n"origin" "320 -320 420"\n"_light" "255 232 195 850"\n"delay" "2"\n}',
        '{\n"classname" "light"\n"origin" "-320 320 420"\n"_light" "205 240 225 850"\n"delay" "2"\n}',
        '{\n"classname" "light"\n"origin" "320 320 420"\n"_light" "205 240 225 850"\n"delay" "2"\n}',
        '{\n"classname" "light"\n"origin" "0 360 200"\n"_light" "255 240 210 600"\n"delay" "2"\n}',
    ]

    out_map = "\n".join([
        "// Game: World Systems Garden (from Gurgur)",
        "// Format: Valve",
        "{",
        '"classname" "worldspawn"',
        '"mapversion" "220"',
        '"message" "Systems Garden"',
        '"wad" "systems-garden.wad"',
        '"_minlight" "38"',
        '"_minlight_color" "200 230 215"',
        *worldspawn_brushes,
        *shell,
        "}",
        *entities,
    ]) + "\n"

    (HERE / "systems-garden-bsp.map").write_text(out_map, encoding="utf-8")
    print(f"Converted {len(worldspawn_brushes)} real Gurgur brushes and extracted {len(func_physics_boxes)} func_physics boxes")

    # Emit extracted real Gurgur box positions into apps/world/shared/gurgur-props-data.ts
    props_ts_lines = [
        'import type { WorldPropState } from "./props.ts";',
        "",
        "export const SYSTEMS_GARDEN_PROPS: readonly WorldPropState[] = [",
        "  {",
        '    id: "garden-filter-main",',
        '    kind: "garden-filter",',
        "    x: 0,",
        "    y: 0.72,",
        "    z: 0,",
        "    yaw: 0,",
        "    halfSize: 0.24,",
        "  },",
    ]
    for idx, (wx, wy, wz, half_m, _mat) in enumerate(func_physics_boxes[:18]):
        props_ts_lines.extend([
            "  {",
            f'    id: "garden-box-{idx + 1}",',
            '    kind: "crate",',
            f"    x: {wx:.3f},",
            f"    y: {max(half_m, wy):.3f},",
            f"    z: {wz:.3f},",
            "    yaw: 0,",
            f"    halfSize: {half_m:.3f},",
            "  },",
        ])
    props_ts_lines.append("];\n")
    (HERE.parent / "shared" / "gurgur-props-data.ts").write_text("\n".join(props_ts_lines), encoding="utf-8")


if __name__ == "__main__":
    build_wad()
    convert_gurgur_map()
