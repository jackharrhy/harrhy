"""Freeze only requested axis coordinates before the normal Odin outline bake."""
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
