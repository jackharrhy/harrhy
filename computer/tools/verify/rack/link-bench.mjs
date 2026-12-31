// Replay the same input on both sides of a live QUIC handoff. Grant files
// are capabilities. Only copy the generated JSON, never the private keys.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import {
  cpSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmSync,
} from "node:fs";
import { join, resolve, basename } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

const [desktop, action, path, host] = process.argv.slice(2);
const root = process.env.LINK_FIXTURES
  ? mkdtempSync(resolve("link-bench-"))
  : resolve(desktop);
const origin = "http://127.0.0.1:18352";
const carts = (process.env.LINK_CARTS ?? "displays").split(",");
const modes = ["raw", "delta", "auto"];
if (process.env.LINK_REVERSE === "1") modes.reverse();
const frameCount = Number(process.env.LINK_FRAMES ?? 120);
const offers = [];

// Optional archived raylib fixtures run as ordinary sandboxed apps. Never
// change the installed catalog, native receipts or the product distribution.
function stageFixtures(folder) {
  for (const name of [
    "play",
    "native",
    process.platform === "win32" ? "player.exe" : "player",
  ]) {
    if (existsSync(join(desktop, name)))
      cpSync(join(desktop, name), join(root, name), { recursive: true });
  }
  const file = join(root, "play", "boot.json");
  const catalog = JSON.parse(readFileSync(file, "utf8"));
  for (const id of ["rl_cube", "rl_ball"]) {
    if (catalog.apps.some((a) => a.id === id))
      throw Error("Fixture already present");
    const cart_path = "apps/" + id + ".wasm";
    const bytes = readFileSync(join(folder, id + ".wasm"));
    writeFileSync(join(root, "play", cart_path), bytes, { flag: "wx" });
    catalog.apps.push({
      id,
      title: id,
      cart_path,
      cart_bytes: bytes.length,
      cart_sha256: createHash("sha256").update(bytes).digest("hex"),
      cart_crc32: crc32(bytes),
      category: 4,
      default_w: 480,
      default_h: 320,
      flags: 80,
      inputs: "",
      workspace: [],
      payload: 0,
    });
  }
  writeFileSync(file, JSON.stringify(catalog));
}

async function offer(id, mode) {
  const port = Number(process.env.LINK_PORT ?? 28650) + offers.length;
  const child = spawn(
    join(root, process.platform === "win32" ? "player.exe" : "player"),
    ["--offer", id, String(port), origin, "--bind", host ?? "127.0.0.1"],
    {
      env: { ...process.env, COMPUTER_STITCH_WIRE: mode },
      timeout: 120000,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const record = {
    child,
    done: new Promise((done) => child.once("exit", done)),
  };
  offers.push(record);
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith("Stitch grant ")) {
      record.dir = line.slice(13);
      child.stdout.resume();
      return JSON.parse(readFileSync(join(record.dir, "grant.json"), "utf8"));
    }
  }
  throw Error("Could not offer " + id);
}

async function replay({ id, grant, n }) {
  const { boot, sha256Hex } = await import(
    new URL("machine.js", location.href).href
  );
  const { placement } = await import(
    new URL("execution.js", location.href).href
  );
  const { headless } = await import(new URL("headless.js", location.href).href);
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter || adapter.info.isFallbackAdapter)
    throw Error("Need hardware WebGPU");
  const display = await headless(adapter, (name) =>
    fetch(name).then((r) => r.text()),
  );
  const config = await fetch("boot.json").then((r) => r.json());
  const manifest = config.apps.find((a) => a.id === id);
  const [bios, validator, cart] = await Promise.all(
    ["host_bios.wasm", "host_validator.wasm", manifest.cart_path].map(
      async (name) => (await fetch(name)).arrayBuffer(),
    ),
  );
  const w = 960,
    h = 640;
  const start = (resume) =>
    boot({ bios, validator, cart }, manifest, {
      ...display.offer,
      grantedAuthority: 8,
      dispW: w,
      dispH: h,
      resume,
    });
  let sample;
  const p = placement(
    await start(),
    manifest,
    { ...display.offer, dispW: w, dispH: h },
    start,
    (s) => {
      sample = s;
    },
  );
  const legs = [];
  const input = (i) => ({
    events:
      i === 0
        ? [{ type: "viewport", w, h, dprX100: 100 }]
        : i === 2 || i === 3
          ? [{ type: "key", code: 10, state: i === 2 ? 1 : 0, mods: 0 }]
          : [],
  });
  for (const owner of [0, 1, 0]) {
    if (legs.length) {
      const move = await p.move(owner, grant);
      if (!move.ok || move.nextTick !== legs.length * n)
        throw Error("Handoff failed for " + id);
    }
    const view = await display.open(p.machine, w, h);
    const frames = [];
    let result;
    for (let i = 0; i < n; i++) {
      const event = input(i);
      sample = undefined;
      const t = performance.now();
      const prepared = owner ? await p.prepare(event) : undefined;
      const received = performance.now();
      result = view.draw(event, prepared);
      p.commit();
      await display.submitted();
      const end = performance.now();
      if (owner && (!sample || !p.remote)) throw Error("Unexpected fallback");
      frames.push({ ...sample, totalMs: end - t, exchangeMs: received - t });
    }
    if (!result?.surface) throw Error("Missing surface " + id);
    const image = await view.pixels(result.surface);
    if (image.w !== w || image.h !== h) throw Error("Unexpected dimensions");
    legs.push({
      frames,
      image: image.rgba,
      state: await sha256Hex(p.checkpoint()),
    });
    view.close();
  }
  p.close();
  // Keep the reference rendering and GPU readbacks out of the timed loop.
  const ref = await start();
  const reference = await display.open(ref, w, h);
  for (const leg of legs) {
    let frame;
    for (let i = 0; i < n; i++) frame = reference.draw(input(i));
    if (leg.state !== (await sha256Hex(ref.checkpoint())))
      throw Error("State diverged at " + ref.nextTick);
    const expected = (await reference.pixels(frame.surface)).rgba;
    let changed = 0;
    for (let i = 0; i < expected.length; i++)
      if (expected[i] !== leg.image[i]) changed++;
    if (changed)
      throw Error(
        "Frame diverged at " + ref.nextTick + " channels changed " + changed,
      );
    leg.image = await sha256Hex(leg.image);
  }
  reference.close();
  display.close();
  return { gpu: adapter.info.vendor, legs };
}

async function measure(grants) {
  const browser = await chromium.launch({
    headless: process.platform !== "linux",
    channel:
      process.env.COMPUTER_BROWSER_CHANNEL ||
      (process.platform === "win32" ? "msedge" : "chrome"),
    args:
      process.platform === "linux"
        ? [
            "--enable-features=Vulkan",
            "--use-angle=vulkan",
            "--enable-unsafe-webgpu",
            "--disable-vulkan-surface",
            "--ignore-gpu-blocklist",
          ]
        : [],
  });
  try {
    const page = await browser.newPage();
    page.on("console", (m) => {
      if (m.type() === "warning" || m.type() === "error")
        console.error(m.text().slice(0, 240));
    });
    const server = createServer((_, res) =>
      res
        .writeHead(200, { "Content-Type": "text/html" })
        .end('<!doctype html><link rel="icon" href="data:,">'),
    );
    server.listen(18352, "127.0.0.1");
    await once(server, "listening");
    try {
      await page.goto(origin);
    } finally {
      server.close();
    }
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== origin) return r.abort();
      if (!/^\/(apps\/)?[\w.-]+\.(js|json|wasm|wgsl)$/.test(u.pathname))
        return r.abort();
      const file = join(root, "play", u.pathname);
      if (u.pathname === "/headless.js" && !existsSync(file))
        return r.fulfill({ path: resolve("hosts/web/dist/headless.js") });
      return r.fulfill({ path: file });
    });
    for (const { id, mode, grant } of grants) {
      if (!/^[a-z0-9_-]+$/.test(id) || !modes.includes(mode))
        throw Error("Invalid benchmark case");
      const { gpu, legs } = await page.evaluate(replay, {
        id,
        n: frameCount,
        grant: grant ?? (await offer(id, mode)),
      });
      const frames = legs[1].frames.slice(5);
      const percentile = (key, p) =>
        frames.map((f) => f[key]).toSorted((a, b) => a - b)[
          Math.ceil(frames.length * p) - 1
        ];
      const avg = (key) =>
        Math.round(frames.reduce((sum, f) => sum + f[key], 0) / frames.length);
      console.log(
        JSON.stringify({
          id,
          mode,
          gpu,
          n: frameCount,
          p50: percentile("totalMs", 0.5),
          p95: percentile("totalMs", 0.95),
          exchange95: percentile("exchangeMs", 0.95),
          raw: avg("raw"),
          wire: avg("wire"),
          state: avg("state"),
          patch: avg("patch"),
        }),
      );
      if (process.env.LINK_RESULTS)
        writeFileSync(
          join(process.env.LINK_RESULTS, id + "-" + mode + ".json"),
          JSON.stringify(legs),
        );
    }
  } finally {
    await browser.close();
  }
}

try {
  if (process.env.LINK_FIXTURES) stageFixtures(process.env.LINK_FIXTURES);
  if (!Number.isInteger(frameCount) || frameCount < 6)
    throw Error("Need at least six frames");
  if (action === "--grants") {
    const grants = JSON.parse(readFileSync(path, "utf8"));
    await measure(grants);
  } else {
    const jobs = carts.flatMap((id) => modes.map((mode) => ({ id, mode })));
    if (action === "--offer" && host) {
      for (const job of jobs) job.grant = await offer(job.id, job.mode);
      writeFileSync(path, JSON.stringify(jobs), { flag: "wx", mode: 0o600 });
      try {
        await Promise.all(offers.map((o) => o.done));
      } finally {
        unlinkSync(path);
      }
    } else if (!action) await measure(jobs);
    else
      throw Error("Expected DESKTOP [--offer FILE PRIVATE_IP | --grants FILE]");
  }
} finally {
  for (const { child, done, dir } of offers) {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await done;
    if (dir && basename(dir).startsWith("computer-executor-"))
      rmSync(dir, { recursive: true, force: true });
  }
  if (process.env.LINK_FIXTURES) rmSync(root, { recursive: true, force: true });
}
