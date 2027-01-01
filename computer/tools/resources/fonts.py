"""Bake static roles and topology-matched quadratic masters for live Slug faces."""
from struct import pack
from fontTools.pens.basePen import BasePen
from fontTools.varLib.models import piecewiseLinearMap
from pathlib import Path
from sys import argv
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

directory = Path(argv[1])
for request in argv[2:]:
    family, weight, optical = request.split("/")
    font = TTFont(Path("../packages/ui/src/fonts") / (family + ".woff2"))
    coords = {"wght": float(weight)}
    if optical:
        coords["opsz"] = float(optical)
    for axis in font["fvar"].axes:
        if not axis.minValue <= coords[axis.axisTag] <= axis.maxValue:
            raise ValueError(request)
    instantiateVariableFont(font, coords, inplace=True)
    font.flavor = None
    font.save(directory / (request.replace("/", "-") + ".ttf"))


class Pen(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.path = []

    def _moveTo(self, p):
        self.path.append((0, p))

    def _lineTo(self, p):
        self.path.append((1, p))

    def _qCurveToOne(self, p, end):
        self.path.append((2, p, end))

    def _closePath(self):
        self.path.append((3,))

    def _endPath(self):
        raise ValueError("open contour")


def masters(family, name, high, sizes):
    font = TTFont(Path("../packages/ui/src/fonts") / (family + ".woff2"))
    # Fail the bake if a future font adds intermediate tuple regions.
    for variations in font["gvar"].variations.values():
        for variation in variations:
            for axis, region in variation.axes.items():
                if axis not in ("wght", "opsz") or region not in (
                    (-1, -1, 0), (0, 1, 1)
                ):
                    raise ValueError((family, axis, region))
    sets = [font.getGlyphSet(location=dict(wght=w, **size))
            for size in sizes for w in (100, 400, high)]
    cmap = font.getBestCmap()
    ranges = [(32,126),(160,255),(0x2010,0x2027),(0x2030,0x203e),
              (0x2190,0x21ff),(0x2200,0x2265),(0x2300,0x23ff),
              (0x2500,0x257f),(0x25a0,0x25ff),(0xfffd,0xfffd)]
    codes = sorted(c for c in cmap if any(a <= c <= b for a,b in ranges))
    h = font["hhea"]
    with (directory / name).open("wb") as out:
        out.write(pack("<4s6I3f", b"FAX1", font["head"].unitsPerEm, len(codes),
                       len(sets), high, 14, 32, h.ascent, h.descent, h.lineGap))
        for key, low, default, top in (("wght",100,400,high), ("opsz",14,14,32)):
            mapping = font["avar"].segments.get(key, {})
            for value in range(low, top + 1):
                scale = default - low if value < default else top - default
                out.write(pack("<f", piecewiseLinearMap((value-default)/scale, mapping)))
        for c in codes:
            pens, widths = [], []
            for glyphs in sets:
                glyph = glyphs[cmap[c]]
                pen = Pen(glyphs)
                glyph.draw(pen)
                pens.append(pen.path)
                widths.append(glyph.width)
            out.write(pack("<II%df" % len(sets), c, len(pens[0]), *widths))
            for ops in zip(*pens, strict=True):
                if len({op[0] for op in ops}) != 1:
                    raise ValueError((c, "inconsistent contours"))
                out.write(bytes([ops[0][0]]))
                for points in zip(*(op[1:] for op in ops), strict=True):
                    for x,y in points:
                        out.write(pack("<hh", round(x*4), round(y*4)))


for face, family in (("inter", "InterVariable"), ("italic", "InterVariable-Italic")):
    masters(family, face, 900, [{"opsz": 14}, {"opsz": 32}])
masters("ibm-plex-mono-latin", "mono", 700, [{}])
