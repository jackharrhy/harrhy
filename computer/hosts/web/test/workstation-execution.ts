import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

import type { Page } from "playwright-core";
import type { Manifest } from "../src/protocol.ts";

type Pane = {
  port: number;
  appId: string;
  texW: number;
  executor: string | null;
  lastMove?: { owner: number; nextTick?: number };
  handle: number;
  epoch: number;
};
declare const window: {
  __fbStitchDebug: {
    slots: Pane[];
    wires: { srcPort: number; dstPort: number; dstSocket: number }[];
  };
  workstation: { focus: boolean; cameras: number; error: string };
};
const status = () =>
  window.__fbStitchDebug.slots.find((s) => s.appId === "displays");

export async function verifyExecution(
  page: Page,
  invitation: string,
  launch: (name: string, args: string[]) => ChildProcess,
  dir: string,
  bundle: string,
) {
  const offers: { child: ChildProcess; dir?: string }[] = [];
  const catalog: Manifest = JSON.parse(
    readFileSync("target/desktop/play/boot.json", "utf8"),
  );
  const room: Manifest = JSON.parse(
    readFileSync(join(bundle, "play/boot.json"), "utf8"),
  );
  const bench = catalog.apps?.find((a) => a.id === "displays");
  const peerBench = room.projection?.apps?.find((a) => a.id === "displays");
  assert(bench && peerBench);
  assert.equal(
    peerBench.cart_sha256,
    bench.cart_sha256,
    "Desktop and World need matching carts",
  );
  assert(
    bench.flags & (1 << 8),
    "Rebuild the desktop catalog with the image output",
  );
  async function offer(origin?: string) {
    const udp = createSocket("udp4");
    udp.bind(0, "127.0.0.1");
    await once(udp, "listening");
    const port = udp.address().port;
    udp.close();
    const child = spawn(
      "target/desktop/player",
      ["--offer", "displays", String(port), ...(origin ? [origin] : [])],
      { timeout: 60000, stdio: ["ignore", "pipe", "inherit"] },
    );
    const item: { child: ChildProcess; dir?: string } = { child };
    offers.push(item);
    for await (const line of createInterface({ input: child.stdout })) {
      if (!line.startsWith("Stitch grant ")) continue;
      item.dir = line.slice(13);
      return { child, file: join(item.dir, "grant.json") };
    }
    throw Error("Missing grant");
  }
  const capture = async (name: string) => {
    const path = process.env.COMPUTER_WORKSTATION_CAPTURE;
    if (path)
      await page.screenshot({
        path: path.replace(/\.png$/, "-" + name + ".png"),
      });
  };
  page.on("console", (m) => {
    if (
      m.type() === "error" ||
      m.text().includes("Stitch child slot") ||
      m.text().includes("grant")
    )
      console.log(m.text().slice(0, 220));
  });

  const wires = () => page.evaluate(() => window.__fbStitchDebug.wires);
  try {
    await page.waitForFunction(
      () => window.__fbStitchDebug?.wires.length === 10,
      null,
      { timeout: 12000 },
    );

    await page.mouse.click(900, 69, { delay: 150 });
    await page.waitForTimeout(350);
    await capture("run");
    await page.keyboard.type("displays", { delay: 65 });
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        window.__fbStitchDebug.slots.some(
          (s) => s.appId === "displays" && s.texW > 0,
        ),
      null,
      { timeout: 6500 },
    );
    await page.mouse.click(2600, 69, { delay: 150 });
    await page.waitForTimeout(300);
    await capture("open");
    const before = await page.evaluate(status);
    assert(before);
    assert.equal(before.executor, null);
    // Bypass Composite and send Display bench directly to the beam.
    await page.mouse.move(1574, 1167);
    await page.mouse.down();
    await page.mouse.move(2282, 892, { steps: 12 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForFunction(
      () => {
        const { slots, wires: connections } = window.__fbStitchDebug;
        return (
          connections.length === 10 &&
          connections.some(
            (w) =>
              slots[w.srcPort]?.appId === "displays" &&
              slots[w.dstPort]?.appId === "projector" &&
              w.dstSocket === 0,
          )
        );
      },
      null,
      { timeout: 5000 },
    );
    const original = await wires();
    const native = await offer();
    const peer = launch("peer", [
      "play",
      "--join",
      invitation,
      "--headless",
      "--resolution",
      "1600x900",
      "--quit-after",
      "390",
      "--key-at",
      "25=8,1",
      "--key-at",
      "28=8,0",
      "--grant-at",
      "110=" + native.file,
      "--capture-at",
      "85=" + dir + "/initial",
      "--capture-at",
      "325=" + dir + "/resumed",
    ]);
    const done = once(peer, "exit");
    let log = "";
    assert(peer.stdout);
    peer.stdout.on("data", (b) => {
      log += b;
      if (log.includes("executor first frame") && !native.child.killed)
        native.child.kill("SIGKILL");
    });
    const cdp = await page.context().newCDPSession(page);
    async function delegate() {
      const web = await offer(new URL(page.url()).origin);
      for (const type of ["dragEnter", "dragOver", "drop"] as const)
        await cdp.send("Input.dispatchDragEvent", {
          type,
          x: 500,
          y: 300,
          data: { items: [], files: [web.file], dragOperationsMask: 1 },
        });
      await page.waitForFunction(
        () =>
          window.__fbStitchDebug.slots.some(
            (s) => s.appId === "displays" && s.executor === "local-quic",
          ),
        null,
        { timeout: 9000 },
      );
      assert(!existsSync(web.file));
      const tick = (await page.evaluate(status))?.lastMove?.nextTick;
      assert(tick !== undefined);
      return { child: web.child, tick };
    }
    const web = await delegate();
    await page.waitForTimeout(900);
    await capture("delegated");
    assert.equal((await page.evaluate(status))?.executor, "local-quic");
    assert.deepEqual(await wires(), original);
    await page.mouse.click(900, 69, { delay: 150 });
    await page.keyboard.type("resources", { delay: 65 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    await page.keyboard.type(`watch /proc/${before.port}/`, { delay: 55 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    await capture("stream");
    const resumed = () =>
      page.waitForFunction(
        () =>
          window.__fbStitchDebug.slots.some(
            (s) =>
              s.appId === "displays" && s.lastMove?.owner === 0 && !s.executor,
          ),
        null,
        { timeout: 9000 },
      );
    // Let the first executor wake up after a second process has taken over.
    // Windows has no SIGSTOP, so exercise disconnected recovery there.
    const suspend = process.platform !== "win32";
    assert(web.child.kill(suspend ? "SIGSTOP" : "SIGKILL"));
    await resumed();
    const replacement = await delegate();
    assert(replacement.tick > web.tick, "replacement restarted the cart");
    if (suspend) assert(web.child.kill("SIGCONT"));
    await page.waitForTimeout(900);
    const current = await page.evaluate(status);
    assert.equal(current?.executor, "local-quic");
    assert.equal(current.lastMove?.nextTick, replacement.tick);
    assert.deepEqual(await wires(), original);
    console.log("Fresh executor accepted at ticks", web.tick, replacement.tick);
    assert(replacement.child.kill("SIGKILL"));
    await resumed();
    const after = await page.evaluate(status);
    assert(after);
    assert.equal(after.handle, before.handle);
    assert.equal(after.epoch, before.epoch);
    assert.deepEqual(await wires(), original);
    console.log("Chrome resumed the same display, ten wires intact");
    await page.waitForTimeout(400);
    await capture("local");
    await page.mouse.move(960, 810);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.workstation.focus);
    await page.waitForTimeout(500);
    await page.mouse.move(960, 810);
    await page.mouse.move(1820, 753, { steps: 18 });
    await page.waitForTimeout(450);
    await capture("projected");
    const code = (await done)[0];
    console.log(
      log
        .split("\n")
        .filter((s) => s && !s.startsWith("view "))
        .join("\n"),
    );
    assert.equal(code, 0);
    assert.match(log, /returning pane .* committed [1-9]/);
    assert.match(log, /resumed .* tick/);
    assert.match(log, /faults 0 links 10/);
    // Display bench draws a cyan curve on a near-black background.
    // Sample inside the projected image, clear of the title bar.
    for (const name of ["initial", "resumed"]) {
      const pixels = readFileSync(join(dir, name));
      let trace = 0;
      for (let y = 472; y < 526; y++)
        for (let x = 1290; x < 1420; x++) {
          const i = 4 * (1600 * y + x);
          if (
            pixels[i + 1] - pixels[i + 2] > 50 &&
            pixels[i] - pixels[i + 2] > 32
          )
            trace++;
        }
      console.log("Display bench on native projector", name, trace);
      assert(trace > 30);
    }
    assert.equal(await page.evaluate(() => window.workstation.cameras), 0);
  } catch (error) {
    await capture("failure");
    console.log(
      await page.evaluate(status),
      await page.evaluate(() => ({
        error: window.workstation.error,
        apps: window.__fbStitchDebug.slots.map((s) => s.appId),
        links: window.__fbStitchDebug.wires.length,
      })),
    );
    throw error;
  } finally {
    for (const { child, dir: offerDir } of offers) {
      if (child.exitCode === null && !child.signalCode) {
        const ended = once(child, "exit");
        child.kill("SIGKILL");
        await ended;
      }
      if (offerDir && basename(offerDir).startsWith("computer-executor-"))
        rmSync(offerDir, { recursive: true, force: true });
    }
  }
}
