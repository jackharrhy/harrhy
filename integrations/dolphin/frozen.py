"""Translate a locally authorized Harrhy league snapshot into a match fixture.

Only reads frozen batting orders. Team A/B has no home/away semantics in the
league schema, so the caller selects the home team and supplies the mapping
from season player IDs to console roster names.
"""

import argparse
import json
from pathlib import Path
from lineup import compile_match


def frozen(snapshot, match_id, home_id, characters):
    def one(rows, identifier):
        matches = [r for r in rows if r["id"] == identifier]
        if len(matches) != 1:
            raise ValueError(f"Missing or ambiguous record {identifier}")
        return matches[0]

    match = one(snapshot["matches"], match_id)
    if match["state"] != "live":
        raise ValueError("Match has no active frozen lineup")
    teams = {match["team_a_id"], match["team_b_id"]}
    if len(teams) != 2 or home_id not in teams:
        raise ValueError("Invalid home team")
    orders = [r for r in snapshot["matchBattingOrders"] if r["match_id"] == match_id]
    if len(orders) != 18:
        raise ValueError("Expected 18 frozen starters")
    result = {"stadium": "mario-stadium", "match_id": match_id}
    for side, team_id in [("home", home_id), ("away", next(iter(teams - {home_id})))]:
        team = one(snapshot["teams"], team_id)
        rows = sorted((r for r in orders if r["team_id"] == team_id),
                      key=lambda r: r["batting_order"])
        if [r["batting_order"] for r in rows] != list(range(1, 10)):
            raise ValueError("Invalid frozen batting order")
        if any(r["is_starred"] != 0 for r in rows):
            raise ValueError("Starred players need a supported rules adapter")
        ids = [r["player_id"] for r in rows]
        if team["captain_id"] not in ids:
            raise ValueError("Expected the captain in the starting lineup")
        names = [characters[str(i)] for i in ids]
        result[side] = {
            "captain": characters[str(team["captain_id"])],
            "battingOrder": names,
            "fielding": {r["fielding_position"]: name for r, name in zip(rows,names)},
        }
    list(compile_match(result))
    return result


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("league", type=Path)
    args.add_argument("characters", type=Path)
    args.add_argument("--match", type=int, required=True)
    args.add_argument("--home", type=int, required=True)
    a = args.parse_args()
    print(json.dumps(frozen(json.loads(a.league.read_text()), a.match, a.home,
                            json.loads(a.characters.read_text()))))
