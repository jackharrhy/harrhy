#!/usr/bin/env python3
"""Generate sealed Valve220 .map sources for World's GoldSrc BSP30 rooms."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
U = 60.0  # UNITS_PER_METRE


def bsp_xyz(wx: float, wy: float, wz: float) -> tuple[float, float, float]:
    """Convert World metres (wx, wy, wz) to GoldSrc BSP units (x, y, z)."""
    return (-wz * U, -wx * U, wy * U)


def fmt(n: float) -> str:
    if abs(n - round(n)) < 1e-4:
        return str(int(round(n)))
    return f"{n:.3f}".rstrip("0").rstrip(".")


def plane(p1, p2, p3, tex, u_axis, v_axis, su=1.0, sv=1.0) -> str:
    def pt(p):
        return f"( {fmt(p[0])} {fmt(p[1])} {fmt(p[2])} )"

    return (
        f"{pt(p1)} {pt(p2)} {pt(p3)} {tex} "
        f"[ {u_axis[0]} {u_axis[1]} {u_axis[2]} 0 ] "
        f"[ {v_axis[0]} {v_axis[1]} {v_axis[2]} 0 ] "
        f"0 {su:.6f} {sv:.6f}"
    )


def box_brush(
    x0: float,
    y0: float,
    z0: float,
    x1: float,
    y1: float,
    z1: float,
    tex: str,
    scale: float = 1.40625,
    comment: str = "",
) -> str:
    """Create an axis-aligned brush in GoldSrc BSP coordinates."""
    lo_x, hi_x = min(x0, x1), max(x0, x1)
    lo_y, hi_y = min(y0, y1), max(y0, y1)
    lo_z, hi_z = min(z0, z1), max(z0, z1)
    lines = []
    if comment:
        lines.append(f"// {comment}")
    lines.append("{")
    # Bottom (-Z)
    lines.append(
        plane((hi_x, hi_y, lo_z), (lo_x, lo_y, lo_z), (hi_x, lo_y, lo_z), tex, (0, -1, 0), (-1, 0, 0), scale, scale)
    )
    # Top (+Z)
    lines.append(
        plane((hi_x, hi_y, hi_z), (hi_x, lo_y, hi_z), (lo_x, lo_y, hi_z), tex, (0, -1, 0), (-1, 0, 0), scale, scale)
    )
    # +X
    lines.append(
        plane((hi_x, hi_y, lo_z), (hi_x, lo_y, lo_z), (hi_x, lo_y, hi_z), tex, (0, 1, 0), (0, 0, -1), scale, scale)
    )
    # -Y
    lines.append(
        plane((hi_x, lo_y, lo_z), (lo_x, lo_y, lo_z), (lo_x, lo_y, hi_z), tex, (1, 0, 0), (0, 0, -1), scale, scale)
    )
    # -X
    lines.append(
        plane((lo_x, lo_y, lo_z), (lo_x, hi_y, lo_z), (lo_x, hi_y, hi_z), tex, (0, -1, 0), (0, 0, -1), scale, scale)
    )
    # +Y
    lines.append(
        plane((lo_x, hi_y, lo_z), (hi_x, hi_y, lo_z), (hi_x, hi_y, hi_z), tex, (-1, 0, 0), (0, 0, -1), scale, scale)
    )
    lines.append("}")
    return "\n".join(lines)


def wbox(
    wx0: float,
    wy0: float,
    wz0: float,
    wx1: float,
    wy1: float,
    wz1: float,
    tex: str,
    scale: float = 1.40625,
    comment: str = "",
) -> str:
    p0 = bsp_xyz(wx0, wy0, wz0)
    p1 = bsp_xyz(wx1, wy1, wz1)
    return box_brush(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], tex, scale, comment)


def surf_ramp_brush(
    wx_center: float,
    half_width: float,
    wy_base: float,
    height: float,
    wz_start: float,
    wz_end: float,
    tex: str = "HALL_TRIM",
    scale: float = 1.2,
    comment: str = "Surf ramp",
) -> str:
    """Create a triangular prism surf ramp running along world Z (BSP X)."""
    x0, _, _ = bsp_xyz(0, 0, wz_start)
    x1, _, _ = bsp_xyz(0, 0, wz_end)
    lo_x, hi_x = min(x0, x1), max(x0, x1)
    _, y_left, _ = bsp_xyz(wx_center - half_width, 0, 0)
    _, y_right, _ = bsp_xyz(wx_center + half_width, 0, 0)
    lo_y, hi_y = min(y_left, y_right), max(y_left, y_right)
    mid_y = (lo_y + hi_y) / 2.0
    lo_z = wy_base * U
    hi_z = (wy_base + height) * U

    lines = [f"// {comment}", "{"]
    # Bottom (-Z)
    lines.append(
        plane((hi_x, hi_y, lo_z), (lo_x, lo_y, lo_z), (hi_x, lo_y, lo_z), tex, (0, -1, 0), (-1, 0, 0), scale, scale)
    )
    # Front end (+X)
    lines.append(
        plane((hi_x, hi_y, lo_z), (hi_x, lo_y, lo_z), (hi_x, mid_y, hi_z), tex, (0, 1, 0), (0, 0, -1), scale, scale)
    )
    # Back end (-X)
    lines.append(
        plane((lo_x, lo_y, lo_z), (lo_x, hi_y, lo_z), (lo_x, mid_y, hi_z), tex, (0, -1, 0), (0, 0, -1), scale, scale)
    )
    # Slope -Y side (normal points -Y, +Z)
    lines.append(
        plane((hi_x, lo_y, lo_z), (lo_x, lo_y, lo_z), (lo_x, mid_y, hi_z), tex, (1, 0, 0), (0, 0, -1), scale, scale)
    )
    # Slope +Y side (normal points +Y, +Z)
    lines.append(
        plane((lo_x, hi_y, lo_z), (hi_x, hi_y, lo_z), (hi_x, mid_y, hi_z), tex, (-1, 0, 0), (0, 0, -1), scale, scale)
    )
    lines.append("}")
    return "\n".join(lines)


def entity(classname: str, props: dict[str, str]) -> str:
    lines = ["{", f'"classname" "{classname}"']
    for k, v in props.items():
        lines.append(f'"{k}" "{v}"')
    lines.append("}")
    return "\n".join(lines)


def light_ent(wx: float, wy: float, wz: float, color: str = "255 228 186", intensity: int = 340) -> str:
    x, y, z = bsp_xyz(wx, wy, wz)
    return entity(
        "light",
        {
            "origin": f"{fmt(x)} {fmt(y)} {fmt(z)}",
            "_light": f"{color} {intensity}",
            "delay": "2",
        },
    )


def build_hall_map() -> str:
    """Expanded Pool Hall (14.4m x 14.46m) + connected Chess Lounge to the north."""
    brushes = []
    t = 0.3  # wall thickness in metres
    h = 5.4  # main hall height
    ch = 4.4  # chess lounge height

    # Main Pool Hall: wx in [-7.2, +7.2], wz in [-7.23, +7.23]
    # Chess Lounge:   wx in [-5.4, +5.4], wz in [-14.2, -7.23]
    # Floor (covers both rooms cleanly)
    brushes.append(wbox(-7.5, -t, -7.5, 7.5, 0, 7.53, "HALL_FLOOR", 1.875, "Pool Hall floor"))
    brushes.append(wbox(-5.7, -t, -14.5, 5.7, 0, -7.2, "HALL_FLOOR", 1.875, "Chess Lounge floor"))

    # Ceilings
    brushes.append(wbox(-7.5, h, -7.5, 7.5, h + t, 7.53, "HALL_CEILING", 1.40625, "Pool Hall ceiling"))
    brushes.append(wbox(-5.7, ch, -14.5, 5.7, ch + t, -7.2, "HALL_CEILING", 1.40625, "Chess Lounge ceiling"))

    # South wall (wz = +7.23)
    brushes.append(wbox(-7.5, 0, 7.23, 7.5, h, 7.53, "HALL_BRICK", 1.40625, "South wall"))
    brushes.append(wbox(-7.2, 0, 7.12, -1.1, 1.0, 7.23, "HALL_GREEN", 0.46875, "South wainscot W"))
    brushes.append(wbox(1.1, 0, 7.12, 7.2, 1.0, 7.23, "HALL_GREEN", 0.46875, "South wainscot E"))

    # West & East walls of Pool Hall (wx = -7.2 and +7.2)
    brushes.append(wbox(-7.5, 0, -7.5, -7.2, h, 7.53, "HALL_BRICK", 1.40625, "West wall"))
    brushes.append(wbox(7.2, 0, -7.5, 7.5, h, 7.53, "HALL_BRICK", 1.40625, "East wall"))
    brushes.append(wbox(-7.2, 0, -7.23, -7.08, 1.0, 7.23, "HALL_GREEN", 0.46875, "West wainscot"))
    brushes.append(wbox(7.08, 0, -7.23, 7.2, 1.0, 7.23, "HALL_GREEN", 0.46875, "East wainscot"))

    # North wall of Pool Hall with wide archway into Chess Lounge (archway: wx in [-2.0, +2.0], wy in [0, 3.2])
    brushes.append(wbox(-7.5, 0, -7.53, -2.0, h, -7.23, "HALL_BRICK", 1.40625, "North wall W"))
    brushes.append(wbox(2.0, 0, -7.53, 7.5, h, -7.23, "HALL_BRICK", 1.40625, "North wall E"))
    brushes.append(wbox(-2.0, 3.2, -7.53, 2.0, h, -7.23, "HALL_BRICK", 1.40625, "North arch lintel"))
    brushes.append(wbox(-2.15, 0, -7.55, -1.95, 3.25, -7.18, "HALL_DARK", 0.5, "Arch jamb W"))
    brushes.append(wbox(1.95, 0, -7.55, 2.15, 3.25, -7.18, "HALL_DARK", 0.5, "Arch jamb E"))
    brushes.append(wbox(-2.15, 3.15, -7.55, 2.15, 3.35, -7.18, "HALL_DARK", 0.5, "Arch trim top"))

    # Chess Lounge outer walls (wx = -5.4, +5.4, wz = -14.2)
    brushes.append(wbox(-5.7, 0, -14.5, -5.4, ch, -7.2, "HALL_BRICK", 1.40625, "Chess W wall"))
    brushes.append(wbox(5.4, 0, -14.5, 5.7, ch, -7.2, "HALL_BRICK", 1.40625, "Chess E wall"))
    brushes.append(wbox(-5.7, 0, -14.5, 5.7, ch, -14.2, "HALL_BRICK", 1.40625, "Chess N wall"))
    brushes.append(wbox(-5.4, 0, -14.2, -5.28, 1.0, -7.53, "HALL_GREEN", 0.46875, "Chess wainscot W"))
    brushes.append(wbox(5.28, 0, -14.2, 5.4, 1.0, -7.53, "HALL_GREEN", 0.46875, "Chess wainscot E"))
    brushes.append(wbox(-5.4, 0, -14.2, 5.4, 1.0, -14.08, "HALL_GREEN", 0.46875, "Chess wainscot N"))

    # Decorative ceiling beams in Pool Hall
    for wz in (-3.6, 0.0, 3.6):
        brushes.append(wbox(-7.2, h - 0.35, wz - 0.14, 7.2, h, wz + 0.14, "HALL_DARK", 0.6, f"Beam z={wz}"))

    sx, sy, sz = bsp_xyz(0.0, 0.65, 4.2)
    entities = [
        entity("info_player_start", {"origin": f"{fmt(sx)} {fmt(sy)} {fmt(sz)}", "angle": "0"}),
        # Pool tables (spacious main hall)
        entity(
            "world_pool_table",
            {
                "id": "moss-table",
                "origin": f"{fmt(bsp_xyz(-2.7, 0, -0.8)[0])} {fmt(bsp_xyz(-2.7, 0, -0.8)[1])} {fmt(bsp_xyz(-2.7, 0, -0.8)[2])}",
                "angle": "0",
                "house_bot": "1",
            },
        ),
        entity(
            "world_pool_table",
            {
                "id": "hall-table",
                "origin": f"{fmt(bsp_xyz(2.7, 0, -0.8)[0])} {fmt(bsp_xyz(2.7, 0, -0.8)[1])} {fmt(bsp_xyz(2.7, 0, -0.8)[2])}",
                "angle": "0",
            },
        ),
        # Chess tables (in the dedicated Chess Lounge!)
        entity(
            "world_chess_table",
            {
                "id": "chess-table",
                "origin": f"{fmt(bsp_xyz(-2.2, 0, -10.8)[0])} {fmt(bsp_xyz(-2.2, 0, -10.8)[1])} {fmt(bsp_xyz(-2.2, 0, -10.8)[2])}",
                "angle": "0",
            },
        ),
        entity(
            "world_chess_table",
            {
                "id": "chess-bot-table",
                "origin": f"{fmt(bsp_xyz(2.2, 0, -10.8)[0])} {fmt(bsp_xyz(2.2, 0, -10.8)[1])} {fmt(bsp_xyz(2.2, 0, -10.8)[2])}",
                "angle": "0",
                "house_bot": "1",
            },
        ),
        # Warm lights in Pool Hall
        light_ent(-3.2, 4.3, -1.2, "255 224 176", 420),
        light_ent(3.2, 4.3, -1.2, "255 224 176", 420),
        light_ent(-3.2, 4.3, 3.6, "255 215 165", 340),
        light_ent(3.2, 4.3, 3.6, "255 215 165", 340),
        light_ent(0.0, 4.5, -5.2, "255 232 194", 360),
        # Warm lights in Chess Lounge
        light_ent(-2.1, 3.5, -10.8, "255 220 172", 380),
        light_ent(2.1, 3.5, -10.8, "255 220 172", 380),
        light_ent(0.0, 3.4, -8.5, "255 228 188", 260),
    ]

    worldspawn = [
        "// Game: World Hall",
        "// Format: Valve",
        "{",
        '"classname" "worldspawn"',
        '"mapversion" "220"',
        '"message" "Pool Hall"',
        '"wad" "hall.wad"',
        '"_minlight" "22"',
        '"_minlight_color" "255 182 128"',
        *brushes,
        "}",
    ]
    return "\n".join(worldspawn + [""] + entities) + "\n"


def build_systems_garden_map() -> str:
    """Unified GoldSrc BSP30 Systems Garden conservatory courtyard."""
    brushes = []
    t = 0.3
    h = 6.2
    # Main courtyard: wx in [-9.0, +9.0], wz in [-9.0, +9.0]
    brushes.append(wbox(-9.3, -t, -9.3, 9.3, 0, 9.3, "HALL_FLOOR", 1.875, "Garden floor"))
    brushes.append(wbox(-9.3, h, -9.3, 9.3, h + t, 9.3, "HALL_CEILING", 1.40625, "Garden ceiling"))
    # Outer walls
    brushes.append(wbox(-9.3, 0, -9.3, -9.0, h, 9.3, "HALL_GREEN", 1.2, "West wall"))
    brushes.append(wbox(9.0, 0, -9.3, 9.3, h, 9.3, "HALL_GREEN", 1.2, "East wall"))
    brushes.append(wbox(-9.3, 0, -9.3, 9.3, h, -9.0, "HALL_GREEN", 1.2, "North wall"))
    brushes.append(wbox(-9.3, 0, 9.0, 9.3, h, 9.3, "HALL_GREEN", 1.2, "South wall"))

    # Upper brick clerestory band
    brushes.append(wbox(-9.05, 3.4, -9.05, -8.92, h, 9.05, "HALL_BRICK", 1.4, "Clerestory W"))
    brushes.append(wbox(8.92, 3.4, -9.05, 9.05, h, 9.05, "HALL_BRICK", 1.4, "Clerestory E"))
    brushes.append(wbox(-9.05, 3.4, -9.05, 9.05, h, -8.92, "HALL_BRICK", 1.4, "Clerestory N"))
    brushes.append(wbox(-9.05, 3.4, 8.92, 9.05, h, 9.05, "HALL_BRICK", 1.4, "Clerestory S"))

    # Central stepped plinth for the Systems Garden filter & crates
    brushes.append(wbox(-2.4, 0, -2.4, 2.4, 0.25, 2.4, "HALL_TRIM", 1.0, "Central dais step 1"))
    brushes.append(wbox(-1.5, 0.25, -1.5, 1.5, 0.5, 1.5, "HALL_DARK", 1.0, "Central dais step 2"))

    # Four conservatory pillars around the courtyard
    for px in (-4.8, 4.8):
        for pz in (-4.8, 4.8):
            brushes.append(wbox(px - 0.35, 0, pz - 0.35, px + 0.35, h, pz + 0.35, "HALL_DARK", 0.8, f"Pillar {px},{pz}"))

    # Raised side benches / planters
    brushes.append(wbox(-8.6, 0, -3.2, -7.4, 0.55, 3.2, "HALL_TRIM", 0.9, "West bench"))
    brushes.append(wbox(7.4, 0, -3.2, 8.6, 0.55, 3.2, "HALL_TRIM", 0.9, "East bench"))
    brushes.append(wbox(-3.6, 0, -8.6, 3.6, 0.65, -7.2, "HALL_TRIM", 0.9, "North terrace"))

    sx, sy, sz = bsp_xyz(0.0, 0.65, 6.2)
    entities = [
        entity("info_player_start", {"origin": f"{fmt(sx)} {fmt(sy)} {fmt(sz)}", "angle": "0"}),
        # Cool sage + warm amber conservatory lighting
        light_ent(0.0, 5.2, 0.0, "205 245 220", 520),
        light_ent(-5.5, 4.6, -5.5, "255 224 176", 380),
        light_ent(5.5, 4.6, -5.5, "255 224 176", 380),
        light_ent(-5.5, 4.6, 5.5, "196 240 214", 360),
        light_ent(5.5, 4.6, 5.5, "196 240 214", 360),
    ]

    worldspawn = [
        "// Game: World Systems Garden",
        "// Format: Valve",
        "{",
        '"classname" "worldspawn"',
        '"mapversion" "220"',
        '"message" "Systems Garden"',
        '"wad" "hall.wad"',
        '"_minlight" "26"',
        '"_minlight_color" "185 225 205"',
        *brushes,
        "}",
    ]
    return "\n".join(worldspawn + [""] + entities) + "\n"


def build_surf_map() -> str:
    """Dedicated Source-esque Surf Arena using real Footbag dev grid textures."""
    brushes = []
    t = 0.4
    h = 14.0
    # Arena bounds: wx in [-10.0, +10.0], wz in [-28.0, +8.0], wy in [0, 14.0]
    brushes.append(wbox(-10.4, -t, -28.4, 10.4, 0, 8.4, "DEV_DARK_2", 1.0, "Arena floor"))
    brushes.append(wbox(-10.4, h, -28.4, 10.4, h + t, 8.4, "DEV_LIGHT_2", 1.0, "Arena ceiling"))
    brushes.append(wbox(-10.4, 0, -28.4, -10.0, h, 8.4, "DEV_DARK_1", 1.0, "West wall"))
    brushes.append(wbox(10.0, 0, -28.4, 10.4, h, 8.4, "DEV_DARK_1", 1.0, "East wall"))
    brushes.append(wbox(-10.4, 0, -28.4, 10.4, h, -28.0, "DEV_DARK_1", 1.0, "North wall"))
    brushes.append(wbox(-10.4, 0, 8.0, 10.4, h, 8.4, "DEV_DARK_1", 1.0, "South wall"))

    # Elevated start platform (wz in [+2.5, +8.0], wy = 4.2m) + side stairs back up from floor
    brushes.append(wbox(-5.0, 0, 2.5, 5.0, 4.2, 8.0, "DEV_LIGHT_1", 1.0, "Start deck"))
    for i in range(14):
        step_y = (i + 1) * 0.3
        step_z0 = -6.0 + i * 0.85
        step_z1 = step_z0 + 0.9
        brushes.append(wbox(7.2, 0, step_z0, 9.8, step_y, step_z1, "DEV_LIGHT_2", 1.0, f"Return stair {i}"))
    brushes.append(wbox(5.0, 3.9, 5.4, 9.8, 4.2, 8.0, "DEV_LIGHT_1", 1.0, "Return bridge"))

    # Three classic triangular Source surf ramps with Footbag dev orange/green/purple textures!
    brushes.append(surf_ramp_brush(-2.8, 2.6, 0.8, 3.4, 1.0, -7.5, "DEV_ORANGE_1", 1.0, "Surf ramp 1"))
    brushes.append(surf_ramp_brush(2.8, 2.6, 0.6, 3.2, -6.5, -15.5, "DEV_GREEN_1", 1.0, "Surf ramp 2"))
    brushes.append(surf_ramp_brush(-2.4, 2.8, 0.4, 3.0, -14.5, -22.5, "DEV_PURPLE_1", 1.0, "Surf ramp 3"))

    # Finish landing deck at north end
    brushes.append(wbox(-5.5, 0, -28.0, 5.5, 1.4, -23.5, "DEV_ORANGE_2", 1.0, "Finish deck"))

    sx, sy, sz = bsp_xyz(0.0, 4.85, 5.2)
    entities = [
        entity("info_player_start", {"origin": f"{fmt(sx)} {fmt(sy)} {fmt(sz)}", "angle": "0"}),
        light_ent(0.0, 7.5, 5.2, "255 248 235", 1050),
        light_ent(-2.8, 6.2, -3.2, "235 245 255", 1050),
        light_ent(2.8, 6.0, -11.0, "255 246 232", 1050),
        light_ent(-2.4, 5.8, -18.5, "235 245 255", 1050),
        light_ent(0.0, 5.6, -25.2, "255 248 230", 980),
        light_ent(8.2, 5.4, 0.0, "255 242 220", 780),
    ]

    worldspawn = [
        "// Game: World Surf Arena",
        "// Format: Valve",
        "{",
        '"classname" "worldspawn"',
        '"mapversion" "220"',
        '"message" "Surf Arena"',
        '"wad" "surf.wad"',
        '"_minlight" "58"',
        '"_minlight_color" "235 242 250"',
        *brushes,
        "}",
    ]
    return "\n".join(worldspawn + [""] + entities) + "\n"


if __name__ == "__main__":
    (HERE / "hall.map").write_text(build_hall_map(), encoding="utf-8")
    (HERE / "surf.map").write_text(build_surf_map(), encoding="utf-8")
    print("Generated hall.map and surf.map (systems-garden.map is built via build-gurgur-bsp.py)")
