import assert from "node:assert/strict";

// Observe the real pre-mute output on the AudioContext frame clock. A separate
// worklet keeps main-thread event delivery out of the measured onset time.
export async function edit(page) {
  // Early monitor replies can describe a single running pane. Start the
  // measurement only once the full starter has parallel audio and a signal.
  await page.keyboard.down("a");
  await page.waitForFunction(
    () =>
      window.patch?.nodes.length === 150 &&
      window.patch.links.length === 88 &&
      window.stats?.lanes > 1 &&
      window.stats.read > 0 &&
      window.level?.() > 0.001,
    null,
    { polling: 25, timeout: 10000 },
  );
  await page.keyboard.up("a");
  await page.keyboard.press("m");
  await page.waitForFunction(
    () => window.midiDevice.onmidimessage && window.patch?.links.length === 88,
  );
  await page.evaluate(async () => {
    const ctx = window.audio;
    const url = URL.createObjectURL(
      new Blob(
        [
          `
      class Detector extends AudioWorkletProcessor {
        quiet = 0;
        process(inputs) {
          const [l,r] = inputs[0];
          if(l) for(let i=0;i<l.length;i++) {
            if(Math.max(Math.abs(l[i]),Math.abs(r?.[i] ?? 0)) > 0.001) {
              if(this.quiet >= 512) this.port.postMessage(currentFrame+i);
              this.quiet = 0;
            } else this.quiet++;
          }
          return true;
        }
      }
      registerProcessor("detector",Detector);
    `,
        ],
        { type: "text/javascript" },
      ),
    );
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const tap = new AudioWorkletNode(ctx, "detector");
    const mute = ctx.createGain();
    mute.gain.value = 0;
    window.testOutput.connect(tap);
    tap.connect(mute);
    mute.connect(ctx.destination);
    window.attacks = [];
    tap.port.addEventListener("message", (e) => window.attacks.push(e.data));
    tap.port.start();
    window.tap = tap;
    window.tapStart = window.stats.read;
    window.chipPort.postMessage({ type: "midi", word: 0 });
  });
  // The analyser returns zero even before the first render. Wait for the
  // tap's required silence on a running ring before injecting note zero.
  await page.waitForFunction(
    () =>
      window.audio.state === "running" &&
      window.stats.read - window.tapStart >= 512 &&
      window.voices === 0 &&
      window.level() === 0,
  );
  const sample = () =>
    page.evaluate(() => ({
      ...window.stats,
      device: window.audio.playbackStats?.underrunEvents,
      rate: window.audio.sampleRate,
      clock: window.audio.currentTime,
    }));
  const held = process.argv.includes("--held-256") ? 256 : 64;
  const note = (count, key) =>
    page.evaluate(
      ([voiceCount, noteKey]) => {
        const frame = Math.round(
          window.audio.currentTime * window.audio.sampleRate,
        );
        for (let i = 0; i < voiceCount; i++)
          window.midiDevice.onmidimessage({
            data: [0x90 + (i >> 6), noteKey + (i % 64), 80],
          });
        return frame;
      },
      [count, key],
    );
  for (const mode of ["idle", "edit", "held"]) {
    const before = await sample(),
      onset = [];
    if (mode === "held") await note(held, 36);
    for (let i = 0; i < 40; i++) {
      const midDrag = mode === "edit" && i % 4 >= 2;
      let start =
        mode === "held" || midDrag ? null : await note(1, 60 + (i % 12));
      if (mode !== "idle") {
        const reverse = i % 2 === 1;
        await page.mouse.move(reverse ? 758 : 702, reverse ? 355 : 465);
        await page.mouse.down();
        await page.mouse.move(reverse ? 702 : 758, reverse ? 505 : 355, {
          steps: 4,
        });
        await page.mouse.up();
        await page.waitForFunction(
          (pin) =>
            window.__fbStitchDebug.wires.some(
              (w) =>
                w.srcPort === 7 &&
                w.srcPin === pin &&
                w.dstPort === 0 &&
                w.dstPin === 36,
            ),
          reverse ? 51 : 19,
          { timeout: 3000 },
        );
        const [x, y] = reverse ? [875, 638] : [780, 553];
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (const d of [3, 6, 3, 0]) {
          if (midDrag && d === 6) start = await note(1, 60 + (i % 12));
          await page.mouse.move(x + 8 * d, y + 5 * d);
          await page.setViewportSize({
            width: 1280 - 8 * d,
            height: 800 - 4 * d,
          });
          await page.waitForTimeout(17);
          if (
            process.env.COMPUTER_EDIT_CAPTURE &&
            mode === "edit" &&
            i < 2 &&
            d === 6
          )
            await page.screenshot({
              path: process.env.COMPUTER_EDIT_CAPTURE + "/web-" + i + ".png",
            });
        }
        await page.mouse.up();
      } else await page.waitForTimeout(110);
      if (start !== null) {
        await page.evaluate(() =>
          window.chipPort.postMessage({ type: "midi", word: 0 }),
        );
        await page.waitForTimeout(120);
        const end = await page.evaluate(
          (s) => window.attacks.find((x) => x >= s),
          start,
        );
        assert.ok(end >= start, "no onset at note " + i + " in " + mode);
        onset.push(Math.round(((end - start) * 1e6) / before.rate));
      }
    }
    const end = await sample();

    assert.ok(end.read > before.read && end.dry >= before.dry);
    console.log(
      JSON.stringify({
        mode,
        rate: end.rate,
        period: end.period,
        lead: end.lead,
        lanes: end.lanes,
        voices: end.voices,
        frames: end.read - before.read,
        missing: end.dry - before.dry,
        device: end.device == null ? "unavailable" : end.device - before.device,
        sleeps: end.sleeps - before.sleeps,
        pressureCuts: end.pressureCuts - before.pressureCuts,
        slow: end.slow - before.slow,
        onset_us: onset.toSorted((a, b) => a - b),
      }),
    );
    if (mode === "held") assert.equal(end.voices, held);
    await page.evaluate(() =>
      window.chipPort.postMessage({ type: "midi", word: 0 }),
    );
    await page.waitForTimeout(200);
  }
}
