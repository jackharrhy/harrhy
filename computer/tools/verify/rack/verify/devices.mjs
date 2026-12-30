import assert from "node:assert/strict";

// Provide hot-pluggable endpoints while the production worklet, controls,
// MIDI routing and patch run unmodified. The harness mutes physical output.
export function endpoints() {
  const access = (window.fixture = { inputs: new Map() });
  Object.defineProperty(navigator, "requestMIDIAccess", {
    value: async () => access,
  });
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (p) =>
    p.name === "midi" ? Promise.resolve({ state: "granted" }) : query(p);
  window.keys = (present) => {
    const key = "controller-42";
    if (present)
      access.inputs.set(key, {
        name: "Studio test keyboard",
        state: "connected",
      });
    else access.inputs.delete(key);
    access.onstatechange?.();
  };
  window.note = () =>
    access.inputs.get("controller-42").onmidimessage({ data: [144, 60, 100] });
  window.speakers = true;
  navigator.mediaDevices.enumerateDevices = async () =>
    window.speakers
      ? [
          {
            kind: "audiooutput",
            deviceId: "interface-42",
            label: "Studio test interface",
          },
        ]
      : [];
  AudioContext.prototype.setSinkId = async function (id) {
    window.route = id;
  };
}

export async function verify(page, shot) {
  const click = async (x, y) => {
    await page.mouse.click(x, y);
    await page.waitForTimeout(300);
  };
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 6000 });
  const settings = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("stitch.audio.v1")));
  await click(1142, 15);
  await click(1110, 98);
  await click(1100, 160);
  await wait(() => window.route === "interface-42");
  await click(1110, 162);
  await click(1100, 196);
  await wait(() => window.fixture.onstatechange);
  await page.evaluate(() => window.keys(true));
  await page.waitForTimeout(450);
  await click(1110, 162);
  await shot("device-list");
  await click(1100, 248);
  assert.equal((await settings()).input, "controller-42");
  await page.evaluate(() => window.note());
  await wait(() => window.lit === 1 && window.level() > 0.001);
  await page.waitForTimeout(350);
  await shot("devices-web");
  await page.evaluate(() => window.keys(false));
  await wait(() => window.lit === 0);
  await click(1142, 15);
  await page.reload();
  await wait(() => window.__fbStitchDebug?.wires.length === 22);
  await page.keyboard.press("Escape");
  await wait(
    () => window.route === "interface-42" && window.fixture.onstatechange,
  );
  await page.evaluate(() => {
    window.speakers = false;
    navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
    window.keys(true);
  });
  await wait(() => window.route === "");
  await page.evaluate(() => window.note());
  await wait(() => window.lit === 1 && window.level() > 0.001);
  await page.evaluate(() => {
    window.speakers = true;
    navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
  });
  await wait(() => window.route === "interface-42");
  await click(1142, 15);
  await click(1110, 162);
  await click(1100, 222);
  await wait(() => window.lit === 0);
  assert.equal((await settings()).input, null);
  assert.equal(
    await page.evaluate(
      () => window.fixture.inputs.get("controller-42").onmidimessage,
    ),
    null,
  );
  console.log(
    "Web output and MIDI selections, hot-plug, held note release, reload and Off passed",
  );
}

// macOS only. Grant MIDI in a temporary, muted Chrome profile on localhost.
export async function coreMidi(page, shot) {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const wait = (fn) => page.waitForFunction(fn, null, { timeout: 7000 });
  await page.keyboard.press("m");
  await wait(() => JSON.parse(localStorage.getItem("stitch.audio.v1"))?.midi);
  await page.mouse.click(1142, 15);
  const keys = spawn("target/rack/midi-source", [], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = once(keys, "exit");
  try {
    await once(keys.stdout, "data");
    await page.waitForTimeout(1100);
    const row = await page.evaluate(async () => {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      return Array.from(access.inputs.values()).findIndex((port) =>
        port.name.includes("Stitch Test Keys"),
      );
    });
    assert.ok(row >= 0);
    await page.mouse.click(1110, 162);
    await page.waitForTimeout(250);
    await page.mouse.click(1100, 248 + 26 * row);
    await wait(
      () => JSON.parse(localStorage.getItem("stitch.audio.v1"))?.input,
    );
    keys.stdin.write(Buffer.from([60]));
    await wait(() => window.lit === 1 && window.level() > 0.001);
    await page.waitForTimeout(450);
    await shot("device-chrome-midi");
    await page.reload();
    await wait(() => window.__fbStitchDebug?.wires.length === 22);
    await page.keyboard.press("Escape");
    await wait(() => window.audio?.state === "running");
    await page.waitForTimeout(800);
    keys.stdin.write(Buffer.from([60]));
    await wait(() => window.lit === 1 && window.level() > 0.001);
    keys.stdin.write(Buffer.from([255]));
    await wait(() => window.lit === 0);
    keys.stdin.write(Buffer.from([254]));
    await page.waitForTimeout(1000);
    keys.stdin.write(Buffer.from([64]));
    await wait(() => window.lit === 16 && window.level() > 0.001);
    console.log(
      "Chrome Web MIDI received CoreMIDI notes before and after hot-plug, released on unplug",
    );
  } finally {
    keys.stdin.end();
    await done;
  }
}
