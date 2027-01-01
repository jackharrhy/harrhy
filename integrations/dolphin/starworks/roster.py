from __future__ import annotations


EXECUTION_MODES = {"cpu-vs-cpu": 1}
STADIUM_IDS = {
    "mario-stadium": 0,
    "bowser-castle": 1,
    "wario-city": 2,
    "yoshi-park": 3,
    "peach-ice-garden": 4,
    "dk-jungle": 5,
    "luigis-mansion": 6,
    "daisy-cruiser": 7,
    "bowser-jr-playroom": 8,
}

FIELDING_POSITION_IDS = {
    "P": 0,
    "C": 1,
    "1B": 2,
    "2B": 3,
    "3B": 4,
    "SS": 5,
    "LF": 6,
    "CF": 7,
    "RF": 8,
}

# Clean-room symbolic names paired with the numeric roster order documented by
# MSS-AutoTeam. The generated rmbe01-character-NNN aliases preserve imported
# legacy catalogs without making their JSON format part of this protocol.
CHARACTER_IDS = (
    "mario",
    "luigi",
    "donkey-kong",
    "diddy-kong",
    "peach",
    "daisy",
    "yoshi",
    "baby-mario",
    "baby-luigi",
    "bowser",
    "wario",
    "waluigi",
    "green-koopa-troopa",
    "toad",
    "boo",
    "toadette",
    "red-shy-guy",
    "birdo",
    "monty-mole",
    "bowser-jr",
    "red-koopa-paratroopa",
    "blue-pianta",
    "red-pianta",
    "yellow-pianta",
    "blue-noki",
    "red-noki",
    "green-noki",
    "hammer-bro",
    "toadsworth",
    "blue-toad",
    "yellow-toad",
    "green-toad",
    "purple-toad",
    "blue-magikoopa",
    "red-magikoopa",
    "green-magikoopa",
    "yellow-magikoopa",
    "king-boo",
    "petey-piranha",
    "dixie-kong",
    "goomba",
    "paragoomba",
    "red-koopa-troopa",
    "green-koopa-paratroopa",
    "blue-shy-guy",
    "yellow-shy-guy",
    "green-shy-guy",
    "gray-shy-guy",
    "gray-dry-bones",
    "green-dry-bones",
    "dark-bones",
    "blue-dry-bones",
    "fire-bro",
    "boomerang-bro",
    "wiggler",
    "blooper",
    "funky-kong",
    "tiny-kong",
    "green-kritter",
    "blue-kritter",
    "red-kritter",
    "brown-kritter",
    "king-k-rool",
    "baby-peach",
    "baby-daisy",
    "baby-dk",
    "red-yoshi",
    "blue-yoshi",
    "yellow-yoshi",
    "light-blue-yoshi",
    "pink-yoshi",
    "unused-yoshi-2",
    "unused-yoshi",
    "unused-toad",
    "unused-pianta",
    "unused-kritter",
    "unused-koopa",
)

# Exact RMBE01 roster indices 0..70 are selectable built-in characters.
# MSS-AutoTeam's table continues through 76 because the DOL contains six
# unused records; those records are useful to preserve in the stat catalog but
# must never enter a live formation. Miis begin at 77 and are profile-local, so
# they require a separate station identity mapping rather than this table.
PLAYABLE_CHARACTER_COUNT = 71

CHARACTER_GAME_IDS = {
    **{character_id: index for index, character_id in enumerate(CHARACTER_IDS)},
    **{f"rmbe01-character-{index:03d}": index for index in range(len(CHARACTER_IDS))},
}
CHARACTER_GAME_IDS.update(
    {
        "green-yoshi": 6,
        "red-toad": 13,
        "shy-guy": 16,
        "dry-bones": 48,
        "koopa": 12,
        "koopa-troopa": 12,
        "koopa-paratroopa": 20,
        "pianta": 21,
        "noki": 24,
        "magikoopa": 33,
        "kritter": 58,
    }
)

CAPTAIN_BRAND_IDS = {
    character_id: brand_index
    for brand_index, character_id in enumerate(
        (
            "mario",
            "luigi",
            "donkey-kong",
            "diddy-kong",
            "peach",
            "daisy",
            "yoshi",
            "bowser",
            "wario",
            "waluigi",
            "birdo",
            "bowser-jr",
        )
    )
}
CAPTAIN_BRAND_IDS.update(
    {
        f"rmbe01-character-{CHARACTER_GAME_IDS[character_id]:03d}": brand_index
        for character_id, brand_index in tuple(CAPTAIN_BRAND_IDS.items())
    }
)
