# Limbo programs and services

`client.b` compiles to one Dis program. It opens the same document twice,
commits an edit, observes a conflicting edit, rereads the document and
retries without losing either change. It verifies the bytes and clock.
`portable.mjs` connects the program to fresh Go, Odin and Limbo services
over private pipes. Infernode runs the program in each case. The relay
checks the program digest, completion, exact wire transcripts and status
of all 15 operations. These fixtures use the same handle numbering.
Other implementations may assign different opaque handles.

`documents.b` implements the seven operations in `stream.fdoc`. The original
service was developed from the manual and public declarations alone.
The later comparison and guest extensions were checked against the other
implementations. The only imported Limbo module is `sys.m`.

One child process serves one ordered stream. The request loop serializes
all operations on all eight open slots. Each live cursor refers to a
shared document, remembers its own last observed revision, and has an
independent grant and monotonically assigned handle. A write can change
notes and clock in the same turn. The second of two replacements based
on the same old revision fails even if its bytes equal the new contents.
Clock reads and edits of notes share no mutable buffers with the client.

The launcher starts the Limbo module directly with the emulator's
`-d` option to avoid a console keyboard reader. The module opens the
raw Inferno host pipe devices `#c/hoststdin` and `#c/hoststdout`.
The runtime root contains the two compiled Dis modules. There is no
network listener, shell startup, user path lookup or persistence. Keep
this on a private pipe. The emulator is trusted and provides no sandbox for hostile input.

## Reproduction on Apple Silicon

Start in the directory containing this README, with the macOS developer
tools, Git, Python 3, pkg-config, SDL3 and Opus available. The recorded
build used Apple clang 21, SDL 3.4.22 and Opus 1.6.1. The upstream
headless build still links the audio libraries for its device drivers.
Choose an empty location for the checkout.

```sh
mkdir -p ../toolchain
export INFERNODE_ROOT="$(cd ../toolchain && pwd)/infernode"
git clone https://github.com/infernode-os/infernode.git "$INFERNODE_ROOT"
git -C "$INFERNODE_ROOT" checkout --detach 0ac6568cbb6fd3c3d74f467e0f55e8de441d3238
(cd "$INFERNODE_ROOT" && ./build-macos-headless.sh)
./build.sh
python3 test.py
python3 boundaries.py
printf '\001\000\000\000\001' | ./serve | xxd
```

If the [InferNode source tree](https://github.com/infernode-os/infernode/tree/0ac6568cbb6fd3c3d74f467e0f55e8de441d3238)
is already built, set `INFERNODE_ROOT` to its absolute path and start at
`./build.sh`. It defaults to `../toolchain/infernode`. The launcher
`./serve` needs no arguments. Give its absolute path to an independent
stdio conformance client. The first two bytes of the list reply are
`16 00`, followed by six zero bytes, then `clock\nhello\nnotes\n`.
Keep `runtime/` local. Bytecode is tied to the compiler and VM build.

## Comparison with the other hosts

After the normal guest build prerequisites in [the manual](../../../../spec/README.md),
run these from `computer/` with `INFERNODE_ROOT` exported.

```sh
DIS_JIT=1 node tools/verify/spec/profiles.mjs --limbo
DIS_JIT=0 node tools/verify/spec/compare.ts --limbo --bench
DIS_JIT=1 node tools/verify/spec/compare.ts --limbo --bench
```

The profile runner rebuilds both modules. It writes `target/probe/profiles.json`
and `target/probe/portable.json`. To repeat just the program test against
those builds use `node tools/verify/spec/limbo/portable.mjs`. Each sample
times 14 follow-up exchanges after the first reply, including client work,
service work, process scheduling and the Node pipe relay.

The service defaults to the interpreter. `DIS_JIT=1` requests native
compilation in Infernode. Only this Mac toolchain has been exercised.
`--probe` adds the comparison operations. `--measure` replays the same
requests in memory, reading microseconds from `#c/time` around whole
batches. Startup and pipes are excluded. Each benchmark replaces
`target/probe/timing.json`. Preserve it before changing modes.

`--guest` is a private protocol for the test supervisor. Limbo constructs
tick input, tracks actor-specific handles and grants, processes resource
calls, and checks command framing. The Go supervisor schedules events,
runs the unchanged Wasm guests in wazero and invokes the shared validation
firmware. Only the combined result gets credit for guest traces that match
the native oracle. This exercises fixture resources, without a World
renderer or general-purpose cartridge loader in Limbo.

## Private checks

`test.py` launches the real bytecode and speaks the wire protocol using
only Python's standard library. The tests cover exact names and
rights, malformed arguments, short and invalid framing, full 4096-byte
binary content, simultaneous editors submitting stale saves, independent
observations, revision increments past 255, and capacity and stale opens. A separate guest check
exercises turn ordering, malformed submissions, private handles and
partial uploads discarded when a turn ends.

`boundaries.py` builds four temporary copies with only the initial
counter values changed. It checks unsigned handle and revision values
crossing their sign bit and reaching exhaustion. At the last revision,
identical saves must succeed, and attempted changes must leave both
documents untouched. No test switch exists in the actual service.

## Orbit in Stitch

[Orbit](orbit.b) draws an animated XY plot. Click a ratio to change
the two frequencies. The complete program, including input handling,
geometry, lettering and vector encoding, is Limbo. At build time
[vector-header.c](vector-header.c) uses the SDK codec to emit the FGS1
type descriptors, sheet directory and a unit rectangle as Limbo constants.
The compiled Dis file carries those constants. No guest C code runs.

This is an experiment with a trusted local Dis VM. Run the
[Wasm composition check](../../../../spec/README.md#stitch-composition)
first. Set `INFERNODE_ROOT` to the tree above with `sys.m` and `math.m`,
then from `computer/` on macOS run

```sh
sh tools/verify/spec/stitch/mac.sh dis
CJ_COMPARE_DIS=1 node tools/verify/spec/stitch/orbit/bench.mjs target/probe/pane target/probe/dis-check target/probe/pane/orbit.wasm
```

The optional child runs in Infernode with the JIT requested. The parent
is still `stitch.wasm`. The comparison requires the same input and command
traces and GPU captures as the Wasm child. Dis supplies no profile credit.
