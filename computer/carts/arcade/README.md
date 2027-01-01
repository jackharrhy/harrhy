# Chomp

Two players take turns at one shared cookie. Pick a square to eat it and
every square below and to its right. The player who takes P loses. Press
Again to reset. Either participant can play the current turn.

## Provenance

[Peter Sessions wrote the BASIC version](https://github.com/coding-horror/basic-computer-games/tree/68cfd1c75127bd5bef2ae5a22173fc25a12bcf58/26_Chomp).
This Lua cartridge translates [Trevor Hobson's Python version](https://github.com/coding-horror/basic-computer-games/blob/68cfd1c75127bd5bef2ae5a22173fc25a12bcf58/26_Chomp/python/chomp.py)
from the public-domain BASIC Computer Games project.
The [unchanged Python source and upstream license](../../tools/verify/lua/reference)
are verification inputs only.

The cabinet chooses two players and the example 5 × 7 cookie at startup.
The terminal version also asks for the number of players and dimensions.
The Lua port keeps the numbered rows, columns, P and asterisk marks. A
pointer replaces typed coordinates and highlights the prospective bite.
An empty square leaves the turn unchanged. The original prints a warning.

The board passed to `chomp` corresponds to Hobson's `Canvas._buffer`.
Each legal bite removes a suffix from every affected row. The shared
`cookie` control packs the five suffix lengths in three bits each, top
row first from the low bit. Bit 15 selects the player. Bit 16 marks a
loss. A zero control starts a new game.

## Running and verifying

Follow the [Workshop instructions](../../sdk/lua/README.md#workshop-fixture).
The fixture imports The Base Mesh's CC0 Arcade Machine 01 with the World
model cooker. The glass submesh keeps its original tilt. It samples the
image published by Chomp at the Workshop's East throw terminal. Aim at the
glass and press E. The camera aligns to its UV axes, so clicks go straight
to Chomp. Escape returns to the room. The joysticks and buttons are decorative.

`node tools/verify/lua/sdk.mjs` runs the original Python Canvas over every
reachable nonterminal board. It compares the Lua WebAssembly callback
against those results for every square and both turn flags. Room tests
check visible cookies separately from the replicated integers.
