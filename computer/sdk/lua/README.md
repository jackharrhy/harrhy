# Lua cartridges

A game is a Lua module returning two functions. A drawing-only program can omit
`press`. [Chomp](../../carts/arcade/README.md) is a complete example.

```lua
local g = cj.graphics
return {
    press = function(value) return 1 - value end,
    draw = function(value, time)
        g.rect(0, 0, 480, 270, 0x181629)
        g.circle(240, 135 + 30 * math.sin(time), 18,
                 value == 0 and 0xffce63 or 0x67d1f7)
    end
}
```

Use the [arcade manifest](../../carts/arcade/cart.kv3) and its thin Odin
entry point. Name the shared field in `luacart.start`. The `guest.lua`
feature links the VM into the guest. Drawing runs in logical 480×270 pixels
and uses the existing display command format and Spleen font resource.
See the [example programs](examples) for the clock, ball, poster, switches,
mixer and scope. These are small API exercises. The mixer and scope run
against the compiled processors in the verification harness.

The room distributes one unsigned 32-bit control value. In Chomp it
encodes five row lengths, the current player and the loss flag. Each player
renders locally. Hover and time are local, and a late join reads the current
control. Simultaneous writes contend for one field. The authority validates
the generic control type, with puzzle rules currently in the cartridge.
A trusted game requiring competitive scoring needs authority-side rules.

The native VM rejects failed calls. A script error traps the portable guest,
so a failed replacement needs an isolated instance. Each VM allows 1 MiB
of Lua allocations and about 200,000 instructions per callback batch.
The display adapter holds 2,048 commands. One disc expands to horizontal
spans. The interpreter is compiled into each opting-in Wasm binary.

## API sources

Edit [the library fdoc](../../spec/lua.fdoc), then run
`node sdk/lua/generate.ts` from computer. It produces the C registration
tables and typed argument wrappers in `api.gen.h` and the LuaLS declarations
in `cj.gen.lua`. Keep this library separate from system call numbering.
The [Karl2D API](https://github.com/karl-zylinski/karl2d/blob/2d3e1cda5c1b47ce9029cc388477f523dc9ab6cd/karl2d.doc.odin)
informed explicit primitive colours and separate pressed and held queries.
[LÖVE](https://love2d.org/wiki/love.draw) informed the callback approach.
No compatibility layer is required by the game.

## Workshop fixture

Use the normal ComputerJack dependencies and set WASI_SDK_PATH if the WASI
SDK is outside target/wasi-sdk. Run from computer with Python 3.10+ and curl.
The first fixture build downloads the CC0 cabinet into target/arcade/sources.
For an offline build place arcade_machine_01.zip there beforehand. The
importer checks the OBJ digest before assigning finishes.

```sh
node tools/verify/lua/fixture.ts
node build.ts native target/glass target/arcade/game
node tools/verify/lua/play.mjs
```

Press E at the cabinet. Take turns clicking squares and avoid the red P.
The physical controls are decorative. The fixture creates a disposable copy
of World under target so the regular Workshop still starts empty. The launcher
runs its own authority until you exit.

The cart publishes an ordinary image. A model in the map selects a named
submesh and source. Add the workspace actuator when that face should accept
focus and pointer input.

```kv3
image = { material = "glass" source = "output/East throw" }
actuator = { kind = "workspace" canvas = "arcade" layout_height = 800 }
```

The renderer can also sample `mnt/display/main` for the full desktop or
`image:video` for a declared image pin named video. The source resolves
locally. Only the cookie control travels through the room document. A
focused panel needs a planar, rectangular UV island covering the unit
square. Aim uses the indexed triangles. The camera frames the panel along
its UV axes and Stitch sends normalized input to the publishing pane.

```sh
node tools/verify/lua/room.ts
node tools/verify/lua/browser.mjs target/glass/native/player --mixed
node tools/verify/lua/browser.mjs
node tools/build/dsp.mjs carts/sum carts/oscilloscope
node tools/verify/lua/sdk.mjs
node tools/verify/stitch/run.ts
node tools/verify/spec/run.ts
```

The SDK benchmark reports command count and median/p95 microseconds per draw
for 21 batches of 250 frames, native then Node Wasm. It excludes presentation.
For the historical integer loop comparison set LUA and LUAU to the corresponding
CLI paths and run `node tools/verify/lua/languages.ts`. The historical VM comes
from Git into target only. The repeated executions include process startup.

## Experiment results

On one Apple Silicon development machine, the socket test reproduced a
native click in Chrome, the browser reply on the native display and the
same accepted board on a fresh browser connection. The two-native test
also checks all 35 cookie squares in captured pixels. Assert state after an
observed frame, since one client's frame number says nothing about the
other's progress. These tests cover ordered turns on one machine.

| Workload       | Commands | Native µs median / p95 | Node Wasm µs median / p95 |
| -------------- | -------: | ---------------------: | ------------------------: |
| Chomp          |      197 |            6.85 / 6.93 |             13.33 / 14.52 |
| 50 game states |    9,850 |        341.40 / 358.00 |           685.47 / 726.75 |
| Switches       |       24 |            0.80 / 0.82 |               1.30 / 1.36 |
| Mixer          |        7 |            0.53 / 0.58 |               0.71 / 0.83 |
| Scope          |      160 |            8.69 / 9.29 |             19.50 / 19.62 |
| Clock          |      298 |            2.00 / 2.05 |               3.15 / 3.23 |
| Poster         |      221 |            2.32 / 2.41 |               3.98 / 4.01 |
| Ball           |       59 |            0.49 / 0.49 |               0.54 / 0.58 |

The 50-state run shares a compiled module and reuses command storage.
It excludes the memory and presentation costs of 50 independent carts.
The separate audio probe fed the compiled mixer and monitor kernels
8,192 stereo frames. Monitor output matched the input and its trace changed
Lua drawing commands. The audio UI examples remain harness fixtures.

The offline integer loop ran 50 passes of 100,000 updates with the same
checksum in each VM. Medians including process startup were 25.38 ms in
Lua 5.5.1, 38.32 ms in Luau 658989e5 and 127.82 ms in the historical
Janet shim. These numbers apply only to this loop and CLI configuration.

All nine cooked World assets matched the prior generators byte for byte.
The baseline Workshop had 50,380 triangles and its cooked room SHA-256 was
`0075170a682e81e644551189b366ea6abab35fe56e98edbf2de4b9a6e39db20e`.
The cabinet fixture has 53,900 triangles.
