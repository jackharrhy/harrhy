// From computer, run node tools/verify/network/workstation.mjs target/workshop/native/player [--browser | --hardware | --portals]
import { measureOutput } from "../rack/output-meter.mjs";
import { assertEmptyWorkshop, selectProjection } from "./projection.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";

const xmLoaded = () =>
  window.workstation.asset?.[72] === 69 &&
  window.workstation.asset?.[73] === 120;

const delta = (a, b) => Array.from(a.keys()).filter((i) => a[i] !== b[i]);

// Green underlines track the live bank independently of the tab being edited.
const liveBank = (frame, x) => {
  const p = 4 * (714 * 2560 + x);
  return frame[p + 1] > 180 && frame[p + 1] > frame[p + 2] + 50;
};

// Read the centres of the native observer's 2560x1440 grid buttons.
// A lit cell has at least one bright channel. Avoid the pitch bar.
const padLit = (frame, grid, row, col) => {
  const x = Math.round(852 + 17.35 * col);
  const y = Math.round(569 + 260 * grid + 31 * row);
  const p = 4 * (y * 2560 + x);
  return Math.max(frame[p], frame[p + 1], frame[p + 2]) > 130;
};

const imported = (sampled) =>
  sampled
    ? String.fromCharCode(
        ...(window.workstation.asset?.slice(72, 76) ?? []),
      ) === "FBS1"
    : String.fromCharCode(
        ...(window.workstation.asset?.slice(84, 93) ?? []),
      ) === "Pulse lab";
const readScore = () => window.workstation.asset.slice(72);
const interactive = process.argv.includes("--interactive");
const twinProjects = process.argv.includes("--two-songs");
const serviceKey = twinProjects ? randomBytes(32).toString("hex") : "";
const mixed = interactive || process.argv.includes("--browser");
const recursive = process.argv.includes("--recursive");
const hardware = process.argv.includes("--hardware");
const testExecution = process.argv.includes("--execution");
const traceHits =
  twinProjects ||
  hardware ||
  testExecution ||
  process.argv.includes("--native-peer");
const portals = process.argv.includes("--portals");
let browser;
let player = resolve(process.argv[2]);
if (mixed) {
  const assets = readFileSync(
    new URL("../../../hosts/web/files.tsv", import.meta.url),
    "utf8",
  );
  for (const row of assets.trim().split("\n")) {
    const name = row.split("\t")[0];
    assert(
      existsSync(resolve(dirname(player), "play", name)),
      "Missing browser asset " + name,
    );
  }
}
const dir = mkdtempSync(resolve("target/workstation-"));
const project = dir + "/project";
const children = [];
function launch(profile, args) {
  const proc = spawn(player, args, {
    timeout: interactive ? 0 : 180000,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: dir + "/" + profile,
      COMPUTER_ROOM_ID: twinProjects ? "workshop" : "",
      ...(twinProjects && {
        COMPUTER_QUIC_BIND: "127.0.0.1",
        COMPUTER_ROOM_SECRET: serviceKey,
        COMPUTER_PUBLIC_ORIGIN: "https://world.harrhy.localhost",
        COMPUTER_GUEST_SEATS: "1",
      }),
    },
  });
  children.push(proc);
  return proc;
}
const trace = (frame) => {
  let pixels = 0;
  for (let y = 472; y < 526; y++)
    for (let x = 1290; x < 1420; x++) {
      const pixelOffset = (1600 * y + x) * 4;
      const b = frame[pixelOffset],
        g = frame[pixelOffset + 1],
        r = frame[pixelOffset + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 65) pixels++;
    }
  return pixels;
};

const read = async (p) =>
  p.evaluate(() => {
    const { slots, wires } = window.__fbStitchDebug;
    return wires
      .filter((w) => slots[w.dstPort].appId === "projector")
      .map((w) => slots[w.srcPort].terminal || slots[w.srcPort].appId);
  });

const waitFields = async (p, enabled, high) =>
  p.waitForFunction(
    ({ enabled: isEnabled, high: highQuality }) => {
      const f = window.workstation.composite;
      const amount = new Float32Array(new Uint32Array([f[9]]).buffer)[0];
      return (
        f[4] === isEnabled &&
        (highQuality ? amount > 0.85 : Math.abs(amount - 0.35) < 0.01)
      );
    },
    { enabled, high },
    { timeout: 7000 },
  );

const drag = async (p, x, y, bx, by) => {
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.waitForTimeout(110);
  await p.mouse.move(bx, by, { steps: 15 });
  await p.waitForTimeout(150);
  await p.mouse.up();
};

const waitGraph = async (p) =>
  p.waitForFunction(
    () =>
      window.__fbStitchDebug?.wires.length === 10 &&
      window.workstation.composite?.length === 10,
    null,
    { timeout: 15000 },
  );

const hash = (bytes) =>
  createHash("sha256").update(Buffer.from(bytes)).digest("hex");

const use = (tick) => [
  "--key-at",
  tick + "=8,1",
  "--key-at",
  tick + 3 + "=8,0",
];

async function startRoom() {
  const players = twinProjects ? 3 : 2;
  const server = launch("server", [
    "serve",
    "--map",
    "workshop",
    "--players",
    String(players),
  ]);
  const invitations = [];
  for await (const line of createInterface({ input: server.stdout })) {
    const file = line.match(/--join "([^"]+)"/)?.[1];
    if (file) invitations.push(file);
    if (invitations.length === players) break;
  }
  assert.equal(invitations.length, players);
  // Use the last seat for a revocable Pattern attachment. The wall
  // viewers use their separate direct invitations throughout the test.
  if (twinProjects) invitations.reverse();
  return { server, invitations };
}

async function verify() {
  cpSync(resolve("../games/world"), project, { recursive: true });
  // Isolate the input and projection test from the walk to the screen.
  const map = project + "/data/maps/workshop/map.fmap";
  let seat = 0;
  const fixture = readFileSync(map, "utf8").replace(
    /role = "player" pos = vec3\([^)]+\)/g,
    () => {
      const x = (seat++ - 1) * 1.2;
      const position = hardware
        ? "2.29,0,-3.62"
        : (portals ? -4.6 + x / 2 : twinProjects ? x * 0.65 : x) + ",0,-3.8";
      return 'role = "player" pos = vec3(' + position + ")";
    },
  );
  assert.equal(seat, 3);
  // The authority compiles its socket contracts at bake time. Changing only
  // the map makes a working-looking wall whose edits the authority rejects.
  const needsProjection =
    !portals &&
    !hardware &&
    !["--ensemble", "--pocket", "--execution"].some((flag) =>
      process.argv.includes(flag),
    );
  if (testExecution) {
    writeFileSync(map, selectProjection(fixture, 'kind = "workspace" canvas'));
  } else if (needsProjection) {
    writeFileSync(map, selectProjection(fixture, 'kind = "workspace" canvas'));
    const game = project + "/program/game.kv3";
    const authored = readFileSync(game, "utf8");
    const selected = selectProjection(authored, "stitch_project");
    if (selected !== authored) {
      writeFileSync(game, selected);
      const ext = process.platform === "win32" ? ".exe" : "";
      const bundle = dir + "/projection";
      execFileSync(
        resolve("target/computer" + ext),
        ["native", bundle, project],
        { stdio: "inherit" },
      );
      player = bundle + "/native/player" + ext;
    }
  } else writeFileSync(map, fixture);

  const { server, invitations } = await startRoom();
  if (portals) {
    // Keep a single client alive across both handoffs. A second press moves
    // through Loft after the first crossing resets the visitor's input.
    const client = launch("visitor", [
      "play",
      "--join",
      invitations[0],
      "--headless",
      "--resolution",
      "960x600",
      "--quit-after",
      "440",
      "--key-at",
      "44=26,1",
      "--key-at",
      "84=26,0",
      "--key-at",
      "110=26,1",
      "--key-at",
      "255=26,0",
    ]);
    let log = "";
    client.stdout.on("data", (bytes) => (log += bytes));
    const [status] = await once(client, "close");
    assert.equal(status, 0, log.slice(-750));
    const views = log.split("\n").filter((line) => line.startsWith("view "));
    // The server can assign either side spawn or the rear centre spawn.
    const loft = views.find((line) =>
      /\[(?:-?1, 1\.67, 2\.5|0, 1\.67, 4),/.test(line),
    );
    assert.ok(loft, views.filter((_, i) => i % 30 === 0).join("\n"));
    console.log("Loft", loft, "Workshop", views.at(-1));
    assert.match(
      views.at(-1) ?? "",
      /\[-[45](?:\.\d+)?, 1\.67, -3\.8,/,
      "Workshop return",
    );
    assertEmptyWorkshop(log);
    console.log("Joined Workshop, visited Loft and returned to live Stitch");
    return;
  }
  if (hardware) {
    // One visitor patches the cabinet obliquely while the other watches
    // Stitch. Check actual scanout so a stale texture also fails the test.
    const starts = [];
    const peer = async (i, actions, frames) => {
      const child = launch("patch" + i, [
        "play",
        "--join",
        invitations[i],
        "--headless",
        "--resolution",
        "1920x1080",
        "--quit-after",
        "970",
        ...actions,
        ...frames.flatMap((t) => ["--capture-at", t + "=" + dir + "/" + t]),
      ]);
      const lines = createInterface({ input: child.stdout });
      lines.on("line", (line) => {
        const start = /^live at tick (\d+)/.exec(line);
        if (start) starts[i] = Number(start[1]);
      });
      const [status] = await once(child, "exit");
      assert.equal(status, 0);
    };
    if (mixed) {
      const page = await connectBrowser([invitations[0]]);
      const { cameraCard } = await import("./two-songs.ts");
      await cameraCard(page, () =>
        peer(
          1,
          [
            "--look-at",
            "45=396,72",
            "--button-at",
            "190=1,1",
            "--look-at",
            "218=47,-10",
            "--button-at",
            "285=0,2",
            "--look-at",
            "316=-47,10",
            ...use(350),
          ],
          [],
        ),
      );
      return;
    }
    await Promise.all([
      peer(0, [...use(40), ...use(880)], [115, 265, 445, 665, 935]),
      peer(
        1,
        [
          "--look-at",
          "45=396,72",
          // Pull West, drag it into Desk, then patch the displaced lead
          // back into West with the keyboard. Both viewers see the cut.
          "--button-at",
          "190=1,1",
          "--look-at",
          "218=47,-10",
          "--button-at",
          "285=0,2",
          "--look-at",
          "316=-47,10",
          ...use(350),
          "--look-at",
          "485=107,-25",
          ...use(560),
          "--look-at",
          "590=427,-111",
          "--look-at",
          "735=-427,111",
          ...use(790),
        ],
        [304, 690],
      ),
    ]);
    const lit = (tick, x, y, w, h) => {
      const frame = readFileSync(dir + "/" + tick);
      assert.equal(frame.length, 1920 * 1080 * 4);
      let n = 0;
      for (let j = y; j < y + h; j++)
        for (let k = x; k < x + w; k++)
          if (frame[4 * (1920 * j + k) + 1] > 35) n++;
      return n / (w * h);
    };
    const camera = (tick) => lit(tick, 190, 145, 150, 84);
    const west = [115, 265, 445, 935].map(camera);
    console.log(
      "Hardware viewer and operator start ticks",
      starts,
      "West lens lit fractions",
      west,
    );
    assert(west[0] > 0.5, "West lens dark before unplug");
    assert(west[1] < 0.05, "West lens still lit while unplugged");
    assert(west[2] > 0.5, "West lens dark after repatching");
    // A missed drop also cuts West. Verify the other camera's purple
    // plug has actually been displaced onto the hook below Desk.
    const swap = readFileSync(dir + "/304");
    let purple = 0;
    for (let y = 607; y < 655; y++)
      for (let x = 954; x < 1005; x++) {
        const pixel = 4 * (1920 * y + x);
        const green = swap[pixel + 1];
        if (
          swap[pixel] > 105 &&
          swap[pixel] > green * 1.2 &&
          swap[pixel + 2] > green * 1.2
        )
          purple++;
      }
    assert(purple > 100, "Drag missed the second camera socket");
    assert(lit(665, 420, 310, 520, 240) < 0.05, "Display still connected");
    assert(lit(690, 820, 515, 155, 85) > 0.5, "Lost the projector");
    assert(west[3] > 0.5, "Failed to refocus the reconnected display");
    console.log("Camera and desktop independently disconnected and restored");
    return;
  }
  async function restartRoom() {
    await browser.close();
    browser = null;
    if (server.exitCode === null && !server.signalCode) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
    return startRoom();
  }
  let editHash;

  async function connectBrowser(grants) {
    const { chromium } = await import("playwright-core");
    browser ??= await chromium.launch({
      headless: !interactive,
      channel: "chrome",
      executablePath: process.env.COMPUTER_CHROME,
      args: ["--enable-unsafe-webgpu"],
    });
    const page = await browser.newPage({
      viewport: { width: 1600, height: recursive ? 940 : 900 },
    });
    if (!interactive) await page.addInitScript(measureOutput);
    if (twinProjects || process.argv.includes("--compare-pcm")) {
      const { capturePatch } =
        await import("../../../libstitch/tests/wall.mjs");
      await page.addInitScript(capturePatch);
      if (twinProjects)
        await page.addInitScript(() => {
          // Run the actual worklet against Chrome's clocked silent sink.
          // The test reads the final mix without opening a speaker.
          window.AudioContext = class extends AudioContext {
            constructor(options) {
              super({ ...options, sinkId: { type: "none" } });
            }
          };
        });
    }
    if (process.argv.includes("--pocket")) {
      await page.addInitScript(() => {
        const post = MessagePort.prototype.postMessage;
        const aligned = new WeakSet();
        window.clockProbe = { updates: 0, early: 0, racks: 0, cues: [] };
        MessagePort.prototype.postMessage = function (msg, ...args) {
          if (
            msg?.type === "clock" &&
            msg.origin > 0 &&
            Number.isFinite(msg.audioOrigin)
          ) {
            aligned.add(this);
            window.clockProbe.updates++;
          }
          if (msg?.type === "patch" && msg.nodes?.includes(0x314b4c43)) {
            window.clockProbe.racks++;
            // Two Step Grids in the duet, each with a cue in control word 3.
            window.clockProbe.cues.push([msg.nodes[18], msg.nodes[28]]);
            if (!aligned.has(this)) window.clockProbe.early++;
          }
          return post.call(this, msg, ...args);
        };
      });
    }
    await page.addInitScript((traceCanvas) => {
      const screen = (window.workstation = {
        draws: 0,
        focus: false,
        error: "",
        cameras: 0,
        playing: false,
      });
      // A projected desktop must not request a spectator's local camera.
      const media = navigator.mediaDevices;
      const open = media.getUserMedia.bind(media);
      media.getUserMedia = async (options) => {
        if (options.video) {
          screen.cameras++;
          throw new DOMException("No camera grant", "NotAllowedError");
        }
        return open(options);
      };
      window.Worker = class extends Worker {
        constructor(...args) {
          if (traceCanvas) {
            const url = new URL(args[0], location.href);
            if (url.protocol !== "blob:") {
              url.searchParams.set("traceCanvas", "1");
              args[0] = url;
            }
          }
          super(...args);
          this.postMessage = (
            (send) =>
            (msg, ...rest) => {
              if (msg.power) this.cart = msg.manifest?.cart_path;
              return send(msg, ...rest);
            }
          )(this.postMessage.bind(this));
          this.addEventListener("message", ({ data }) => {
            if (data.fields && this.cart?.endsWith("/composite.wasm")) {
              screen.composite = data.fields;
            }
            if (data.error || data.fault)
              screen.error = String(data.error || data.fault);
            if (data.controls?.[0] & 0x80000000 && data.checkpoint)
              screen.asset = Array.from(data.checkpoint);
            if (data.controls?.[0] & 0x80000000 && data.controls[0] & 256)
              screen.playing = true;
            if (data.projected) {
              const { w, h, dpr } = data.projected;
              const hits = data.projected.frame.worldEvents
                .filter((e) => e.eventId === 0x31544353)
                .map((e) => {
                  const view = new DataView(new Uint8Array(e.data).buffer);
                  return {
                    a: e.target,
                    k: view.getUint32(0, true),
                    b: view.getUint32(20, true),
                    id: view.getUint32(24, true),
                    x:
                      (view.getFloat32(4, true) + view.getFloat32(12, true)) /
                      2,
                    y:
                      (view.getFloat32(8, true) + view.getFloat32(16, true)) /
                      2,
                  };
                });
              if (hits.length) screen.hits = hits;
              screen.draws++;
              screen.sockets = data.projected.sockets;
              screen.layout = [w, h];
              screen.width = Math.round(w * dpr);
            }
            if (data.frame?.displayFocus != null)
              screen.focus = data.frame.displayFocus > 0;
          });
        }
      };
    }, traceHits);
    const url = new URL(readFileSync(grants.pop(), "utf8").trim());
    if (recursive) url.searchParams.set("desktop", "1");
    await page.goto(url.href);
    if (recursive) {
      await page.waitForFunction(
        () => window.__fbStitchDebug?.catalogCount > 0,
      );
      for (const [name, y, tiles] of [
        ["stitch", 15, 1260],
        ["world", 76, 1242],
      ]) {
        await page.mouse.click(tiles, y, { delay: 100 });
        await page.mouse.click(60, y, { delay: 100 });
        await page.keyboard.type(name, { delay: 110 });
        await page.keyboard.press("Enter");
        if (name === "stitch") {
          await page.waitForFunction(
            () =>
              window.__fbStitchDebug.slots[0]?.workspace &&
              window.__fbStitchDebug.slots[0].texW > 0,
          );
          await page.waitForTimeout(750);
        }
      }
      await page.waitForFunction(
        () =>
          window.workstation.draws > 8 &&
          window.__fbStitchDebug.slots[0]?.workspace?.slots[0]?.texW > 1100,
      );
      await page.mouse.click(806, 460);
      await page.keyboard.press("e", { delay: 110 });
      await page.waitForFunction(
        () =>
          window.workstation.focus &&
          window.workstation.composite?.[4] === 1 &&
          window.__fbStitchDebug.slots[0]?.workspace?.slots[0]?.workspace?.wires
            .length === 10,
      );
      assert.equal(new URL(page.url()).hash, "");
      return page;
    }
    await page.waitForFunction(() => window.workstation.draws > 0);
    await page.keyboard.press("e");
    await page.waitForFunction(
      () =>
        window.workstation.focus &&
        Math.abs(window.workstation.width - 1368) < 7,
    );
    if (interactive) return page;
    await page.setViewportSize({ width: 2880, height: 1620 });
    await page.waitForFunction(
      () => Math.abs(window.workstation.width - 2462.4) < 7,
    );
    return page;
  }
  const expectedProject = [
    "sweep",
    "delay",
    "prism",
    "oscilloscope",
    "speakers",
    "editor",
    "crt",
    "room_camera",
    "datamosh",
    "composite",
    "projector",
    "room_camera",
    "room_camera",
  ];
  const page = mixed ? await connectBrowser(invitations) : null;
  if (process.argv.includes("--ensemble")) {
    assert(page && !recursive, "--ensemble requires --browser");
    const file = process.argv[process.argv.indexOf("--ensemble") + 1];
    if (twinProjects) {
      const { twoSongs } = await import("./two-songs.ts");
      await twoSongs(
        page,
        resolve(file),
        invitations,
        connectBrowser,
        serviceKey,
        player,
        children,
        dir,
      );
      return;
    }
    const send = await page.context().newCDPSession(page);
    for (const type of ["dragEnter", "dragOver", "drop"]) {
      await send.send("Input.dispatchDragEvent", {
        type,
        x: 600,
        y: 380,
        data: { files: [resolve(file)], items: [], dragOperationsMask: 1 },
      });
    }
    const xm = /\.xm$/i.test(file);
    if (interactive) {
      assert(xm, "Choose a local XM module");
      await page.waitForFunction(
        () => window.workstation.asset?.[72] === 69,
        null,
        { timeout: 60000 },
      );
      // Use the same toolbar button as the high-resolution room proof.
      await page.waitForTimeout(800);
      await page.mouse.click(568, 38, { delay: 150 });
      if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
        await page.waitForTimeout(900);
        await page.screenshot({
          path: process.env.COMPUTER_WORKSTATION_CAPTURE,
        });
      }
      const app = spawn(
        resolve(
          process.env.PATTERN_APP ??
            "target/pattern/Pattern.app/Contents/MacOS/Pattern",
        ),
        ["--attach", invitations.pop()],
        { stdio: "inherit" },
      );
      console.log("Workshop live. Save a copy in Pattern before quitting.");
      // Never terminate a document app with unsaved work on browser close.
      await Promise.race([once(app, "exit"), once(page, "close")]);
      app.unref();
      return;
    }
    const sampled = /\.fsng$/i.test(file);
    let expectedPatch;
    if (xm) {
      const capture =
        process.env.COMPUTER_WORKSTATION_CAPTURE ?? dir + "/xm.png";
      await page
        .waitForFunction(xmLoaded, null, { timeout: 60000 })
        .catch(async (e) => {
          await page.screenshot({ path: capture + ".fail.png" });
          console.error(
            await page.evaluate(() => [
              window.workstation.error,
              window.workstation.asset?.length,
              window.workstation.width,
            ]),
          );
          throw e;
        });
      await page.waitForTimeout(800);
      await page.screenshot({ path: capture });
      if (process.argv.includes("--native-peer")) {
        const { click, hit, wire } = await import("./canvas-hits.ts");
        await page.waitForFunction(
          () =>
            window.workstation.error ||
            (window.__fbStitchDebug.slots.some(
              (s) => s.appId === "oscilloscope",
            ) &&
              window.__fbStitchDebug.slots.every(
                (s) => !s.appId || s.texW > 0,
              )),
          null,
          { timeout: 60000 },
        );
        assert.equal(await page.evaluate(() => window.workstation.error), "");
        const ports = await page.evaluate(() =>
          window.__fbStitchDebug.slots
            .filter((s) => s.appId)
            .map((s) => [s.port, s.appId]),
        );
        // A song opens as one project. Wire its outlet to the room monitor
        // before entering the project and focusing its Pattern editor.
        const output = ports.find((p) => p[1] === "oscilloscope")[0];
        const monitor = await page.evaluate(() =>
          window.workstation.sockets.findIndex((d) => d.pin === 4),
        );
        assert(monitor >= 0);
        await click(page, 2);
        await click(page, 24, 24, monitor);
        await click(page, 10);
        const speakers = await page.evaluate(
          () =>
            window.__fbStitchDebug.slots.find((s) => s.appId === "speakers")
              .port,
        );
        await wire(
          page,
          await hit(page, 30, output, 3),
          await hit(page, 31, speakers, 4),
        );
        await click(page, 35, output);
        await click(page, 13, ports.find((p) => p[1] === "pattern")[0]);
        await page.keyboard.press("Alt+m", { delay: 120 });
        await page.waitForTimeout(800);
        expectedPatch = await page.evaluate(() => {
          const { slots, wires } = window.__fbStitchDebug;
          return {
            links: wires.length,
            processors: slots.filter((s) => s.appId && s.appId !== "pattern")
              .length,
            error: window.workstation.error,
          };
        });
        assert.equal(expectedPatch.error, "");
        assert(expectedPatch.links > 0);
      } else await page.mouse.click(1023, 69, { delay: 150 });
      await page.waitForTimeout(900);
      await page.screenshot({ path: capture + ".grid.png" });
      const doc = Buffer.from(await page.evaluate(readScore));
      console.log(
        "XM",
        doc.length,
        "channels",
        doc.readUInt16LE(68),
        "level",
        await page.evaluate(() => window.level?.()),
      );
      writeFileSync(capture + ".xm", doc);
    } else await page.waitForFunction(imported, sampled);
    if (process.argv.includes("--native-pattern")) {
      assert(!sampled);
      const capture =
        process.env.COMPUTER_WORKSTATION_CAPTURE ?? dir + "/native.png";
      const baseline = Buffer.from(await page.evaluate(readScore));
      await page.evaluate(() => {
        window.sourceScore = window.workstation.asset.slice();
      });
      const editor = spawn(
        resolve(
          process.env.PATTERN_APP ??
            "target/pattern/Pattern.app/Contents/MacOS/Pattern",
        ),
        ["--attach", invitations.pop()],
        {
          stdio: "inherit",
          timeout: 55000,
          env: {
            ...process.env,
            PATTERN_TEST_CAPTURE: dir + "/proof",
            PATTERN_TEST_CHANGES: process.argv.includes("--undo") ? "3" : "1",
          },
        },
      );
      children.push(editor);
      const done = once(editor, "exit");
      for (let i = 0; i < 80; i++) {
        await page.waitForTimeout(200);
        assert.equal(editor.exitCode, null, "editor disconnected");
        if (
          await page.evaluate(
            () =>
              window.sourceScore &&
              window.workstation.asset.some(
                (v, index) => v !== window.sourceScore[index],
              ),
          )
        )
          break;
      }
      const edited = Buffer.from(await page.evaluate(readScore));
      console.log(
        "Swift edit reached the wall",
        delta(baseline, edited),
        await page.evaluate(() => [
          window.workstation.error,
          window.workstation.draws,
          document.body.innerText.slice(0, 170),
          window.level?.(),
        ]),
      );
      if (edited.equals(baseline))
        await page.screenshot({ path: capture + ".stalled.png" });
      assert.equal(delta(baseline, edited).length, 1);
      if (xm) {
        for (let i = 0; i < 2; i++) {
          await page.mouse.click(570, 259, { delay: 150 });
          await page.waitForTimeout(250);
        }
      } else {
        await page.mouse.click(862, 1015, { delay: 160 });
        await page.waitForTimeout(400);
        await page.mouse.click(1023, 69, { delay: 150 });
        await page.waitForTimeout(850);
        await page.mouse.click(1030, 350, { delay: 170 });
      }
      if (xm && process.argv.includes("--undo")) {
        await page.waitForFunction(
          () =>
            window.workstation.asset.filter(
              (v, i) => v !== window.sourceScore[i],
            ).length === 2,
        );
        await page.waitForTimeout(700);
        const pair = Buffer.from(await page.evaluate(readScore));
        assert.equal(delta(edited, pair).length, 1);
        const index = delta(edited, pair)[0];
        for (const [key, want] of [
          ["Control+z", edited],
          ["Control+Shift+z", pair],
        ]) {
          await page.keyboard.press(key, { delay: 100 });
          await page
            .waitForFunction(
              ([i, v]) => window.workstation.asset[72 + i] === v,
              [index, want[index]],
              { timeout: 5500 },
            )
            .catch(async (e) => {
              await page.screenshot({ path: capture + ".failed-undo.png" });
              throw e;
            });
          assert.deepEqual(Buffer.from(await page.evaluate(readScore)), want);
          await page.waitForTimeout(400);
        }
        console.log("Browser undo and redo preserved the AppKit edit");
      }
      await page.waitForTimeout(900);
      await page.screenshot({ path: capture + ".edited.png" });
      assert.equal((await done)[0], 0);
      const reply = readFileSync(dir + "/proof.received");
      cpSync(dir + "/proof.mac.png", capture + ".mac.png");
      assert.equal(delta(edited, reply).length, 1);
      assert.equal(delta(baseline, reply).length, 2);
      assert.deepEqual(Buffer.from(await page.evaluate(readScore)), reply);
      console.log(
        "Browser edit returned to Swift",
        delta(edited, reply),
        "both clients agree",
        hash(reply),
      );
      return;
    }
    if (
      xm &&
      !["--compare-pcm", "--native-peer", "--edit-cells"].some((flag) =>
        process.argv.includes(flag),
      )
    )
      return;
    if (process.argv.includes("--native-peer")) {
      assert(sampled || xm, "native comparison needs a sampled module");
      const capture = process.env.COMPUTER_WORKSTATION_CAPTURE;
      const peer = launch("observer", [
        "play",
        "--join",
        invitations.pop(),
        "--headless",
        "--profile",
        "--resolution",
        "1600x900",
        "--quit-after",
        xm ? "1200" : "540",
        ...use(25),

        // A large late join can replay hundreds of ticks before its first submission.
        ...(xm ? ["--capture-at", "540=" + dir + "/before"] : []),
        "--capture-at",
        (xm ? "800=" : "85=") + dir + "/watch",
        ...(capture ? ["--capture-bgra", capture + ".bgra"] : []),
      ]);
      let log = "";
      peer.stdout.on("data", (chunk) => {
        log += chunk;
      });
      const done = once(peer, "exit");
      while (!existsSync(dir + "/watch")) {
        assert(peer.exitCode === null && !peer.signalCode, log.slice(-800));
        await page.waitForTimeout(75);
      }
      const bank = Buffer.from(await page.evaluate(readScore));
      if (xm) {
        // The late joiner stays at the root. Only the editor entered the song.
        // Compare its stereo scope before editing, away from the peer cursor.
        const before = readFileSync(dir + "/before");
        const after = readFileSync(dir + "/watch");
        if (capture) {
          writeFileSync(capture + ".before.bgra", before);
          writeFileSync(capture + ".watch.bgra", after);
        }
        const moved = (x, y, w, h) => {
          for (let row = y; row < y + h; row++) {
            const start = (row * 1600 + x) * 4;
            const end = start + w * 4;
            if (!before.subarray(start, end).equals(after.subarray(start, end)))
              return true;
          }
          return false;
        };
        assert.equal(before.length, 1600 * 900 * 4);
        assert.equal(after.length, before.length);
        const ticks = Array.from(
          log.matchAll(/^capture .* tick (\d+) live /gm),
          (m) => Number(m[1]),
        );
        assert(
          ticks.length === 2 && ticks[1] > ticks[0],
          "scope needs two distinct presented frames",
        );
        assert(moved(230, 213, 295, 38), "live scope stayed frozen");

        await page.keyboard.press("Enter", { delay: 120 });
        await page.waitForFunction(
          (old) =>
            window.workstation.asset.slice(72).some((v, i) => v !== old[i]),
          Array.from(bank),
        );
      } else assert.deepEqual(bank, readFileSync(file));
      if (capture) await page.screenshot({ path: capture });
      assert.equal((await done)[0], 0, log.slice(-800));
      if (capture) writeFileSync(capture + ".observer.log", log);
      if (xm) {
        const { links, processors } = expectedPatch;
        assert.match(
          log,
          new RegExp(
            "display [0-9]+ visible [1-9][0-9]* faults 0 links " +
              links +
              " processors " +
              processors +
              "\\b",
          ),
        );
        assert(Number(log.match(/projected PCM peak (\S+)/)?.[1]) > 0);
        if (process.env.COMPUTER_EXECUTOR === "wasmtime") {
          assert.match(log, /compositor wasmtime native_panes 0/);
          assert.match(
            log,
            /stitch linked false native_validator true native_children 0 native_dsp 0/,
          );
          assert.match(log, /DSP modules [1-9]/);
        } else if (!process.env.COMPUTER_EXECUTOR) {
          assert.match(log, /boot native /);
          assert.match(
            log,
            new RegExp(
              "stitch linked true native_validator true native_children " +
                (processors + 1) +
                " native_dsp " +
                processors +
                "\\b",
            ),
          );
        }
      } else
        assert.match(
          log,
          /display \d+ visible [1-9]\d* faults 0 links 15 processors 12/,
        );
      const checkpoint = Buffer.from(
        await page.evaluate(() => window.workstation.asset),
      );
      if (!xm) assert.deepEqual(checkpoint.subarray(72), bank);
      const digest = hash(checkpoint);
      assert(
        log.includes(
          "panel pattern checkpoint " + checkpoint.length + " " + digest,
        ),
        digest + " " + log.slice(-1050),
      );
      console.log(
        "Chrome document matched native Workshop",
        checkpoint.length,
        digest,
      );
      return;
    }
    if (process.argv.includes("--compare-pcm")) {
      const path = process.argv[process.argv.indexOf("--compare-pcm") + 1];
      const { replayPatch } = await import("../../../libstitch/tests/wall.mjs");
      await page.waitForFunction(() => window.scorePatch?.nodes.length === 120);
      const { nodes, links, blocks } = await page.evaluate(replayPatch);
      const actual = Buffer.concat(blocks.map((s) => Buffer.from(s, "base64")));
      const expected = readFileSync(path);
      writeFileSync(path + ".json", JSON.stringify({ nodes, links }));
      writeFileSync(path + ".web", actual);
      assert.equal(actual.length, expected.length);
      let peak = 0,
        error = 0,
        unequal = 0;
      for (let i = 0; i < actual.length; i += 4) {
        const a = actual.readFloatLE(i),
          b = expected.readFloatLE(i);
        peak = Math.max(peak, Math.abs(a));
        error = Math.max(error, Math.abs(a - b));
        if (a !== b) unequal++;
      }
      console.log("Workshop PCM", {
        nodes: nodes.length / 10,
        links: links.length / 4,
        peak,
        error,
        unequal,
      });
      assert(peak > 0.0001 && error < 1e-6);
      return;
    }
    const peer = await connectBrowser(invitations);
    if (xm)
      await peer.waitForFunction(() => window.workstation.asset?.[72] === 69);
    else await peer.waitForFunction(imported, sampled);
    const baseline = await page.evaluate(readScore);
    if (sampled) assert.deepEqual(Buffer.from(baseline), readFileSync(file));
    assert.deepEqual(await peer.evaluate(readScore), baseline);
    const capture = process.env.COMPUTER_WORKSTATION_CAPTURE;
    if (capture) await page.screenshot({ path: capture });
    if (!sampled && process.argv.includes("--tracker")) {
      await page.mouse.click(862, 1015, { delay: 160 });
      await page.waitForTimeout(400);
      if (capture) await page.screenshot({ path: capture + ".grid.png" });
      await page.mouse.click(1023, 69, { delay: 150 });
      await page.waitForTimeout(850);
      if (capture) await page.screenshot({ path: capture + ".solo.png" });
    }
    if (xm && process.argv.includes("--edit-cells")) {
      // Pull Samples on the late joiner's canvas, leaving the chip voices
      // connected. Both clients must hear the route change, even in solo.
      const clients = [peer, page];
      const sounding = () =>
        Promise.all(
          clients.map((client) =>
            client.waitForFunction(() => window.level?.() > 0.0001),
          ),
        );
      await sounding();
      await peer.mouse.move(1480, 1048);
      await peer.waitForTimeout(250);
      await peer.mouse.click(1480, 1048, { delay: 150 });
      await peer.mouse.move(1390, 1140);
      await peer.waitForTimeout(850);
      for (let i = 0; i < 4; i++) {
        for (const client of clients)
          assert.equal(await client.evaluate(() => window.level()), 0);
        await peer.waitForTimeout(100);
      }
      if (capture) await peer.screenshot({ path: capture + ".off.png" });
      await peer.mouse.move(1075, 958);
      await peer.mouse.down();
      await peer.mouse.move(1878, 878, { steps: 18 });
      await peer.waitForTimeout(170);
      await peer.mouse.up();
      await peer.mouse.move(1380, 1180);
      await sounding();
      if (capture) await peer.screenshot({ path: capture + ".on.png" });
      console.log("Samples unplug and reconnect reached both browser outputs");
      await peer.mouse.click(1023, 69, { delay: 180 });
      await peer.waitForTimeout(900);
      const expected = Buffer.from(baseline);
      let at = 60 + expected.readUInt32LE(60);
      for (let i = 0; i < expected[80]; i++)
        at += expected.readUInt32LE(at) + expected.readUInt16LE(at + 7);
      at += expected.readUInt32LE(at);
      assert(expected.readUInt16LE(68) >= 2);
      for (const index of [at, at + 5])
        expected[index] = 1 + (expected[index] % 96);
      await peer.mouse.click(570, 259, { delay: 150 });
      await peer.waitForTimeout(500);
      await Promise.all([
        page.mouse.click(335, 259, { delay: 150 }),
        peer.mouse.click(570, 259, { delay: 150 }),
      ]);
      for (const client of [page, peer]) {
        await client.waitForFunction(
          ([a, p, q]) =>
            window.workstation.asset[72 + a] === p &&
            window.workstation.asset[77 + a] === q,
          [at, expected[at], expected[at + 5]],
        );
        assert.deepEqual(
          Buffer.from(await client.evaluate(readScore)),
          expected,
        );
      }
      console.log("Concurrent edits survived in both browsers", hash(expected));
    }
    console.log(
      "A late Workshop client mounted the same imported Pattern",
      baseline.length,
    );
    return;
  }
  if (process.argv.includes("--pocket")) {
    assert(page, "--pocket requires --browser");
    const output = process.env.COMPUTER_WORKSTATION_CAPTURE || dir;
    const before = dir + "/pocket-before",
      after = dir + "/pocket-after";
    const observer = launch("observer", [
      "play",
      "--join",
      invitations[0],
      "--headless",
      "--profile",
      "--resolution",
      "2560x1440",
      "--quit-after",
      "500",
      "--key-at",
      "25=8,1",
      "--key-at",
      "28=8,0",
      "--capture-at",
      "80=" + before,
      "--capture-at",
      "470=" + after,
    ]);
    let log = "";
    observer.stdout.on("data", (bytes) => (log += bytes));
    const closed = once(observer, "close");
    while (!existsSync(before)) {
      assert.equal(observer.exitCode, null, log.slice(-350));
      assert.equal(observer.signalCode, null);
      await page.waitForTimeout(25);
    }
    await page.waitForFunction(() => window.level?.() > 0.001);
    const edits = [
      [0, 1],
      [0, 3],
      [0, 8],
      [2, 5],
      [2, 11],
      [3, 2],
      [3, 7],
      [3, 10],
      [3, 14],
    ];
    // Lower grid only, in the fitted 2880x1620 browser viewport.
    for (const [row, col] of edits) {
      await page.mouse.click(959 + col * 19.5, 934 + row * 35, { delay: 60 });
      await page.waitForTimeout(45);
    }
    // Prepare upper B silently. Both the browser and the native observer
    // must keep the lower grid running while the upper grid switches.
    for (const [x, y] of [
      [974, 789],
      [978, 640],
      [1226, 789],
    ]) {
      await page.mouse.click(x, y, { delay: 100 });
      await page.waitForTimeout(95);
    }
    await page.mouse.move(830, 450);
    await page.waitForFunction(() => window.clockProbe.cues.at(-1)?.[0] === 1);
    await page.waitForTimeout(300);
    await page.screenshot({ path: output + "/pocket.png" });
    assert.equal((await closed)[0], 0, log.slice(-450));
    const start = readFileSync(before),
      finish = readFileSync(after);
    if (output !== dir) writeFileSync(output + "/pocket.bgra", finish);
    const clock = await page.evaluate(() => window.clockProbe);
    assert(
      clock.racks && clock.updates > 1 && !clock.early,
      JSON.stringify(clock),
    );
    assert(clock.cues.every(([, lower]) => lower === 0));
    assert.match(log, /faults 0 links 15 processors 8/);
    assert.equal((log.match(/panel pocket playing true/g) ?? []).length, 2);
    assert.match(log, /projected PCM peak 0\.[0-9]*[1-9]/);
    assert(liveBank(start, 827) && !liveBank(start, 866));
    assert(!liveBank(finish, 827) && liveBank(finish, 866));
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 16; col++) {
        const changed = edits.some(([r, c]) => r === row && c === col);
        assert.equal(
          padLit(start, 0, row, col),
          padLit(finish, 0, row, col),
          "upper grid changed",
        );
        assert.equal(
          padLit(start, 1, row, col) !== padLit(finish, 1, row, col),
          changed,
          "lower grid " + row + " / " + col,
        );
      }
    console.log(
      "Pocket duet",
      log.match(/display \d+ visible .+\nprojected PCM peak .+/)?.[0],
      "upper B live, 9 lower edits, 119 other bank A cells unchanged",
    );
    return;
  }
  if (recursive) {
    assert(page, "--recursive requires --browser");
    const output = process.env.COMPUTER_WORKSTATION_CAPTURE || dir;
    const boot = resolve("tools/verify/rack/recursive.kv3");
    const probe = resolve(
      "target/desktop/verify-compositor" +
        (process.platform === "win32" ? ".exe" : ""),
    );
    const peer = spawn(
      probe,
      [boot, output + "/native.bgra", invitations.pop()],
      {
        timeout: 60000,
        stdio: "inherit",
        env: { ...process.env, COMPUTER_DATA_DIR: dir + "/peer" },
      },
    );
    children.push(peer);
    const exit = once(peer, "exit");
    await page.waitForFunction(() => window.workstation.composite[4] === 0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: output + "/peer.png" });
    await page.mouse.click(1010, 649, { delay: 150 });
    await page.waitForFunction(() => window.workstation.composite[4] === 1);
    assert.equal((await exit)[0], 0);
    await page.screenshot({ path: output + "/restored.png" });
    assert.equal(await page.evaluate(() => window.workstation.error), "");
    assert.equal(await page.evaluate(() => window.workstation.cameras), 0);
    console.log(
      "Nested native and browser World panes confirmed both authors' edits",
    );
    return;
  }
  if (process.argv.includes("--concurrent")) {
    assert(page, "--concurrent requires --browser");
    const second = await connectBrowser(invitations);
    const pages = [page, second];

    await Promise.all(pages.map(waitGraph));

    await Promise.all([
      page.mouse.click(1820, 1070, { delay: 90 }),
      drag(second, 1800, 1070, 1910, 1070),
    ]);

    await Promise.all(pages.map((p) => waitFields(p, 0, true)));
    console.log("Two authors merged bypass and opacity");
    await second.mouse.click(2220, 68, { delay: 90 });
    await Promise.all(pages.map((p) => waitFields(p, 0, false)));
    console.log("Undo preserved the other author's bypass");
    // Force distinct, acknowledged gestures. Prediction storage must follow
    // the number of outstanding edits, even after many successive releases.
    for (let i = 0; i < 28; i++) {
      await page.mouse.click(1820, 1070, { delay: 90 });
      try {
        await waitFields(second, (i + 1) % 2, false);
      } catch (error) {
        console.error(
          "Missing field update",
          i + 1,
          await Promise.all(
            pages.map((p) =>
              p.evaluate(() => [
                window.workstation.error,
                window.workstation.composite,
              ]),
            ),
          ),
        );
        throw error;
      }
      await page.waitForTimeout(70);
    }
    console.log("28 successive edits acknowledged");
    await Promise.all([
      drag(page, 1675, 803, 2282, 892),
      drag(second, 1296, 245, 2282, 892),
    ]);

    await page.waitForTimeout(1700);
    const [left, right] = await Promise.all(pages.map(read));
    assert.equal(left.length, 1);
    assert(["crt", "Desk lens"].includes(left[0]), JSON.stringify(left));
    assert.deepEqual(left, right);
    console.log("One projector winner", left);
    if (process.env.COMPUTER_WORKSTATION_CAPTURE)
      await Promise.all(
        pages.map((p, i) =>
          p.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-peer" + i + ".png",
            ),
          }),
        ),
      );
    const fresh = await restartRoom();
    const late = await connectBrowser(fresh.invitations);
    await waitGraph(late);
    await waitFields(late, 1, false);
    assert.deepEqual(await read(late), ["composite"]);
    assert.equal(await late.evaluate(() => window.workstation.cameras), 0);
    console.log(
      "Fresh room started with the authored connections and controls",
    );
    return;
  }
  if (testExecution) {
    assert(page, "--execution requires --browser");
    const { verifyExecution } =
      await import("../../../hosts/web/test/workstation-execution.ts");
    return verifyExecution(page, invitations[0], launch, dir, dirname(player));
  }
  await Promise.all(
    invitations.map(async (file, i) => {
      const args = [
        "play",
        "--join",
        file,
        "--headless",
        "--profile",
        "--resolution",
        "1600x900",
        "--quit-after",
        page ? "1110" : "650",
        "--key-at",
        "25=8,1",
        "--key-at",
        "28=8,0",
        "--capture-at",
        "75=" + dir + "/" + i + "-before",
        ...(page
          ? [
              "--capture-at",
              "205=" + dir + "/0-bypass",
              "--capture-at",
              "355=" + dir + "/0-blend",
              "--capture-at",
              "505=" + dir + "/0-wide",
            ]
          : []),
        "--capture-at",
        (page ? "662=" : "610=") + dir + "/" + i + "-after",
      ];
      if (page)
        args.push(
          "--capture-at",
          "845=" + dir + "/0-desk",
          "--capture-at",
          "995=" + dir + "/0-restored",
        );
      if (!i && !page) {
        // Click + Note in the projected desktop and type into it.
        args.push(
          "--cursor-at",
          "150=1378,38",
          "--button-at",
          "160=1,1",
          "--button-at",
          "163=0,2",
          "--text-at",
          "182=Rotunda check",
        );
      }
      const child = launch("viewer" + i, args);
      let log = "";
      child.stdout.on("data", (chunk) => {
        log += chunk;
      });
      const done = once(child, "exit");
      if (page) {
        async function peerCapture(name) {
          while (!existsSync(dir + "/0-" + name)) {
            assert(
              child.exitCode === null && !child.signalCode,
              log.slice(-500),
            );
            await page.waitForTimeout(25);
          }
        }
        await peerCapture("before");
        // A larger viewer joining the same document gets its own raster.
        const view = await page.evaluate(() => window.workstation);
        assert.deepEqual(view.layout, [1280, 800]);
        assert(Math.abs(view.width - 2462.4) < 7, JSON.stringify(view));
        await page.waitForFunction(
          () => window.__fbStitchDebug?.wires.length === 10,
        );
        const projectState = await page.evaluate(() =>
          window.__fbStitchDebug.slots.map((s) => s.appId),
        );
        assert.deepEqual(projectState, expectedProject);
        // Start Sweep in the shared project, without forwarding raw input.
        if (process.env.COMPUTER_WORKSTATION_CAPTURE)
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-patch.png",
            ),
          });
        assert.deepEqual(
          view.sockets.map(({ name, pin, image }) => [name, pin, image !== 0]),
          [
            ["West lens", 5, true],
            ["Desk lens", 5, true],
            ["East throw", 6, false],
            ["Monitor", 4, false],
            ["Room feed", 5, false],
          ],
        );
        await page.waitForFunction(
          () => {
            const slots = window.__fbStitchDebug?.slots ?? [];
            return (
              slots.some(
                (s) => s.appId === "room_camera" && s.terminal === "West lens",
              ) &&
              slots.some(
                (s) => s.appId === "room_camera" && s.terminal === "Desk lens",
              ) &&
              slots.some(
                (s) => s.appId === "projector" && s.terminal === "East throw",
              ) &&
              slots.some(
                (s) => s.appId === "speakers" && s.terminal === "Monitor",
              )
            );
          },
          null,
          { timeout: 8000 },
        );
        assert.notEqual(view.sockets[0].image, view.sockets[1].image);
        console.log("Initial Composite", view.composite);
        await page.mouse.click(1820, 1070, { delay: 100 });
        await peerCapture("bypass");
        console.log(
          "Bypassed",
          await page.evaluate(() => window.workstation.composite),
        );
        await page.mouse.click(1820, 1070, { delay: 100 });
        await page.mouse.move(1800, 1070);
        await page.mouse.down();
        await page.mouse.move(1910, 1070, { steps: 12 });
        await page.mouse.up();
        await peerCapture("blend");
        console.log(
          "Mixed",
          await page.evaluate(() => window.workstation.composite),
        );
        if (process.env.COMPUTER_WORKSTATION_CAPTURE)
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-blend.png",
            ),
          });
        // Compare like camera frames. The initial mix contains an animated
        // CRT which continues running while we patch around it.
        await connectMain("datamosh", 1402, 1164);
        await peerCapture("wide");
        // Add one point to the six-point Sweep patch before starting playback.
        assert.equal(view.asset?.length, 128);
        await page.mouse.click(963, 562, { delay: 100 });
        await page.waitForFunction(
          () => window.workstation.asset?.length === 136,
          null,
          { timeout: 5000 },
        );
        editHash = hash(await page.evaluate(() => window.workstation.asset));
        await page.mouse.click(904, 649, { delay: 100 });
        await page.waitForFunction(() => window.workstation.playing);
        await page.waitForFunction(() => window.level?.() > 0.005, null, {
          timeout: 6000,
        });
        // Replace the camera path with the live CRT using the physical
        // output jack. The compositor should keep both of its own feeds.
        async function connectMain(source, x, y) {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.waitForTimeout(90);
          await page.mouse.move(2282, 892, { steps: 12 });
          await page.waitForTimeout(90);
          await page.mouse.up();
          await page
            .waitForFunction(
              (imageSource) => {
                const { wires, slots } = window.__fbStitchDebug;
                const connected = (id, socket) =>
                  wires.some(
                    (w) =>
                      (slots[w.srcPort]?.terminal ??
                        slots[w.srcPort]?.appId) === id &&
                      slots[w.dstPort]?.appId === "projector" &&
                      w.dstSocket === socket,
                  );
                return (
                  wires.length === 10 &&
                  connected(imageSource, 0) &&
                  wires.filter((w) => slots[w.dstPort]?.appId === "projector")
                    .length === 1 &&
                  wires.some(
                    (w) =>
                      slots[w.srcPort]?.appId === "crt" &&
                      slots[w.dstPort]?.appId === "composite" &&
                      w.dstSocket === 1,
                  )
                );
              },
              source,
              { timeout: 5000 },
            )
            .catch(async (error) => {
              console.error(
                "Missing projector change",
                source,
                await page.evaluate(() => [
                  window.workstation.error,
                  window.__fbStitchDebug.wires,
                ]),
              );
              throw error;
            });
        }
        await connectMain("crt", 1675, 803);
        await page.mouse.move(2480, 68);
        await page.mouse.click(2480, 68, { delay: 100 });
        await page.waitForTimeout(200);
        await page.keyboard.type("Rotunda check", { delay: 50 });
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE,
          });
        }
        await peerCapture("after");
        // The second input is discovered from the room, absent from the
        // project template and deliberately close to the first camera.
        await connectMain("Desk lens", 1296, 245);
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.waitForTimeout(250);
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-desk.png",
            ),
          });
        }
        await peerCapture("desk");
        await connectMain("datamosh", 1402, 1164);
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.waitForTimeout(250);
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-restored.png",
            ),
          });
        }
        // This edit must disappear when the room stops.
        await peerCapture("restored");
        await connectMain("composite", 1942, 1115);
        await connectMain("Desk lens", 1296, 245);
        if (process.env.COMPUTER_WORKSTATION_CAPTURE)
          await page.mouse.move(960, 810);
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !window.workstation.focus);
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.waitForTimeout(500);
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-room.png",
            ),
          });
          // Look across the chamber from the monitor to the actual receiving surface.
          await page.mouse.move(960, 810);
          await page.mouse.move(1820, 753, { steps: 18 });
          await page.waitForTimeout(450);
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-beam.png",
            ),
          });
        }
        assert.equal(await page.evaluate(() => window.workstation.error), "");
        assert.equal(await page.evaluate(() => window.workstation.cameras), 0);
      }
      const [status] = await done;
      assert.equal(status, 0, log.slice(-500));
      const projection = log.match(/projection (\d+) (\d+) layout 1280 800/);
      assert(
        projection && Math.abs(+projection[1] - 1368) < 7,
        log.slice(-500),
      );
      assert.match(
        log,
        /display \d+ visible \d+ faults 0 links 10 processors 5/,
      );
      // Native and portable walls produce the same image. Check the actual
      // executor of each native peer independently of the pixel assertions.
      const execution = log.match(
        /^stitch linked true native_validator true native_children (\d+) native_dsp 5$/m,
      );
      assert(
        execution,
        log.match(/^stitch linked.*$/m)?.[0] ?? "Missing native profile",
      );
      assert.equal(Number(execution[1]), expectedProject.length);
      // Parent controls are extracted during validation. Their original
      // bytes still count, while the validator's command index does not.
      const totals = new Map();
      for (const [, source, bytes] of log.matchAll(
        /^tx_op (\w+) \d+ \S+ \d+ (\d+)$/gm,
      )) {
        totals.set(source, (totals.get(source) ?? 0) + Number(bytes));
      }
      for (const source of ["world", "stitch", "children"]) {
        const row = log.match(
          new RegExp(`^tx ${source} calls \\d+ bytes (\\d+)`, "m"),
        );
        assert(row && Number(row[1]) > 0, source);
        assert.equal(totals.get(source), Number(row[1]), source);
      }
      if (page) {
        assert.match(log, /panel sweep playing true/);
        assert(
          log.toLowerCase().includes("panel sweep checkpoint 136 " + editHash),
          log.slice(-750),
        );
        const peak = Number(log.match(/projected PCM peak (\S+)/)?.[1]);
        assert(peak > 0.005 && peak <= 1, "native mix peak " + peak);
        console.log("Native projected PCM peak", peak);
      }
    }),
  );
  assert(!existsSync(dir + "/server/worlds/world/workshop/canvas.scd"));
  // A late native peer may already have replayed the note at its first
  // capture. Check its text against the author's glyph mask in that case.
  const author = mixed ? null : readFileSync(dir + "/0-after");
  for (let i = 0; i < invitations.length; i++) {
    const before = readFileSync(dir + "/" + i + "-before");
    const after = readFileSync(dir + "/" + i + "-after");
    if (!i && process.env.COMPUTER_NATIVE_CAPTURE)
      writeFileSync(process.env.COMPUTER_NATIVE_CAPTURE, after);
    if (i && process.env.COMPUTER_NATIVE_CAPTURE)
      writeFileSync(process.env.COMPUTER_NATIVE_CAPTURE + ".peer.bgra", after);
    let changed = 0,
      ink = 0,
      mismatch = 0;
    // The template is fitted to a 1280x800 logical desktop. Test the ink
    // itself, away from the close button and the animated video behind it.
    const left = mixed ? 1254 : 1360;
    const top = 815;
    for (let y = top; y < top + 11; y++) {
      for (let x = left; x < left + 80; x++) {
        const at = (y * 1600 + x) * 4;
        const written = after[at] > 130;
        if (before[at] > 130 !== written) changed++;
        if (written) ink++;
        if (author && author[at] > 130 !== written) mismatch++;
      }
    }
    if (mixed) {
      // Sample the same part of the single projected image. The CRT's
      // moving trace has strong chroma against the muted room camera.

      const reference = readFileSync(dir + "/0-wide");
      const original = trace(reference),
        rewired = trace(after);
      assert(rewired > original + 150, JSON.stringify({ original, rewired }));
      const desk = readFileSync(dir + "/0-desk");
      const back = readFileSync(dir + "/0-restored");
      const restored = trace(back);
      // Two instances of the same adapter must use different room images.
      // Compare a crop away from the title bar.
      const difference = (frame) => {
        let changedPixels = 0;
        for (let y = 472; y < 526; y++)
          for (let x = 1290; x < 1420; x++) {
            const pixelOffset = (1600 * y + x) * 4;
            if (
              Math.abs(frame[pixelOffset + 1] - reference[pixelOffset + 1]) > 16
            )
              changedPixels++;
          }
        return changedPixels;
      };
      // The camera now sees the visitors, and DataMosh has temporal history.
      // Compare the CRT's saturated trace with both camera-only routes.
      const bypass = trace(readFileSync(dir + "/0-bypass"));
      const blend = trace(readFileSync(dir + "/0-blend"));
      console.log("Peer trace pixels", { original, bypass, blend, rewired });
      assert(
        Math.abs(bypass - original) < 100 &&
          blend > Math.max(original, bypass) + 150,
        "Composite controls did not propagate",
      );
      const mixedPixels = difference(before);
      const closeup = difference(desk),
        wide = difference(back);
      assert(closeup > wide + 150, JSON.stringify({ closeup, wide }));
      assert(mixedPixels > wide + 150, JSON.stringify({ mixedPixels, wide }));
      console.log("Native picture pixels changed from wide view", {
        mixedPixels,
        closeup,
        wide,
      });
      assert(
        restored < original + 150,
        JSON.stringify({ original, rewired, restored }),
      );
      console.log(
        "Native projector CRT pixels",
        original,
        "→",
        rewired,
        "→",
        restored,
      );
    }
    const details = JSON.stringify({ viewer: i, changed, ink, mismatch });
    if (!i) assert(changed > 50, details);
    assert(ink > 50 && mismatch === 0, details);
  }
  if (mixed) {
    const fresh = await restartRoom();
    const late = await connectBrowser(fresh.invitations);
    const peer = launch("newcomer", [
      "play",
      "--join",
      fresh.invitations[0],
      "--headless",
      "--resolution",
      "1600x900",
      "--quit-after",
      "420",
      "--key-at",
      "25=8,1",
      "--key-at",
      "28=8,0",
    ]);
    let output = "";
    peer.stdout.on("data", (b) => (output += b));
    const finished = once(peer, "exit");
    await late.waitForFunction(
      () => {
        const fields = window.workstation.composite;
        const graph = window.__fbStitchDebug;
        return (
          window.workstation.asset?.length === 128 &&
          graph?.wires.length === 10 &&
          graph.wires.some(
            (w) =>
              graph.slots[w.srcPort]?.appId === "composite" &&
              graph.slots[w.dstPort]?.terminal === "East throw",
          ) &&
          fields?.[4] === 1 &&
          Math.abs(
            new Float32Array(new Uint32Array([fields[9]]).buffer)[0] - 0.35,
          ) < 0.01
        );
      },
      null,
      { timeout: 10000 },
    );
    assert.equal(await late.evaluate(() => window.workstation.cameras), 0);
    if (process.env.COMPUTER_WORKSTATION_CAPTURE)
      await late.screenshot({
        path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
          /\.png$/,
          "-rejoined.png",
        ),
      });
    // Patch the tracker's Stereo jack straight to the physical monitor.
    // No explicit adapter launch, terminal index or raw PCM on the wire.
    await late.mouse.click(1030, 69, { delay: 150 });
    await late.waitForTimeout(500);
    await late.mouse.click(867, 723, { delay: 150 });
    await late.mouse.move(2094, 914);
    await late.mouse.down();
    await late.mouse.move(1256, 1432, { steps: 14 });
    await late.waitForTimeout(100);
    await late.mouse.up();
    await late.waitForFunction(
      () => {
        const { slots, wires } = window.__fbStitchDebug;
        return (
          wires.length === 10 &&
          wires.some(
            (w) =>
              slots[w.srcPort]?.appId === "tracker_out" &&
              slots[w.dstPort]?.terminal === "Monitor",
          )
        );
      },
      null,
      { timeout: 6000 },
    );
    await late.waitForTimeout(500);
    await late.waitForFunction(() => window.level?.() === 0, null, {
      timeout: 6000,
    });
    await late.mouse.click(705, 636, { delay: 150 });
    await late.waitForFunction(
      () => window.level?.() > 0.001 && window.workstation.asset?.length > 200,
      null,
      { timeout: 6000 },
    );
    const score = await late.evaluate(() => window.workstation.asset);
    if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
      await late.screenshot({
        path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
          /\.png$/,
          "-tracker.png",
        ),
      });
    }
    assert.equal((await finished)[0], 0, output.slice(-700));
    assert.match(output, /panel sweep checkpoint 128 /);
    assert.match(output, /faults 0 links 10 processors 6/);
    assert.match(output, /panel tracker_out playing true/);
    assert(
      output
        .toLowerCase()
        .includes(
          "panel tracker_out checkpoint " + score.length + " " + hash(score),
        ),
      output.slice(-850),
    );
    const peak = Number(output.match(/projected PCM peak (\S+)/)?.[1]);
    assert(peak > 0.001 && peak <= 1, output.slice(-850));
    console.log(
      "Shared tracker to physical Monitor",
      peak,
      score.length,
      hash(score),
    );
    console.log("Chrome and native started a fresh Workshop patch");
  }
  console.log(
    mixed
      ? "Browser wrote a shared Stitch note visible on native"
      : "Two native viewers focused Stitch and rendered the shared note",
  );
}

try {
  await verify();
} finally {
  await browser?.close();
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const ended = once(child, "exit");
      child.kill();
      await ended;
    }),
  );
  rmSync(dir, { recursive: true, force: true });
}
