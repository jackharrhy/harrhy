"""Compile the recovered Starworks fixture into two formation tables."""

import json, sys
from pathlib import Path
from starworks.roster import (
    CAPTAIN_BRAND_IDS,
    CHARACTER_GAME_IDS,
    FIELDING_POSITION_IDS,
    PLAYABLE_CHARACTER_COUNT,
)


def compile_match(match):
    if match["stadium"] != "mario-stadium":
        raise ValueError("Menu replay requires Mario Stadium")
    assigned = set()
    for side in ("away", "home"):
        team = match[side]
        order = team["battingOrder"]
        positions = {v: FIELDING_POSITION_IDS[k] for k, v in team["fielding"].items()}
        if (
            len(order) != 9
            or set(order) != set(positions)
            or set(positions.values()) != set(range(9))
            or team["captain"] not in order
        ):
            raise ValueError(side)
        row = [CAPTAIN_BRAND_IDS[team["captain"]]]
        for name in order:
            i = CHARACTER_GAME_IDS[name]
            if i >= PLAYABLE_CHARACTER_COUNT or i in assigned:
                raise ValueError(name)
            assigned.add(i)
            row.extend([i, positions[name]])
        yield row


if __name__ == "__main__":
    for row in compile_match(json.loads(Path(sys.argv[1]).read_text())):
        print(*row)
