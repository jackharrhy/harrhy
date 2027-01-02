import { test, expect } from "vitest";
import { sessionCore } from "../src/session.ts";
import { openMovie, readRange, opusPacket } from "../src/movie.ts";
import { unpack, SIGNAL, FILTERED } from "../src/visual-stream.ts";
import {
  AudioPacket,
  liveEncoder,
  advanceDeadline,
  sampleCapture,
} from "../src/media.ts";

test("one mixer supplies independently clocked room cables", () => {
  const core = sessionCore();
  const ptr = core.wire_audio(1, 1);
  expect([...new Uint32Array(core.memory.buffer, ptr, 4)]).toEqual([
    48000, 2, 400, 33,
  ]);
  expect(core.wire_audio_grant(48000, 2, 400, 32)).toBeTruthy();
  expect(core.wire_audio_grant(48000, 2, 50, 1)).toBeTruthy();
  expect(core.wire_audio_grant(48000, 2, 400, 33)).toBeFalsy();
  expect(core.wire_audio_grant(48000, 2, 375, 32)).toBeFalsy();
  const fast = new AudioPacket(240),
    slow = new AudioPacket(1920);
  const packets: Int16Array[] = [];
  for (let i = 0; i < 16; ++i) {
    const input = new Int16Array(240).fill(i);
    expect(fast.push(input)).toBe(input);
    const block = slow.push(input);
    if (block) packets.push(block);
    expect(opusPacket(i * 2500 - 1, 2500)).toBe(i);
  }
  expect(packets.length).toBe(2);
  expect(packets[0][1919]).toBe(7);
  expect(packets[1][0]).toBe(8);
  expect(liveEncoder(400).opus.frameDuration).toBe(2500);
  expect(liveEncoder(50).opus.frameDuration).toBe(20000);
});

test("WebCodecs timestamp rounding keeps every Opus packet", () => {
  for (const i of [0, 13, 26, 52, 103, 205, 410, 1000000])
    expect(opusPacket(i * 20000 - 1)).toBe(i);
});

test("only verified local packets reach playback and seeks change the clock", async () => {
  const core = sessionCore();
  const p = core.wire_transfer(8);
  new Uint8Array(core.memory.buffer, p, 8).set(
    new TextEncoder().encode("roomroom"),
  );
  expect(core.wire_room(4)).toBe(1);
  const b = new Uint8Array(24 + 52 * 3 + 3 * 10);
  b.set(new TextEncoder().encode("CJM2"));
  const view = new DataView(b.buffer);
  [64, 32, 1, 1, 20].forEach((v, i) => view.setUint32(4 + i * 4, v, true));
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new Uint8Array(10)),
  );
  for (let i = 0; i < 3; i++) {
    const at = 24 + i * 52;
    view.setBigUint64(at + 8, BigInt(180 + i * 10), true);
    view.setUint32(at + 16, 10, true);
    b.set(hash, at + 20);
  }
  const file = await openMovie(new Blob([b]), core);
  expect(file.id).toEqual(
    new Uint8Array(await crypto.subtle.digest("SHA-256", b.slice(0, 180))),
  );
  core.wire_movie_follow(0, 1, 0, 0);
  expect((await file.read(0, 0, 0, 0, 40, true))?.ms).toBe(0);
  b[180] = 9;
  const bad = await openMovie(new Blob([b]), core);
  core.wire_movie_follow(0, 2, 0, 100);
  await expect(bad.read(0, 0, 0, 0, 140, true)).rejects.toThrow(
    /hash mismatch/,
  );
  core.wire_room(0);
});
test("non-divisor video cadences keep phase across refreshes", () => {
  for (const hz of [24, 30, 50, 55, 57, 60]) {
    let due = -Infinity,
      n = 0;
    for (let i = 0; i < 3600; i++) {
      const now = (i * 1000) / 60;
      if (now + 0.5 < due) continue;
      due = advanceDeadline(due, now, hz);
      n++;
    }
    expect(n).toBe(hz * 60);
  }
});
test("late capture skips missed pictures", () => {
  const due = advanceDeadline(0, 1030, 50);
  expect(due).toBe(1040);
  expect(advanceDeadline(due, 1039.8, 50)).toBe(1060);
});

test("visual plans reject mismatched pass counts and non-finite constants", () => {
  const b = new ArrayBuffer(360),
    v = new DataView(b);
  v.setUint32(288, 1, true);
  v.setUint32(340, 1, true);
  expect(unpack(b, FILTERED)).toHaveLength(2);
  expect(() => unpack(b, SIGNAL)).toThrow();
  expect(unpack(b.slice(0, 308), SIGNAL)).toHaveLength(1);
  v.setFloat32(344, NaN, true);
  expect(() => unpack(b, FILTERED)).toThrow();
});
test("the file adapter rejects short movie reads", async () => {
  const file = new Blob([new Uint8Array([1, 2, 3])]);
  expect(await readRange(file, 1, 2)).toEqual(new Uint8Array([2, 3]));
  await expect(readRange(file, 1, 3)).rejects.toThrow();
});

test("a transient late output doesn't switch capture backends", () => {
  const p = { count: 0, since: 0, total: 0, staged: false };
  for (let i = 0; i <= 60; i++)
    expect(sampleCapture(p, (i * 1000) / 60, i === 0 ? 100 : 4, 50)).toBe(
      false,
    );
  for (let i = 0; i < 20; i++)
    expect(sampleCapture(p, 1100 + i * 50, 75, 50)).toBe(false);
  expect(sampleCapture(p, 2100, 75, 50)).toBe(true);
});
