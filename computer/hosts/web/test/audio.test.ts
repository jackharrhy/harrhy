import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  AudioChip,
  AudioRing,
  READ,
  WRITE,
  READY,
  ACTIVE,
  DRAINING,
  DRY,
  HEADER,
} from "../src/audio-chip.ts";

const module = (file: string) =>
  new WebAssembly.Module(Uint8Array.from(readFileSync(file)));

test("two Pattern chains share a mixer heap but keep independent gain and sample state", () => {
  const chip = module("chip.wasm");
  const pattern = module("../../carts/sequencer/dsp.wasm");
  const mixer = module("../../carts/sum/dsp.wasm");
  const bank = readFileSync("../../shared/song/fixture.fsng");
  const asset = new Uint8Array(72 + bank.length);
  asset.set(new TextEncoder().encode("FGS1"));
  asset.set(bank, 72);

  function graph(pair: boolean) {
    const audio = new AudioChip();
    audio.install({ type: "chip", module: chip }, 8);
    // Listen only to B. The gain ramp on A must never reach B's output.
    const nodes = [
      [0, 1, 0, 0, 0, 256, 0, 0, 0, 0],
      [1, 1, 0, 1, 0, 256, 0, 0, 0, 0],
      [2, 1, 0, 2, 0, 256, 0, 0, 0, 0],
      [3, 1, 0, 3, 1, 256, 100, 0, 0, 0],
    ];
    function publish(gain: number) {
      nodes[1][6] = gain;
      const start = pair ? 0 : 2;
      const patch = {
        type: "patch" as const,
        nodes: new Uint32Array(nodes.slice(start).flat()),
        links: new Uint32Array([0, 3, 1, 0, 2, 3, 3, 0].slice(start * 2)),
        modules: [pattern, mixer, pattern, mixer].slice(start),
        assets: [asset, undefined, asset, undefined].slice(start),
      };
      expect(audio.install(structuredClone(patch))).toBe(true);
    }
    publish(0);
    return { audio, publish };
  }
  const pair = graph(true),
    solo = graph(false);
  const heaps = new Map(
    [...pair.audio.handles.values()].map((h) => [h.port, h.memory]),
  );
  expect(heaps.size).toBe(4);
  expect(heaps.get(0)).not.toBe(heaps.get(2));
  expect(heaps.get(1)).toBe(heaps.get(3));
  expect(pair.audio.chip!.lanes()).toBe(1);
  let audible = false;
  for (let i = 0; i < 16; i++) {
    if (i === 8) pair.publish(100);
    pair.audio.chip!.pull_at(128, 0);
    solo.audio.chip!.pull_at(128, 0);
    audible ||= solo.audio.samples!.some((x) => x !== 0);
    expect(pair.audio.samples).toEqual(solo.audio.samples);
  }
  expect(audible).toBe(true);
});

test("worklet preserves other sources through startup, wrap and a short read", () => {
  const ring = new AudioRing(new SharedArrayBuffer(4 * (HEADER + 8)));
  const left = new Float32Array(3).fill(0.25);
  const right = new Float32Array(3);
  ring.mix(left, right);
  expect(ring.cursor[DRY]).toBe(0);
  ring.cursor[READ] = -1;
  ring.cursor[WRITE] = 1;
  ring.cursor[READY] = 1;
  ring.samples.set([0.5, -0.5], 6);
  ring.samples.set([1, 0.25]);
  ring.mix(left, right);
  expect(Array.from(left)).toEqual([0.75, 1, 0.25]);
  expect(Array.from(right)).toEqual([-0.5, 0.25, 0]);
  expect(ring.cursor[READ]).toBe(1);
  expect(ring.cursor[DRY]).toBe(1);
  ring.mix(left, null);
  expect(ring.cursor[READ]).toBe(1);
  expect(ring.cursor[DRY]).toBe(4);
});

test("standby drains every last sample and a resumed short read is still counted", () => {
  const ring = new AudioRing(new SharedArrayBuffer(4 * (HEADER + 8)));
  const left = new Float32Array(2);
  ring.samples.set([0.25, 0.5]);
  ring.cursor[WRITE] = 1;
  ring.cursor[READY] = DRAINING;
  ring.mix(left, null);
  ring.mix(left, null);
  expect(Array.from(left)).toEqual([0.25, 0]);
  expect(ring.cursor[READ]).toBe(1);
  expect(ring.cursor[DRY]).toBe(0);
  ring.cursor[READY] = ACTIVE;
  ring.mix(left, null);
  expect(ring.cursor[DRY]).toBe(2);
});

test("a sampler follows its mapping cable without restarting the sequencer", () => {
  const audio = new AudioChip();
  audio.install({ type: "chip", module: module("chip.wasm") }, 1);
  const modules = ["instrument", "sampler", "sequencer", "sum"].map((id) =>
    module("../../carts/" + id + "/dsp.wasm"),
  );
  const bank = readFileSync("../../shared/song/fixture.fsng");
  const asset = new Uint8Array(72 + bank.length);
  asset.set(new TextEncoder().encode("FGS1"));
  asset.set(bank, 72);
  const nodes = new Uint32Array([
    0,
    1,
    0,
    1,
    0,
    256,
    0,
    0,
    0,
    0,
    1,
    1,
    0,
    1,
    0,
    0x08000100,
    50 << 16,
    0,
    0,
    0,
    2,
    1,
    0,
    1,
    0,
    0x30000102,
    0,
    0,
    0,
    0,
    3,
    1,
    0,
    1,
    1,
    256,
    100,
    0,
    0,
    0,
  ]);
  function patch(connected: boolean, tap = false) {
    const links = new Uint32Array(
      [0, 0, 1, 0, 1, 0, 2, 2, tap ? 1 : 2, tap ? 1 : 3, 3, 0].slice(
        connected ? 0 : 4,
      ),
    );
    expect(
      audio.install({
        type: "patch",
        nodes,
        links,
        modules,
        assets: [undefined, undefined, asset, undefined],
      }),
    ).toBe(true);
    // Reconnecting a map affects the next note. A cut tail stays cut.
    for (let i = 0; i < 500; i++) {
      audio.chip!.pull_at(128, 0);
      if (connected && audio.samples!.some((x) => x !== 0)) return true;
      if (!connected && i >= 4)
        expect(audio.samples!.some((x) => x !== 0)).toBe(false);
    }
    return audio.samples!.some((x) => x !== 0);
  }
  expect(patch(true)).toBe(true);
  const running = [...audio.handles.values()].find((h) => h.port === 2);
  expect(patch(false)).toBe(false);
  expect(patch(true)).toBe(true);
  expect(patch(true, true)).toBe(true);
  expect(patch(false, true)).toBe(false);
  expect(patch(true, true)).toBe(true);
  expect([...audio.handles.values()].find((h) => h.port === 2)).toBe(running);
});
