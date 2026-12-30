// From computer, run node tools/verify/network/workstation.mjs target/workshop/native/player [--browser]
import assert from "node:assert/strict";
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
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const mixed = process.argv.includes("--browser");
let browser;
const player = resolve(process.argv[2]);
const dir = mkdtempSync(resolve("target/workstation-"));
const project = dir + "/project";
const children = [];
function launch(profile, args) {
  const proc = spawn(player, args, {
    timeout: 60000,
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

try {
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
  let page;
  if (mixed) {
    const { chromium } =
      await import("../../../hosts/web/node_modules/playwright-core/index.mjs");
    browser = await chromium.launch({
      channel: "chrome",
      executablePath: process.env.COMPUTER_CHROME,
      args: ["--enable-unsafe-webgpu"],
    });
    page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.addInitScript(() => {
      const screen = (window.workstation = {
        draws: 0,
        focus: false,
        error: "",
        cameras: 0,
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
          super(...args);
          this.addEventListener("message", ({ data }) => {
            if (data.error || data.fault)
              screen.error = String(data.error || data.fault);
            if (data.projected) {
              const { w, h, dpr } = data.projected;
              screen.draws++;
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
        "400",
        "--key-at",
        "25=8,1",
        "--key-at",
        "28=8,0",
        "--capture-at",
        "75=" + dir + "/" + i + "-before",
        "--capture-at",
        "372=" + dir + "/" + i + "-after",
      ];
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
        // Wait for the peer to finish replay before authoring the note.
        while (!existsSync(dir + "/0-before")) {
          assert(child.exitCode === null && !child.signalCode, log.slice(-500));
          await page.waitForTimeout(30);
        }
        // A larger viewer joining the same document gets its own raster.
        const view = await page.evaluate(() => window.workstation);
        assert.deepEqual(view.layout, [1280, 800]);
        assert(Math.abs(view.width - 2462.4) < 7, JSON.stringify(view));
        await page.mouse.move(2480, 68);
        await page.mouse.click(2480, 68, { delay: 100 });
        await page.waitForTimeout(200);
        await page.keyboard.type("Rotunda check", { delay: 50 });
        if (process.env.COMPUTER_WORKSTATION_CAPTURE) {
          await page.screenshot({
            path: process.env.COMPUTER_WORKSTATION_CAPTURE,
          });
        }
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !window.workstation.focus);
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
      assert.match(log, /display \d+ visible \d+ faults 0/);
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
    let changed = 0,
      ink = 0,
      mismatch = 0;
    for (let y = 740; y < 850; y++) {
      for (let x = mixed ? 910 : 1190; x < (mixed ? 1170 : 1450); x++) {
        const at = (y * 1600 + x) * 4;
        if (
          y >= 748 &&
          y < 768 &&
          x >= (mixed ? 919 : 1198) &&
          x < (mixed ? 1040 : 1320)
        ) {
          if (after[at] > 130) ink++;
          if (author && after[at] > 130 !== author[at] > 130) mismatch++;
        }
        if (Math.abs(before[at] - after[at]) > 8) changed++;
      }
    }
    const details = JSON.stringify({ viewer: i, changed, ink, mismatch });
    if (!i) assert(changed > 10000, details);
    assert(ink > 50 && mismatch === 0, details);
  }
  console.log(
    mixed
      ? "Browser wrote a shared Stitch note visible on native"
      : "Two native viewers focused Stitch and rendered the persisted note",
  );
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
