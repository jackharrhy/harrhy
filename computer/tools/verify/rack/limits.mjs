import assert from "node:assert/strict";

// Keep the real 15-pane Canvas and its audio callback running. Duplicate
// only the admitted DSP nodes and their wires, as in stitch_rack_limits.
export async function sweep(page) {
  // Keep the activation key down through the first mixer response.
  await page.keyboard.down("a");
  await page.waitForFunction(
    () => window.level?.() > 0.001 && window.stats?.read > 0,
    null,
    { polling: 25 },
  );
  assert.ok(
    (await page.evaluate(() => window.stats.lanes)) > 1,
    "expected parallel audio",
  );
  await page.keyboard.up("a");
  await page.keyboard.press("m");
  await page.waitForFunction(
    () =>
      window.stats?.lanes > 1 &&
      window.midiDevice.onmidimessage &&
      window.patch?.links.length === 88,
  );
  const sample = () =>
    page.evaluate(() => ({
      ...window.stats,
      device: window.audio.playbackStats?.underrunEvents,
      level: window.level(),
    }));
  for (const copies of [1, 2, 4]) {
    await page.evaluate((copyCount) => {
      const { nodes, links, modules } = window.patch;
      const stride = 1 + Math.max(...nodes.filter((_, i) => i % 10 === 0));
      const all = {
        type: "patch",
        nodes: new Uint32Array(nodes.length * copyCount),
        links: new Uint32Array(links.length * copyCount),
        modules: [],
      };
      for (let i = 0; i < copyCount; i++) {
        const add = i * stride;
        all.nodes.set(
          nodes.map(
            (v, j) =>
              v +
              ([0, 3].includes(j % 10) || (j % 10 === 2 && v !== 0) ? add : 0),
          ),
          i * nodes.length,
        );
        all.links.set(
          links.map((v, j) => v + (j % 2 === 0 ? add : 0)),
          i * links.length,
        );
        all.modules.push(...modules);
      }
      window.raw = true;
      window.chipPort.postMessage(all);
    }, copies);
    await page.waitForTimeout(900);
    let stressed = false;
    for (const n of [
      32, 48, 64, 80, 96, 112, 128, 144, 160, 192, 224, 256, 288, 320, 384, 448,
      512, 576, 640, 704, 768, 896, 1024, 1152, 1280, 1408, 1536, 1664, 1792,
      1920, 2048,
    ]) {
      if (process.env.COMPUTER_OVERLOAD_EDGE && n * copies < 448) continue;
      for (const raw of [true, false]) {
        if (!raw && !stressed) continue;
        await page.evaluate((rawPatch) => {
          window.raw = rawPatch;
          window.chipPort.postMessage({ type: "midi", word: 0 });
        }, raw);
        await page.waitForFunction(() => window.voices === 0, null, {
          timeout: 5000,
        });
        await page.waitForTimeout(100);
        const before = await sample();
        await page.evaluate((voiceCount) => {
          for (let i = 0; i < voiceCount; i++)
            window.midiDevice.onmidimessage({
              data: [
                0x90 + ((i >> 6) % 16),
                (36 + (i % 64) + (i >> 10) * 64) % 128,
                80,
              ],
            });
        }, n);
        await page.waitForTimeout(1600);
        const end = await sample();
        const blocks = end.blocks - before.blocks,
          dry = end.dry - before.dry,
          frames = end.read - before.read;
        const device =
          end.device == null ? "unavailable" : end.device - before.device;
        console.log(
          `limit modules=${15 * copies} raw=${raw} requested=${n} active=${end.voices} lanes=${end.lanes} frames=${frames} missing=${dry} device=${device} avg_us=${Math.round((1000 * (end.busy - before.busy)) / blocks)} late_vectors=${end.slow - before.slow} peaks=${end.peaks - before.peaks}`,
        );
        assert.ok(
          frames > 0 &&
            blocks > 0 &&
            end.peaks > before.peaks &&
            end.voices > 0 &&
            end.lanes > 1,
        );
        if (raw) assert.equal(end.voices, n);
        if (raw && dry >= 0.03 * (frames + dry)) stressed = true;
      }
      if (stressed) break;
    }
    await page.evaluate(() =>
      window.chipPort.postMessage({ type: "midi", word: 0 }),
    );
  }
}
