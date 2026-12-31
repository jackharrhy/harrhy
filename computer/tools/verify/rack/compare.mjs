// Check the actual browser chip ABI and reduction against a serial render.
// The workers are driven deterministically here. browser.mjs tests scheduling.
import { AudioChip } from "../../../hosts/web/src/audio-chip.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wasm = (path) => new WebAssembly.Module(readFileSync(path));
const audio = (h) => new Float32Array(h.memory.buffer, h.pcm_ptr(), 256);

export function compare({ nodes, links }) {
  const module = wasm("hosts/web/chip.wasm");
  const modules = nodes
    .filter((_, i) => i % 10 === 0)
    .map((port) =>
      wasm(
        port === 4
          ? "carts/oscilloscope/dsp.wasm"
          : "target/rack/generated/rack_" + port + "/dsp.wasm",
      ),
    );
  const patch = {
    type: "patch",
    nodes: new Uint32Array(nodes),
    links: new Uint32Array(links),
    modules,
  };
  const boot = (width) => {
    const chip = new AudioChip();
    assert.ok(chip.install({ type: "chip", module }, width));
    assert.ok(chip.install(patch));
    return chip.chip;
  };
  const lead = new AudioChip();
  lead.install({ type: "chip", module }, 3);
  assert.ok(lead.install(patch));
  const serial = boot(0),
    dsp = lead.chip;
  assert.equal(dsp.lanes(), 3);
  const helpers = [dsp, boot(1), boot(1)];
  const mail = helpers.map(
    (h) => new Uint32Array(h.memory.buffer, h.mail_ptr(), h.mail_words()),
  );
  const sizes = [];
  lead.start = (slot, n) => {
    mail[slot].set(mail[0].subarray(0, n));
    sizes[slot] = helpers[slot].work();
  };
  lead.finish = (slot) => mail[0].set(mail[slot].subarray(0, sizes[slot]));

  const a = audio(serial),
    b = audio(dsp);
  const midi = (word) => {
    serial.midi(word);
    dsp.midi(word);
  };
  let error = 0,
    peak = 0;
  for (let i = 0; i < 97; i++)
    midi(0x500090 | ((36 + (i % 64)) << 8) | (i >> 6));
  for (let t = 0; t < 120; t++) {
    if (t === 24)
      for (let i = 1; i < 97; i++)
        midi(0x80 | ((36 + (i % 64)) << 8) | (i >> 6));
    if (t === 60) midi(0x503090);
    if (t === 90) midi(0);
    serial.pull(128);
    dsp.pull(128);
    assert.equal(serial.voice_load(0), dsp.voice_load(0));
    for (let j = 0; j < a.length; j++) {
      peak = Math.max(peak, Math.abs(a[j]));
      error = Math.max(error, Math.abs(a[j] - b[j]));
    }
  }
  console.log("Serial / three lanes max PCM difference", error);
  assert.ok(peak > 0.01 && error < 0.0001);
}
