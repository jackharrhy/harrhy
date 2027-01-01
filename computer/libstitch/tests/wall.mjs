// Keep the exact modules, settings and cables published by the live room.
// Replay from the same clock origin, before spatialization and the driver.
export function capturePatch() {
  for (const channel of [MessagePort, Worker]) {
    const send = channel.prototype.postMessage;
    channel.prototype.postMessage = function (msg, ...rest) {
      if (
        msg?.type === "patch" &&
        msg.assets?.some(
          (a) =>
            a &&
            ["PAT1", "FBS1", "Exte"].includes(
              String.fromCharCode(...a.slice(72, 76)),
            ),
        )
      )
        window.scorePatch = structuredClone(msg);
      return send.call(this, msg, ...rest);
    };
  }
}

export async function replayPatch() {
  const { AudioChip } = await import(
    new URL("audio-chip.js", document.baseURI)
  );
  const source = await fetch(new URL("chip.wasm", document.baseURI));
  const module = await WebAssembly.compile(await source.arrayBuffer());
  const chip = new AudioChip();
  chip.install({ type: "chip", module });
  const patch = window.scorePatch;
  if (!chip.install(patch)) throw chip.loadError ?? Error("publish");
  chip.chip.align(1);
  chip.chip.present(1);
  const blocks = [];
  for (let i = 0; i < 1024; i++) {
    chip.chip.pull(128);
    const bytes = new Uint8Array(
      chip.samples.buffer,
      chip.samples.byteOffset,
      1024,
    );
    blocks.push(btoa(String.fromCharCode(...bytes)));
  }
  return {
    nodes: Array.from(patch.nodes),
    links: Array.from(patch.links),
    blocks,
  };
}
