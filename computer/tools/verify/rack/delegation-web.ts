import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { serve } from "../../../hosts/web/scripts/serve.ts";

const desktop = resolve(process.argv[2] ?? "target/desktop");
const host = process.env.LINK_HOST ?? "127.0.0.1";
const expected = host === "127.0.0.1" ? "local-quic" : "remote-quic";
const initial = JSON.parse(
  readFileSync(
    process.argv[3] ?? "target/rack/projection-profile.json",
    "utf8",
  ),
);
// Display bench ends its FGS1 slab with 23 bytes of portable controls.
// Release Hold so its little-endian clock must advance on both owners.
const display = initial.panels.find((p) => p.id === "displays");
assert.equal(display.state.at(-17), 1);
display.state[display.state.length - 17] = 0;
const assets = serve(join(desktop, "play"));
const server = createServer((req, res) => {
  if (req.url === "/favicon.ico") {
    res.writeHead(204).end();
    return;
  }
  assets(req, res);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  channel: process.env.COMPUTER_BROWSER_CHANNEL || "chrome",
  headless: true,
  args: ["--mute-audio", "--use-fake-device-for-media-stream"],
});
let dir = "",
  executor;
const snapshot = () =>
  window.__fbStitchDebug?.slots.find((s) => s.appId === "displays");
const saved = () =>
  JSON.parse(
    localStorage.getItem("computer/rack/" + location.origin + "/verification"),
  );
const counter = (profile) =>
  Buffer.from(
    profile.panels.find((p) => p.id === "displays").state.slice(-23),
  ).readUInt32LE();

try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
  });
  page.on("pageerror", (e) => console.error(e.message));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type()))
      console.log(m.text().slice(0, 240));
  });
  await page.addInitScript(
    (profile) =>
      localStorage.setItem(
        "computer/rack/" + location.origin + "/verification",
        JSON.stringify(profile),
      ),
    initial,
  );
  await page.goto(origin + "/?profile=verification#canvas=projection");

  await page.waitForFunction(() =>
    window.__fbStitchDebug?.slots.some(
      (s) => s.appId === "displays" && s.texW > 0,
    ),
  );
  await page.waitForFunction(() => window.__fbStitchDebug?.wires.length === 10);
  const cables = () => page.evaluate(() => window.__fbStitchDebug.wires);
  const original = await cables();
  const before = await page.evaluate(snapshot);
  const udp = createSocket("udp4");
  udp.bind(0, host);
  await once(udp, "listening");
  const port = udp.address().port;
  udp.close();
  executor = spawn(
    join(desktop, "player"),
    ["--offer", "displays", String(port), origin, "--bind", host],
    { timeout: 50000 },
  );
  executor.stderr.on("data", (b) => console.log(b.toString().slice(0, 220)));
  for await (const line of createInterface({ input: executor.stdout })) {
    if (line.startsWith("Stitch grant ")) {
      dir = line.slice(13);
      break;
    }
  }
  assert(dir);
  const cdp = await page.context().newCDPSession(page);
  for (const type of ["dragEnter", "dragOver", "drop"])
    await cdp.send("Input.dispatchDragEvent", {
      type,
      x: 500,
      y: 300,
      data: {
        items: [],
        files: [join(dir, "grant.json")],
        dragOperationsMask: 1,
      },
    });
  try {
    await page.waitForFunction(
      (kind) => window.__fbStitchDebug?.slots.some((s) => s.executor === kind),
      expected,
      { timeout: 9000 },
    );

    const moving = await page.evaluate(snapshot);
    const checkpoint = await page.evaluate(saved);
    const advanced = async (previous) => {
      const current = await page.waitForFunction(
        (prev) => {
          const profile = JSON.parse(
            localStorage.getItem(
              "computer/rack/" + location.origin + "/verification",
            ),
          );
          const bytes = profile.panels
            .find((p) => p.id === "displays")
            .state.slice(-23);
          return (
            new DataView(Uint8Array.from(bytes).buffer).getUint32(0, true) >
              prev && profile
          );
        },
        counter(previous),
        { timeout: 9000 },
      );
      return current.jsonValue();
    };
    await advanced(checkpoint);
    await page.screenshot({ path: "target/rack/delegated.png" });
    const remote = await page.evaluate(saved);
    assert(counter(remote) > counter(checkpoint));
    assert.equal((await page.evaluate(snapshot)).executor, expected);
    assert.deepEqual(await cables(), original);
    executor.kill("SIGKILL");
    await page.waitForFunction(
      () =>
        window.__fbStitchDebug?.slots.some(
          (s) =>
            s.appId === "displays" && s.lastMove?.owner === 0 && !s.executor,
        ),
      null,
      { timeout: 9000 },
    );
    const restored = await advanced(remote);
    const after = await page.evaluate(snapshot);
    assert.deepEqual(await cables(), original);
    assert.equal(after.epoch, before.epoch);
    assert.equal(after.handle, before.handle);
    assert(counter(restored) > counter(remote));
    assert.deepEqual(
      restored.panels.find((p) => p.id === "displays").state.slice(-19),
      display.state.slice(-19),
    );
    assert.deepEqual(
      restored.panels.map((p) => [p.port, p.id]),
      initial.panels.map((p) => [p.port, p.id]),
    );
    console.log({
      executor: moving.executor,
      checkpoint: counter(checkpoint),
      remote: counter(remote),
      restored: counter(restored),
    });
  } catch (error) {
    console.log(await page.evaluate(snapshot));
    throw error;
  }
} finally {
  if (executor && executor.exitCode === null && !executor.signalCode) {
    executor.kill();
    await once(executor, "exit");
  }
  if (dir && basename(dir).startsWith("computer-executor-"))
    rmSync(dir, { recursive: true, force: true });
  await browser.close();
  server.close();
}
