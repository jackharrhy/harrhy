import { expect, test } from "vitest";
import {
  AudioRing,
  READ,
  WRITE,
  READY,
  ACTIVE,
  DRAINING,
  DRY,
  HEADER,
} from "../src/audio-chip.ts";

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
