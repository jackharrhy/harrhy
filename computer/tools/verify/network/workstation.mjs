// From computer, run node tools/verify/network/workstation.mjs target/workshop/native/player [--browser]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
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

const mixed = process.argv.includes("--browser");
let browser;
const player = resolve(process.argv[2]);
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
    timeout: 180000,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      COMPUTER_PROJECT_DIR: project,
      COMPUTER_ENGINE_DIR: resolve("engine"),
      COMPUTER_DATA_DIR: dir + "/" + profile,
      COMPUTER_ROOM_ID: "",
    },
  });
  children.push(proc);
  return proc;
}

async function verify() {
  cpSync(resolve("../games/world"), project, { recursive: true });
  // Isolate the input and projection test from the walk to the screen.
  const map = project + "/data/maps/workshop/map.fmap";
  let seat = 0;
  const fixture = readFileSync(map, "utf8").replace(
    /role = "player" pos = vec3\([^)]+\)/g,
    () => 'role = "player" pos = vec3(' + (seat++ - 1) * 1.2 + ",0,-3.8)",
  );
  assert.equal(seat, 3);
  writeFileSync(map, fixture);
  async function startRoom() {
    const server = launch("server", [
      "serve",
      "--map",
      "workshop",
      "--players",
      "2",
    ]);
    const invitations = [];
    for await (const line of createInterface({ input: server.stdout })) {
      const file = line.match(/--join "([^"]+)"/)?.[1];
      if (file) invitations.push(file);
      if (invitations.length === 2) break;
    }
    assert.equal(invitations.length, 2);
    return { server, invitations };
  }
  const { server, invitations } = await startRoom();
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
  const hash = (bytes) =>
    createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  async function connectBrowser(invitations) {
    const { chromium } =
      await import("../../../hosts/web/node_modules/playwright-core/index.mjs");
    browser ??= await chromium.launch({
      channel: "chrome",
      executablePath: process.env.COMPUTER_CHROME,
      args: ["--enable-unsafe-webgpu"],
    });
    const page = await browser.newPage({
      viewport: { width: 1600, height: 900 },
    });
    await page.addInitScript(() => {
      const screen = (window.workstation = {
        draws: 0,
        focus: false,
        error: "",
        cameras: 0,
        playing: false,
      });
      // Observe the real worklet while keeping verification inaudible.
      const connect = AudioWorkletNode.prototype.connect;
      AudioWorkletNode.prototype.connect = function (dest, ...args) {
        if (dest !== this.context.destination)
          return connect.call(this, dest, ...args);
        const meter = this.context.createAnalyser(),
          silence = this.context.createGain();
        silence.gain.value = 0;
        connect.call(this, meter);
        meter.connect(silence).connect(dest);
        const pcm = new Float32Array(meter.fftSize);
        window.level = () => {
          meter.getFloatTimeDomainData(pcm);
          return Math.max(...pcm.map(Math.abs));
        };
        return dest;
      };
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
    });
    await page.goto(readFileSync(invitations.pop(), "utf8").trim());
    await page.waitForFunction(() => window.workstation.draws > 0);
    await page.keyboard.press("e");
    await page.waitForFunction(
      () =>
        window.workstation.focus &&
        Math.abs(window.workstation.width - 1368) < 7,
    );
    await page.setViewportSize({ width: 2880, height: 1620 });
    await page.waitForFunction(
      () => Math.abs(window.workstation.width - 2462.4) < 7,
    );
    return page;
  }
  const page = mixed ? await connectBrowser(invitations) : null;
  if (process.argv.includes("--concurrent")) {
    assert(page, "--concurrent requires --browser");
    const second = await connectBrowser(invitations);
    const pages = [page, second];
    const waitGraph = async (p) =>
      p.waitForFunction(
        () =>
          window.__fbStitchDebug?.wires.length === 10 &&
          window.workstation.composite?.length === 10,
        null,
        { timeout: 15000 },
      );
    await Promise.all(pages.map(waitGraph));
    const drag = async (p, x, y, bx, by) => {
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.waitForTimeout(110);
      await p.mouse.move(bx, by, { steps: 15 });
      await p.waitForTimeout(150);
      await p.mouse.up();
    };
    await Promise.all([
      page.mouse.click(1820, 1070, { delay: 90 }),
      drag(second, 1800, 1070, 2075, 1070),
    ]);
    const waitFields = async (p, enabled, high) =>
      p.waitForFunction(
        ({ enabled, high }) => {
          const f = window.workstation.composite;
          const amount = new Float32Array(new Uint32Array([f[9]]).buffer)[0];
          return (
            f[4] === enabled &&
            (high ? amount > 0.85 : Math.abs(amount - 0.35) < 0.01)
          );
        },
        { enabled, high },
        { timeout: 7000 },
      );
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
      drag(page, 1749, 649, 2282, 892),
      drag(second, 597, 561, 2282, 892),
    ]);
    const read = async (p) =>
      p.evaluate(() => {
        const { slots, wires } = window.__fbStitchDebug;
        return wires
          .filter((w) => slots[w.dstPort].appId === "projector")
          .map((w) => slots[w.srcPort].terminal || slots[w.srcPort].appId);
      });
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
    await waitFields(late, 0, false);
    await late.waitForFunction(
      (winner) => {
        const { slots, wires } = window.__fbStitchDebug;
        return wires.some(
          (w) =>
            slots[w.dstPort].appId === "projector" &&
            (slots[w.srcPort].terminal || slots[w.srcPort].appId) === winner,
        );
      },
      left[0],
      { timeout: 5000 },
    );
    assert.deepEqual(await read(late), left);
    assert.equal(await late.evaluate(() => window.workstation.cameras), 0);
    console.log("Restart retained the winner and both controls");
    return;
  }
  if (process.argv.includes("--execution")) {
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
        const project = await page.evaluate(() =>
          window.__fbStitchDebug.slots.map((s) => s.appId),
        );
        assert.deepEqual(project, [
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
        ]);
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
        await page.mouse.move(2075, 1070, { steps: 12 });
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
        await connectMain("datamosh", 1389, 1134);
        await peerCapture("wide");
        // Add one point to the six-point Sweep patch before starting playback.
        assert.equal(view.asset?.length, 128);
        await page.mouse.click(807, 345, { delay: 100 });
        await page.waitForFunction(
          () => window.workstation.asset?.length === 136,
          null,
          { timeout: 5000 },
        );
        editHash = hash(await page.evaluate(() => window.workstation.asset));
        await page.mouse.click(738, 450, { delay: 100 });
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
              (source) => {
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
                  connected(source, 0) &&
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
        await connectMain("crt", 1749, 649);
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
        await connectMain("Desk lens", 597, 561);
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
        await connectMain("datamosh", 1389, 1134);
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.waitForTimeout(250);
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE.replace(
              /\.png$/,
              "-restored.png",
            ),
          });
        }
        // Leave a non-template connection in the saved document.
        await peerCapture("restored");
        await connectMain("composite", 2103, 1070);
        await connectMain("Desk lens", 597, 561);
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
  const saved = readFileSync(dir + "/server/worlds/world/workshop/canvas.scd");
  assert(saved.includes("Rotunda ") && saved.includes("check"));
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
    const left = mixed ? 1188 : 1328;
    const top = 803;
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
      const trace = (frame) => {
        let pixels = 0;
        for (let y = 472; y < 526; y++)
          for (let x = 1290; x < 1420; x++) {
            const i = (1600 * y + x) * 4;
            const b = frame[i],
              g = frame[i + 1],
              r = frame[i + 2];
            if (Math.max(r, g, b) - Math.min(r, g, b) > 65) pixels++;
          }
        return pixels;
      };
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
        let changed = 0;
        for (let y = 472; y < 526; y++)
          for (let x = 1290; x < 1420; x++) {
            const i = (1600 * y + x) * 4;
            if (Math.abs(frame[i + 1] - reference[i + 1]) > 16) changed++;
          }
        return changed;
      };
      const bypass = difference(readFileSync(dir + "/0-bypass"));
      const blend = trace(readFileSync(dir + "/0-blend"));
      console.log("Peer bypass and blended pixels", { bypass, blend });
      assert(
        bypass < 100 && blend > original + 150,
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
      () =>
        window.workstation.asset?.length === 136 &&
        window.__fbStitchDebug?.wires.length === 10 &&
        window.__fbStitchDebug.wires.some(
          (w) =>
            window.__fbStitchDebug.slots[w.srcPort]?.terminal === "Desk lens" &&
            window.__fbStitchDebug.slots[w.dstPort]?.terminal ===
              "East throw" &&
            w.dstSocket === 0,
        ),
      null,
      { timeout: 10000 },
    );
    assert.equal(
      hash(await late.evaluate(() => window.workstation.asset)),
      editHash,
    );
    await late.waitForFunction(
      () => {
        const fields = window.workstation.composite;
        return (
          fields &&
          fields[4] === 1 &&
          new Float32Array(new Uint32Array([fields[9]]).buffer)[0] > 0.85
        );
      },
      null,
      { timeout: 5000 },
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
    await late.mouse.click(763, 564, { delay: 150 });
    await late.mouse.move(2212, 791);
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
    await late.mouse.click(705, 501, { delay: 150 });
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
    assert(
      output.toLowerCase().includes("panel sweep checkpoint 136 " + editHash),
      output.slice(-700),
    );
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
    console.log(
      "Chrome and native recovered the edited Sweep patch after room restart",
      editHash,
    );
  }
  console.log(
    mixed
      ? "Browser wrote a shared Stitch note visible on native"
      : "Two native viewers focused Stitch and rendered the persisted note",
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
