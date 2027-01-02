// Check the two independent decoders at GPU upload and worklet delivery.
// Report differences instead of assuming synchronized join and exit times.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const dir = process.argv[2] || ".";
const clients = ["newport", "windows"];
if (existsSync(resolve(dir, "mac.json"))) clients.push("mac");
for (const [i, name] of clients.entries()) {
  const result = JSON.parse(readFileSync(resolve(dir, name + ".json"), "utf8"));
  if (result.verified) {
    // The native sender has no diagnostic marker. Check its source and
    // grant here and verify the marker on the browser-to-browser route.
    assert.equal(result.player, [1, 3][i]);
    assert.deepEqual(
      result.sources,
      [
        [2, 3],
        [1, 2],
      ][i],
    );
    for (const k of [0, 1]) {
      assert.ok(result.received[k] >= 10 && result.sent[k] >= 10);
      assert.ok(result.ack[k] >= 8);
      assert.ok(result.retired[k] > 0 && result.inbound[k] > 0);
      assert.notEqual(result.retired[k], result.inbound[k]);
      assert.equal(
        result.verified[k],
        result.sources[k] === 2 ? 0 : result.received[k],
      );
    }
    console.log(
      name,
      "transport only, received image/audio",
      ...result.received,
    );
    continue;
  }
  if (result.captures) {
    const { captures, report } = result;
    assert.equal(captures.length, 3);
    for (const [j, c] of captures.entries()) {
      assert.deepEqual(c.source, [2, 2]);
      assert.deepEqual(c.epochs, [j + 1, j + 1]);
      assert.ok(Math.abs(c.pts[1] - c.pts[0]) <= 160);
      const { wrongTone, gaps, blocks, start, end } = report.tones[j + 1];
      assert.equal(wrongTone, 0);
      if (j) {
        assert.equal(gaps, 0, "non-contiguous post-seek audio");
        assert.ok(Math.abs(start - (j === 1 ? 20000 : 4000)) < 500);
      }
      console.log(
        name,
        "generation",
        j + 1,
        "first/last audio ms",
        start,
        end,
        "blocks",
        blocks,
        "sampled picture/audio ms",
        ...c.pts,
      );
    }
    const { mediaBytes, pulses, localUnits, matched } = report.media;
    for (let k = 0; k < 2; k++) {
      if (matched[k]) {
        assert.ok(localUnits[k] > 0 && pulses[k] > 0);
        assert.equal(captures[1].mediaBytes[k], captures[2].mediaBytes[k]);
      } else {
        assert.ok(mediaBytes[k] > 0 && !localUnits[k]);
      }
    }
    console.log(
      name,
      "video/audio payload B",
      ...mediaBytes,
      "local units",
      ...localUnits,
    );
    assert.ok(report.peaks.at(-1) > 0.001);
    assert.ok(report.wires.some(([a, b]) => a === 12 && b === 10));
    continue;
  }
  const { media: m, proof: p } = result;
  assert.equal(m.name, ["player1", "player3", "player2"][i]);
  assert.deepEqual(
    m.sources,
    [
      [2, 3],
      [1, 2],
      [3, 1],
    ][i],
  );
  assert.equal(m.active, 3);
  assert.equal(m.want, 3);
  assert.equal(m.offer, 3);
  assert.equal(p.during[0], 0);
  assert.ok(p.during.at(-1) > 0.001);
  assert.deepEqual(
    p.received.map((a) => a.length),
    m.received,
  );
  const tx = Object.values(m.profiles);
  const audio = tx.find(([, kind]) => kind === 1);
  assert.ok(audio, "missing active audio grant");
  const [, , rate, channels, packets, format] = audio;
  assert.equal(rate, 48000);
  assert.equal(channels, 2);
  assert.ok([50, 400].includes(packets));
  assert.ok([1, 32].includes(format));
  for (let k = 0; k < 2; k++) {
    const peer = [
      [3, 2],
      [2, 1],
      [1, 3],
    ][i][k];
    assert.ok(tx.some(([dst, kind]) => dst === peer && kind === k));
    assert.ok(
      new Set(p.received[k].slice(p.start[k], p.interval.received[k])).size >=
        5,
    );
    assert.ok(p.interval.sent[k] > p.sent[k]);
  }
  const sent = p.interval.sent[0] - p.sent[0],
    rx = p.interval.received[0] - p.start[0];
  const delta = (k) => (p.interval.timing?.[k] ?? 0) - (p.meters?.[k] ?? 0);
  const codec = tx.find((a) => !a[1])[5];
  if (codec === 4 || codec === 8) {
    assert.equal(delta("signals"), sent);
    assert.equal(p.interval.bytes - p.bytes, sent * (codec === 4 ? 308 : 360));
  }
  if (delta("compressed") || delta("signals")) {
    assert.equal(delta("cpuCapture") + delta("canvas"), 0);
  }
  if (m.codec === "filtered" || m.codec === "signal") {
    assert.equal(delta("replays"), rx);
    assert.equal(delta("cpuUpload") + delta("external"), 0);
  }
  const rates = (a, b) =>
    a.map((v, k) => (((v - b[k]) * 1000) / p.elapsed).toFixed(1));
  console.log(
    name,
    m.codec,
    m.width,
    m.height,
    "ceiling",
    m.hz,
    "fps and audio blocks/s",
    rates(p.interval.received, p.start),
    "sent",
    rates(p.interval.sent, p.sent),
    "video kbit/s",
    Math.round((8 * (p.interval.bytes - p.bytes)) / p.elapsed),
    "mean ms capture, RAF-to-output, ACK",
    [
      delta("readMs") / sent,
      delta("encodeMs") / sent,
      delta("ackMs") / delta("acks"),
    ].map((v) => (Number.isFinite(v) ? v.toFixed(2) : "-")),
    "audio sent",
    format === 32 ? "Opus" : "PCM",
    rate / packets,
    "frames, audio drops in interval",
    p.interval.drops[1] - p.drops[1],
    "total drops",
    m.dropped,
    "tap drops",
    m.tapDrops,
  );
}
