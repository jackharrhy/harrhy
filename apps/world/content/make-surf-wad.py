#!/usr/bin/env python3
"""Pack Footbag Source-style dev textures into GoldSrc WAD3 (surf.wad)."""
from pathlib import Path
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
FOOTBAG_DEV = Path.home() / "repos" / "personal" / "footbag" / "mapping" / "textures" / "dev"
SIZE = 128

TEXTURES = {
    "DEV_DARK_1": "dev_dark_1.png",
    "DEV_DARK_2": "dev_dark_2.png",
    "DEV_LIGHT_1": "dev_light_1.png",
    "DEV_LIGHT_2": "dev_light_2.png",
    "DEV_ORANGE_1": "dev_orange_1.png",
    "DEV_ORANGE_2": "dev_orange_2.png",
    "DEV_GREEN_1": "dev_green_1.png",
    "DEV_PURPLE_1": "dev_purple_1.png",
    "DEV_RED_1": "dev_red_1.png",
}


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
    if width != SIZE or abs(height) != SIZE or bpp not in (24, 32):
        raise ValueError(f"Unexpected BMP layout {width}x{height}@{bpp} for {png_path}")
    bytes_per_px = bpp // 8
    stride = ((SIZE * bytes_per_px + 3) // 4) * 4
    rows = range(SIZE - 1, -1, -1) if height > 0 else range(SIZE)
    pixels: list[tuple[int, int, int]] = []
    for y in rows:
        row_start = pixel_offset + y * stride
        for x in range(SIZE):
            off = row_start + x * bytes_per_px
            b, g, r = raw[off], raw[off + 1], raw[off + 2]
            # Quantize gently to 5-bit per channel so palette stays well under 256 colors
            pixels.append(((r // 8) * 8, (g // 8) * 8, (b // 8) * 8))
    return pixels


def pack_wad3_lump(name: bytes, pixels: list[tuple[int, int, int]]) -> bytes:
    # Build up to 256-color palette (most dev grid textures have < 64 quantized colors)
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


def main() -> None:
    body = bytearray()
    directory = bytearray()
    for tex_name, filename in TEXTURES.items():
        src = FOOTBAG_DEV / filename
        if not src.exists():
            raise FileNotFoundError(f"Missing Footbag dev texture: {src}")
        pixels = load_rgb_128(src)
        encoded = tex_name.encode("ascii")
        lump = pack_wad3_lump(encoded, pixels)
        directory.extend(struct.pack("<IIIBBH16s", 12 + len(body), len(lump), len(lump), 0x43, 0, 0, encoded))
        body.extend(lump)
    out = HERE / "surf.wad"
    out.write_bytes(struct.pack("<4sII", b"WAD3", len(TEXTURES), 12 + len(body)) + body + directory)
    print(f"Built {out.name} ({len(TEXTURES)} Footbag dev textures, {out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
