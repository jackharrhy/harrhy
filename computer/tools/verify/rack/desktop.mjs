// Exercise the real input and compositor path in a fresh, isolated browser.
import { measureOutput } from "./output-meter.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { loadLibrary } from "../../../hosts/web/src/machine.ts";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { serve } from "../../../hosts/web/scripts/serve.ts";

const root = resolve(process.argv[2] ?? "target/desktop/play");
const output = resolve(process.argv[3] ?? "target/rack/desktop");
mkdirSync(output, { recursive: true });
const { apps } = JSON.parse(readFileSync(resolve(root, "boot.json")));
const ids = apps.map((a) => a.id);
const server = createServer(serve(root)).listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.COMPUTER_BROWSER_CHANNEL || "chrome",
    headless: true,
    args: ["--mute-audio"],
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  // Inspect only the binaries selected by the current catalog. Developer
  // installs can also hold older, unrelated content-addressed builds.
  const mounted = await loadLibrary(origin);
  const probes = [...mounted].filter(([path]) => path.startsWith("lib/font/"));
  probes.push([
    "Spleen",
    mounted.get("lib/bitmap/spleen").subarray(0, 95 * 16),
  ]);
  probes.push([
    "Unifont",
    readFileSync("sdk/odin/vector/unicode/glyphs.bin").subarray(0, 4096),
  ]);
  const native = resolve(root, "../native");
  const ext = { darwin: "dylib", linux: "so", win32: "dll" }[process.platform];
  let checked = 0;
  function inspectBinary(path) {
    const data = readFileSync(path);
    for (const [name, probe] of probes)
      assert(!data.includes(probe), path + " embeds " + name);
    checked++;
  }
  for (const { id, cart_sha256 } of apps) {
    inspectBinary(
      resolve(root, id === "stitch" ? "stitch.wasm" : "apps/" + id + ".wasm"),
    );
    if (existsSync(native)) {
      const receipt = readFileSync(
        resolve(native, cart_sha256 + ".kv3"),
        "utf8",
      );
      const hash = receipt.match(/library="([a-f0-9]{64})"/)?.[1];
      assert(hash, "Missing native receipt for " + id);
      inspectBinary(resolve(native, hash + "." + ext));
    }
  }
  console.log("Verified external fonts in", checked, "catalog binaries");
  // Compare the glyphs, excluding the moving controls. An unavailable master,
  // stale resident GPU slot or slider-only update must fail this proof.
  const typePage = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
  });
  await typePage.goto(origin + "/#canvas=ensemble");
  await typePage.waitForFunction(
    () => window.__fbStitchDebug?.wires.length >= 14,
  );
  const press = async (x, y) => {
    await typePage.mouse.click(x, y, { delay: 100 });
    await typePage.waitForTimeout(300);
  };
  const sample = (mono) =>
    typePage.screenshot({
      clip: { x: 1590, y: mono ? 112 : 75, width: 286, height: mono ? 23 : 35 },
    });
  await press(1716, 16);
  const normal = await sample(false),
    mono = await sample(true);
  await press(1818, 181);
  const heavy = await sample(false);
  assert.notDeepEqual(heavy, normal, "Inter weight");
  await press(1830, 240);
  const optical = await sample(false);
  assert.notDeepEqual(optical, heavy, "Inter optical size");
  await press(1792, 56);
  assert.notDeepEqual(await sample(false), optical, "Inter italic");
  assert.deepEqual(await sample(true), mono, "Inter must leave Mono alone");
  await press(1850, 299);
  assert.notDeepEqual(await sample(true), mono, "Plex Mono weight");
  await typePage.screenshot({ path: resolve(output, "typography.png") });
  await press(1860, 54);
  assert.deepEqual(await sample(false), normal, "Restore mounted Inter");
  assert.deepEqual(await sample(true), mono, "Restore mounted Mono");
  await typePage.close();
  console.log("Live type, optical size, italic, Mono and reset passed");
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  page.setDefaultTimeout(12000);
  await page.addInitScript(measureOutput);
  await page.addInitScript(() => {
    window.bound = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (msg, ...options) {
      if (msg.power && msg.library) {
        const lib = msg.library;
        window.bound.push({
          italic:
            lib.has("lib/font/italic.fvec") &&
            lib.get("mnt/font/ui.fvec") === lib.get("lib/font/italic.fvec"),
          bond:
            lib.has("lib/theme/bond.fgs1") &&
            lib.get("mnt/theme/active.fgs1") === lib.get("lib/theme/bond.fgs1"),
        });
      }
      return send.call(this, msg, ...options);
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (
      /Computer fault|Child workspace|Stitch child slot|WebGPU error/.test(
        m.text(),
      )
    )
      errors.push(m.text());
  });
  const snap = async (name) => {
    await page.mouse.move(1170, 700);
    await page.waitForTimeout(200);
    await page.screenshot({ path: resolve(output, name + ".png") });
  };
  const click = async (x, y = 15) => {
    await page.mouse.click(x, y, { delay: 55 });
    await page.waitForTimeout(180);
  };
  const drag = async (x, y, u, v) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(u, v, { steps: 16 });
    await page.waitForTimeout(90);
    await page.mouse.up();
  };
  const inspect = () => page.evaluate(() => window.__fbStitchDebug);
  const ready = async (names) => {
    await page.waitForFunction(
      (appNames) =>
        appNames.every((id) =>
          window.__fbStitchDebug?.slots.some(
            (s) => s.appId === id && s.texW > 0,
          ),
        ),
      names,
      { timeout: 30000 },
    );
    const state = await inspect();
    assert.equal(state.catalogCount, ids.length);
    assert.equal(state.slots.length, names.length);
    return state.slots.map((s) => [s.appId, s.handle, s.epoch]);
  };
  const launch = async (id) => {
    await click(55);
    await page.keyboard.type(id, { delay: 40 });
    await page.keyboard.press("Enter");
  };
  let count = 0;
  const start = (hash) =>
    page.goto(origin + "/?profile=check-" + ++count + "#" + hash);
  try {
    const patch = ["prism", "crt"];
    // The same pin pair in screen coordinates in the three starting layouts.
    for (const [layout, from, to] of [
      ["tiles", [616, 527], [664, 302]],
      ["desk", [488, 298], [564, 158]],
      ["canvas", [596, 483], [735, 306]],
    ]) {
      await start(layout + "=prism,crt");
      const handles = await ready(patch);
      if (layout !== "canvas") await click(827);
      await drag(from[0], from[1], to[0], to[1]);
      await page.waitForFunction(
        () => window.__fbStitchDebug.wires.length === 1,
      );
      const cable = (await inspect()).wires;
      assert.equal(cable[0].srcPort, 0);
      assert.equal(cable[0].dstPort, 1);
      await snap(layout);
      if (layout === "tiles") {
        await page.mouse.move(640, 420);
        await page.waitForTimeout(300);
        await click(640, 420);
        await page.waitForFunction(
          () => window.__fbStitchDebug.wires.length === 0,
        );
        await drag(to[0], to[1], from[0], from[1]);
        await page.waitForFunction(
          () => window.__fbStitchDebug.wires.length === 1,
        );
      }
      for (const x of [828, 973, 923, 881]) {
        await click(x);
        assert.deepEqual(await ready(patch), handles);
        assert.deepEqual((await inspect()).wires, cable);
      }
      console.log(layout, "retained leases and cable", cable);
    }
    await start("tiles=prism,crt");
    const original = await ready(patch);
    await launch("resources");
    const command = async (text) => {
      await page.keyboard.type(text, { delay: 20 });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(180);
    };
    await command("bind /proc/0/out/image /mnt/fx");
    await command("connect /mnt/fx /proc/1/in/in");
    await page.waitForFunction(() => window.__fbStitchDebug.wires.length === 1);
    await command("cat /mnt/fx");
    await snap("resources");
    await command("connect /proc/0/out/out /proc/1/in/in");
    assert.equal((await inspect()).wires[0]?.srcPin, 5);
    await command("disconnect /mnt/fx /proc/1/in/in");
    await page.waitForFunction(() => !window.__fbStitchDebug.wires.length);
    await command("unbind /mnt/fx");
    await command("connect /mnt/fx /proc/1/in/in");
    assert.equal((await inspect()).wires.length, 0);
    assert.deepEqual(await ready(patch), original);
    console.log("Scoped alias, type rejection, disconnect and unbind verified");
    const library = ids.includes("calm_field")
      ? ["calm_field", "pigment", "sunset_dusk", "orbit_lab"]
      : ["prism", "pigment", "adder", "displays"];
    await start("tiles=" + library.join(","));
    await ready(library);
    await snap("library");
    await launch(ids.at(-1));
    await ready([...library, ids.at(-1)]);
    console.log("Run launched final catalog entry", ids.length, ids.at(-1));
    // A separately assembled desktop can exercise extra portable apps
    // without adding fixtures to the stock catalog or normal test run.
    for (const [i, group] of process.argv.slice(4).entries()) {
      const selection = group.split(",");
      await start("tiles=" + group);
      await ready(selection);
      await page.waitForTimeout(650);
      await snap("extra-" + i);
      console.log("Presented", group);
    }
    if (ids.includes("stitch")) {
      await start("tiles=adder");
      await ready(["adder"]);
      await launch("resources");
      await command("bind /lib/font/italic.fvec /mnt/font/ui.fvec");
      await command("bind /lib/theme/bond.fgs1 /mnt/theme/active.fgs1");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(240);
      await launch("stitch");
      await ready(["adder", "stitch"]);
      const resources = await page.evaluate(() => window.bound);
      assert.deepEqual(resources[0], { italic: false, bond: false });
      assert(
        resources.some((r) => r.italic && r.bond),
        "child did not inherit the bound library",
      );
      await snap("bound");
      await start("tiles=stitch");
      const childLease = await ready(["stitch"]);
      await launch("resources");
      await command("write /env/style graphite");
      await command("bind /env/style /child/0/theme");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(240);
      await click(64, 75);
      await command("resources");
      await command("open /mnt/parent/theme");
      await command("read");
      await snap("child-grant");
      await launch("resources");
      await command("unbind /child/0/theme");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(240);
      await click(360, 500);
      await command("read");
      await snap("child-revoked");
      assert.deepEqual(await ready(["stitch"]), childLease);
      await start("tiles=stitch");
      await ready(["stitch"]);
      await click(64, 75);
      await page.keyboard.type("stitch", { delay: 90 });
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () =>
          window.__fbStitchDebug.slots[0].workspace?.slots[0]?.workspace
            ?.catalogCount > 0,
      );
      const child = (await inspect()).slots[0].workspace;
      assert.equal(child.slots[0].workspace.catalogCount, ids.length);
      await snap("recursive");
      await click(1260, 48);
      await page.waitForFunction(
        () => window.__fbStitchDebug.liveWorkers === 0,
      );
      await page.waitForTimeout(250);
      assert.equal(
        page.workers().filter((w) => /\/worker\.(js|ts)$/.test(w.url())).length,
        1,
      );
      await start("tiles=stitch");
      await ready(["stitch"]);
      await click(552, 74);
      await page.waitForFunction(
        () => window.__fbStitchDebug.slots[0].workspace?.wires.length === 3,
      );
      await click(92, 581);
      await page.waitForFunction(() => window.level?.() > 0.001);
      await snap("recursive-rack");
      await click(1260, 48);
      await page.waitForFunction(
        () =>
          window.__fbStitchDebug.liveWorkers === 0 && window.level?.() === 0,
      );
      console.log(
        "Nested Run, child workers, DSP output and teardown verified",
      );
    }
    if (ids.includes("msdos")) {
      await start("tiles=msdos,crt");
      await ready(["msdos", "crt"]);
      await click(827);
      await drag(616, 415, 664, 302);
      await page.waitForFunction(
        () => window.__fbStitchDebug.wires.length === 1,
      );
      await page.waitForTimeout(1400);
      await page.keyboard.type("dir", { delay: 100 });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(800);
      await snap("dir");
      await launch("world");
      await ready(["msdos", "crt", "world"]);
      assert.equal((await inspect()).wires.length, 1);
      await snap("dos-world");
    }
    if (ids.includes("world")) {
      const peer = ids.includes("msdos") ? "msdos" : "adder";
      const catalog = apps.find((a) => a.id === "world").workspace;
      assert(!catalog.some((a) => a.id === "msdos" || a.id === "world"));
      await start("tiles=" + peer + ",world");
      const pair = await ready([peer, "world"]);
      // Check the actual Ensemble routes, including the sampled output.
      const routes = [
        "pattern/sn_voice",
        "sn_voice/sn76489",
        "sn76489/sum",
        "pattern/ay_voice",
        "ay_voice/aypsg",
        "aypsg/sum",
        "pattern/gb_voice",
        "gb_voice/dmgapu",
        "dmgapu/sum",
        "sum/sum",
        "sum/sum",
        "pattern/sum",
        "sum/oscilloscope",
        "oscilloscope/speakers",
        "room_camera/projector",
      ];
      await page.waitForFunction(
        (expected) => {
          const inner = window.__fbStitchDebug.slots[1]?.workspace;
          return (
            inner?.slots.some((s) => s.appId === "room_camera") &&
            inner.slots.some((s) => s.appId === "projector") &&
            inner.wires.length === expected &&
            inner.slots.every((s) => s.texW > 0)
          );
        },
        routes.length,
        { timeout: 45000 },
      );
      const inner = (await inspect()).slots[1].workspace;
      const app = (port) => inner.slots.find((s) => s.port === port).appId;
      assert.deepEqual(
        inner.wires
          .map((w) => app(w.srcPort) + "/" + app(w.dstPort))
          .toSorted(),
        routes.toSorted(),
      );
      assert.equal(inner.catalogCount, catalog.length);
      assert.equal((await inspect()).wires.length, 0);
      console.log(
        "Projected workspace",
        inner.slots.map((s) => s.appId),
        inner.wires.length,
        "wires",
      );
      await click(940, 460);
      await page.keyboard.down("w");
      try {
        await page.waitForTimeout(3400);
        for (let i = 0; i < 18; i++) {
          await page.keyboard.press("e", { delay: 65 });
          await page.waitForTimeout(280);
          if ((await inspect()).slots[1].workspace?.desktopFocused) break;
        }
      } finally {
        await page.keyboard.up("w");
      }
      assert.ok(
        (await inspect()).slots[1].workspace?.desktopFocused,
        "E focuses the nested wall",
      );
      await snap("nested");
      const voice = (await inspect()).slots[1].workspace.slots.find(
        (s) => s.appId === "sn_voice",
      );
      await page.mouse.move(915, 419);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -1800);
      await page.keyboard.up("Control");
      await page.waitForFunction((beforeZoom) => {
        const slot = window.__fbStitchDebug.slots[1]?.workspace?.slots.find(
          (s) => s.handle === beforeZoom.handle && s.epoch === beforeZoom.epoch,
        );
        return slot && slot.w === beforeZoom.w && slot.texW > beforeZoom.texW;
      }, voice);
      await snap("nested-zoom");
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => !window.__fbStitchDebug.slots[1].workspace?.desktopFocused,
      );
      await click(125, 340);
      if (peer === "msdos") {
        await page.keyboard.type("dir", { delay: 100 });
        await page.keyboard.press("Enter");
        await page.waitForTimeout(600);
      }
      await snap("return");
      await click(1260, 48);
      await page.waitForFunction(
        () => window.__fbStitchDebug.slots.length === 1,
      );
      assert.deepEqual(await ready([peer]), [pair[0]]);
      await page.waitForFunction(
        () => window.__fbStitchDebug.liveWorkers === 1,
      );
      await page.waitForTimeout(300);
      assert.equal(
        page.workers().filter((w) => /\/worker\.(js|ts)$/.test(w.url())).length,
        2,
      );
      console.log("Closed World and its workers, preserved", peer);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors, await inspect());
    await snap("failure");
    throw error;
  }
} finally {
  await browser?.close();
  server.close();
}
