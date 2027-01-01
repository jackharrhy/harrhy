import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { channel } from "./channel.mjs";
import {
  sessionCore,
  JOIN,
  READ,
  INPUT,
  DENIED,
  request,
} from "../../../hosts/web/src/session.ts";
import { writeFileSync, copyFileSync, existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { Page } from "playwright-core";

type Hit = {
  k: number;
  a: number;
  b: number;
  id: number;
  x: number;
  y: number;
};
type Wall = {
  level(): number;
  workstation: {
    hits: Hit[];
    width: number;
    layout: number[];
    sockets: { name: string; pin: number; image: number }[];
    error: string;
    asset?: number[];
  };
  __fbStitchDebug: {
    slots: { port: number; appId: string; audioCursor?: number }[];
    wires: {
      srcPort: number;
      srcPin: number;
      dstPort: number;
      dstPin: number;
    }[];
  };
  scorePatch?: { assets: (Uint8Array | undefined)[] };
  frameGaps?: number[];
};
type Observation = {
  node: number;
  board: number;
  generation: number;
  tick: number;
  graph: string;
};

async function hit(p: Page, kind: number, node?: number, pin?: number) {
  const result = await p.waitForFunction(
    ([k, a, b]) => {
      const { hits, width, layout } = (window as unknown as Wall).workstation;
      const h = hits?.find(
        (s) =>
          s.k === k && (a == null || s.a === a) && (b == null || s.b === b),
      );
      if (!h) return null;
      const scale = width / layout[0];
      return {
        ...h,
        x: innerWidth / 2 + (h.x - layout[0] / 2) * scale,
        y: innerHeight / 2 + (h.y - layout[1] / 2) * scale,
      };
    },
    [kind, node, pin],
    { timeout: 4500 },
  );
  return (await result.jsonValue())!;
}
async function click(p: Page, k: number, a?: number, b?: number) {
  const h = await hit(p, k, a, b);
  await p.mouse.click(h.x, h.y, { delay: 120 });
  await p.waitForTimeout(350);
}
async function wire(p: Page, src: Hit, dst: Hit) {
  await p.mouse.move(src.x, src.y);
  await p.mouse.down();
  await p.waitForTimeout(125);
  await p.mouse.move(dst.x, dst.y, { steps: 18 });
  await p.waitForTimeout(160);
  await p.mouse.up();
  await p.waitForTimeout(450);
}
async function state(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as Wall;
    const { slots, wires } = w.__fbStitchDebug;
    const tracks = slots.filter((s) => s.appId === "sequencer");
    const assets = w.scorePatch?.assets.filter((a) => a?.[72] === 69) ?? [];
    const a = assets[0],
      b = assets[1];
    return {
      fault: w.workstation.error,
      level: w.level?.(),
      identical:
        !!a && !!b && a.length === b.length && a.every((v, i) => b[i] === v),
      voices: tracks.map((s) => s.audioCursor),
      cables: wires
        .map((e) => [e.srcPort, e.srcPin, e.dstPort, e.dstPin].join("/"))
        .toSorted(),
      sampled: slots
        .filter((s) => s.appId === "track_mixer")
        .map((s) => wires.some((e) => e.srcPort === s.port && e.srcPin === 3)),
    };
  });
}

async function settle(p: Page, count: number) {
  await p.waitForFunction(
    (n) => {
      const w = window as unknown as Wall;
      return (
        w.workstation.error ||
        (w.__fbStitchDebug.slots.filter((s) => s.appId === "sequencer")
          .length === n &&
          w.__fbStitchDebug.slots.filter((s) => s.appId === "oscilloscope")
            .length === n &&
          w.level?.() > 0.0001)
      );
    },
    count,
    { timeout: 12000 },
  );
  assert.equal((await state(p)).fault, "");
}
async function silent(p: Page) {
  await p.waitForFunction(
    () => {
      const w = window as unknown as Wall;
      const samplers = w.__fbStitchDebug.slots.filter(
        (s) => s.appId === "sequencer",
      );
      return (
        w.level?.() === 0 &&
        samplers.length === 2 &&
        samplers.every((s) => s.audioCursor)
      );
    },
    null,
    { timeout: 12000 },
  );
  const before = await state(p);
  assert.deepEqual(before.sampled, [false, true]);
  for (let i = 0; i < 5; i++) {
    await p.waitForTimeout(100);
    assert.equal(
      await p.evaluate(() => (window as unknown as Wall).level()),
      0,
    );
  }
  const after = await state(p);
  assert.equal(after.fault, "");
  assert(after.identical);
  for (const i of [0, 1])
    assert(
      after.voices[i] &&
        before.voices[i] &&
        after.voices[i] !== before.voices[i],
      "sampler " + i + " stalled",
    );
  return after;
}
export async function twoSongs(
  page: Page,
  file: string,
  grants: string[],
  connect: (g: string[]) => Promise<Page>,
  serviceKey: string,
  executable: string,
  children: ChildProcess[],
  dir: string,
) {
  const prefix = process.env.COMPUTER_WORKSTATION_CAPTURE ?? dir + "/pair";
  const identity = randomBytes(32).toString("hex");
  const template = grants[0];
  const local = new URL(readFileSync(template, "utf8"));
  const build = (await (await fetch(local.origin + "/boot.json")).json())
    .release_sha256;
  async function grant(command: string, status = 200) {
    const res = await fetch(local.origin + "/internal/seat", {
      method: "POST",
      headers: {
        Authorization: serviceKey,
        "X-Room-Origin": "https://world.harrhy.localhost",
        "X-Room": "workshop",
        "X-Build": build,
        "X-Protocol": "0." + sessionCore().minor(),
        "X-Seat": command,
      },
    });
    assert.equal(res.status, status);
    if (status === 200) return res.json();
  }
  async function attach() {
    const { player, ticket, certificate } = await grant("edit." + identity);
    assert.equal(player, 3);
    const path = resolve(dirname(template), "pattern.invite");
    writeFileSync(
      path,
      "https://" +
        local.host +
        "/room#join=" +
        player +
        "." +
        ticket +
        "." +
        certificate,
      { mode: 0o600 },
    );
    return path;
  }
  const upload = await page.context().newCDPSession(page);
  async function drop(source = file) {
    for (const type of ["dragEnter", "dragOver", "drop"] as const)
      await upload.send("Input.dispatchDragEvent", {
        type,
        x: 600,
        y: 380,
        data: { files: [source], items: [], dragOperationsMask: 1 },
      });
  }
  const capture = async (p: Page, name: string) => {
    await p.screenshot({ path: prefix + "." + name + ".png" });
    const { cables, ...status } = await state(p);
    console.log(name, { ...status, wires: cables.length });
  };
  const watch = prefix + ".watch.jsonl";
  function events(): Observation[] {
    if (!existsSync(watch)) return [];
    return readFileSync(watch, "utf8")
      .split("\n")
      .slice(0, -1)
      .map((row) => JSON.parse(row));
  }
  try {
    await page.waitForFunction(
      () => !!(window as unknown as Wall).__fbStitchDebug?.slots,
    );
    await page.waitForTimeout(500);
    await capture(page, "start");
    const devices = await page.evaluate(
      () => (window as unknown as Wall).workstation.sockets,
    );
    console.log("sockets", devices);
    const monitor = devices.findIndex((d) => d.pin === 4);
    assert(monitor >= 0);
    assert.deepEqual(
      await page.evaluate(() =>
        (window as unknown as Wall).__fbStitchDebug.slots
          .map((s) => s.appId)
          .filter(Boolean),
      ),
      [],
      "A new Workshop must have no authored programs",
    );
    assert.deepEqual((await state(page)).cables, []);
    await page.mouse.move(650, 760);
    await drop();
    await page.waitForFunction(
      () => (window as unknown as Wall).workstation.asset?.[72] === 69,
    );
    await page.waitForTimeout(700);
    await capture(page, "first");
    const root = async (p: Page) =>
      p.evaluate(() =>
        (window as unknown as Wall).__fbStitchDebug.slots
          .filter((s) => s.appId)
          .map((s) => [s.port, s.appId] as const),
      );
    const firstNodes = await root(page);
    const channels = readFileSync(file).readUInt16LE(68);
    const master = firstNodes.find((s) => s[1] === "track_mixer")![0];
    const checkInputs = async () => {
      const sockets = await page.evaluate((port) => {
        const { hits } = (window as unknown as Wall).workstation;
        return new Set(
          hits
            .filter((h) => h.k === 31 && h.a === port && h.b % 16 === 4)
            .map((h) => h.b),
        ).size;
      }, master);
      assert.equal(
        sockets,
        channels,
        "The mixer exposes exactly the imported channels",
      );
    };
    if (process.argv.includes("--inspect-bank")) {
      const count = readFileSync(file).readUInt16LE(72);
      assert(count > 1, "Use an XM with multiple instruments");
      const maps = firstNodes.filter((s) => s[1] === "instrument");
      const slots = firstNodes.filter((s) => s[1] === "sampler");
      assert.equal(maps.length, count);
      assert.equal(slots.length, count);
      const { cables } = await state(page);
      for (const [i, [mapPort]] of maps.entries()) {
        assert(cables.includes([mapPort, 11, slots[i]![0], 12].join("/")));
      }
      await click(
        page,
        35,
        firstNodes.find((s) => s[1] === "oscilloscope")![0],
      );
      await page.waitForTimeout(1200);
      await capture(page, "bank");
      await checkInputs();
      const outlet = firstNodes.find((s) => s[1] === "oscilloscope")![0];
      const tap = slots[0]![0];
      const input = await hit(page, 31, outlet, 4);
      await wire(page, await hit(page, 30, tap, 19), input);
      await page.waitForTimeout(800);
      const tapped = await state(page);
      assert.equal(tapped.fault, "");
      assert(tapped.cables.includes([tap, 19, outlet, 4].join("/")));
      assert(!tapped.cables.includes([master, 3, outlet, 4].join("/")));
      await capture(page, "tap");
      await wire(page, await hit(page, 30, master, 3), input);
      await page.waitForTimeout(500);
      assert.deepEqual((await state(page)).cables, cables);
      console.log("Verified instrument and sampler pairs", count);
      return;
    }
    assert.deepEqual(firstNodes.map((s) => s[1]).toSorted(), [
      ...Array<string>(channels).fill("channel"),
      "instrument",
      "oscilloscope",
      "pattern",
      "sampler",
      "sequencer",
      "track_mixer",
    ]);
    const A = firstNodes.find((s) => s[1] === "oscilloscope")![0];
    assert.equal((await state(page)).level, 0);
    await click(page, 2);
    await capture(page, "devices");
    await click(page, 24, 24, monitor);
    await click(page, 10);
    const output = (await root(page)).find((s) => s[1] === "speakers")![0];
    await wire(page, await hit(page, 30, A, 3), await hit(page, 31, output, 4));
    await settle(page, 1);
    const editor = spawn(
      resolve(dirname(executable), "../Pattern.app/Contents/MacOS/Pattern"),
      ["--attach", await attach()],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          PATTERN_TEST_CAPTURE: prefix,
          PATTERN_TEST_WATCH: "1",
        },
      },
    );
    children.push(editor);
    for (let i = 0; i < 60 && !events().length; i++) {
      assert.equal(editor.exitCode, null);
      await page.waitForTimeout(150);
    }
    const first = events()[0];
    assert.match(first.graph, /Samples → oscilloscope .*speakers/s);
    await page.mouse.move(680, 1370);
    await drop();
    await settle(page, 2);
    await page.waitForTimeout(1000);
    await click(page, 10);
    await capture(page, "second");
    const both = await state(page);
    assert(both.identical);
    assert.deepEqual(both.sampled, [true, true]);
    // Measure foreground presentation cadence through the disconnect.
    // Stop before opening the late viewer, which can throttle this page.
    await page.evaluate(() => {
      const w = window as unknown as Wall;
      w.frameGaps = [];
      let prev = 0;
      function frame(t: number) {
        if (!w.frameGaps) return;
        if (prev) w.frameGaps.push(t - prev);
        prev = t;
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    await click(page, 35, A);
    await capture(page, "inside");
    await checkInputs();
    // Cut the actual bank mapping. The stereo lead stays put. A keeps
    // advancing while its sampler is silent and B remains independently wired.
    const instrument = firstNodes.find((s) => s[1] === "instrument")![0];
    const sampler = firstNodes.find((s) => s[1] === "sampler")![0];
    const mapping = await hit(page, 30, instrument, 11);
    const slot = await hit(page, 31, sampler, 12);
    const mappingId = [instrument, 11, sampler, 12].join("/");
    assert(both.cables.includes(mappingId));
    await page.mouse.move((mapping.x + slot.x) / 2, (mapping.y + slot.y) / 2);
    await page.waitForTimeout(350);
    await click(page, 32);
    await page.waitForFunction(
      () => (window as unknown as Wall).level() === 0,
      null,
      { timeout: 5000 },
    );
    const unplugged = await state(page);
    assert.deepEqual(
      unplugged.cables,
      both.cables.filter((id) => id !== mappingId),
    );
    assert(unplugged.identical);
    await capture(page, "unmapped");
    await wire(page, mapping, slot);
    await settle(page, 2);
    assert.deepEqual((await state(page)).cables, both.cables);
    await capture(page, "mapped");
    const src = await hit(page, 30, master, 3),
      dst = await hit(page, 31, A, 4);
    await page.mouse.move(src.x * 0.7 + dst.x * 0.3, src.y);
    await page.waitForTimeout(325);
    await click(page, 32);
    await page.waitForTimeout(650);
    await capture(page, "cut");
    const cut = await silent(page);
    const gaps = await page.evaluate(() => {
      const w = window as unknown as Wall;
      const values = w.frameGaps ?? [];
      delete w.frameGaps;
      return values.toSorted((a, b) => a - b);
    });
    console.log("Wall animation frame intervals (ms)", {
      count: gaps.length,
      median: gaps[Math.floor(gaps.length / 2)],
      p95: gaps[Math.ceil(gaps.length * 0.95) - 1],
      max: gaps.at(-1),
    });
    const changes = both.cables.filter((c) => !cut.cables.includes(c));
    assert.equal(changes.length, 1);
    assert.match(events().at(-1)!.graph, /Samples ×/);
    copyFileSync(prefix + ".mac.png", prefix + ".cut.mac.png");
    // Pan in the gap left by the unplugged cable. A late editor moves the
    // physical device at the root without disturbing this child's camera.
    const gap = { ...src, x: (src.x + dst.x) / 2 };
    await wire(page, gap, { ...gap, y: gap.y + 80 });
    const panned = await hit(page, 30, master, 3);
    assert(panned.y > src.y + 40);
    assert(
      Math.abs((await hit(page, 31, A, 4)).y - dst.y - (panned.y - src.y)) < 2,
    );
    await grant("renew.3." + identity);
    const wallInvite = grants.at(-1)!;
    const late = await connect(grants);
    await silent(late);
    // Sample reconstruction is incremental. Wait for both schedulers
    // to reach the same order and row before restoring the cable.
    let aligned = false;
    for (let i = 0; i < 100 && !aligned; i++) {
      const [a, b] = await Promise.all([state(page), state(late)]);
      assert.equal(b.level, 0);
      aligned =
        !!a.voices[0] &&
        a.voices.every((v) => v === a.voices[0]) &&
        b.voices.every((v) => v === a.voices[0]);
      if (!aligned) await late.waitForTimeout(100);
    }
    assert(aligned, "Late samplers did not catch up to the wall");
    await click(late, 10);
    await capture(late, "late");
    // Only the late viewer is at the root. Its device drag must survive
    // leaving the child and fitting the canvas on the original viewer.
    const monitorNode = (await root(late)).find((s) => s[1] === "speakers")![0];
    const title = await hit(late, 13, monitorNode);
    const beforeMove = await hit(late, 31, monitorNode, 4);
    await wire(late, title, { ...title, y: title.y + 210 });
    const moved = await hit(late, 31, monitorNode, 4);
    assert(
      moved.y > beforeMove.y + 100,
      "Device inlet did not follow the card",
    );
    await capture(late, "moved");
    await page.bringToFront();
    assert.deepEqual(await hit(page, 30, master, 3), panned);
    await wire(page, panned, await hit(page, 31, A, 4));
    await page.waitForTimeout(850);
    await capture(page, "restored");
    for (const p of [page, late]) {
      await settle(p, 2);
      const next = await state(p);
      assert.deepEqual(next.sampled, [true, true]);
      assert(next.identical);
      if (p === page) assert.deepEqual(next.cables, both.cables);
    }
    const views = events();
    assert(
      views.every(
        (v) =>
          v.board === first.board &&
          v.node === first.node &&
          v.generation === first.generation,
      ),
    );
    assert(views.at(-1)!.tick > first.tick);
    assert.equal(views.at(-1)!.graph, first.graph);
    console.log("Two Workshop instances passed", first, changes);
    // A second viewer opens the same occurrence by document identity.
    await late.bringToFront();
    const child = await late.evaluate(
      (id) =>
        (window as unknown as Wall).workstation.hits.find(
          (h) => h.k === 35 && h.id === id,
        )?.a,
      (await hit(page, 35, A)).id,
    );
    assert.notEqual(child, undefined);
    const sequencer = Number(first.graph.match(/sequencer #(\d+)/)?.[1]);
    assert(sequencer && sequencer !== first.node);
    const project = Number(first.graph.match(/Song #(\d+)/)?.[1]);
    assert.equal(project, (await hit(page, 35, A)).id);
    await grant("renew.3." + identity);
    await click(late, 2);
    await late.keyboard.type(String(project), { delay: 60 });
    await capture(late, "chooser");
    await click(late, 24, 26, project);
    await click(late, 2);
    await late.keyboard.type("Delay", { delay: 80 });
    await click(late, 24, 12);
    await click(late, 10);
    const members = await root(late);
    const fx = members.find((m) => m[1] === "delay")![0];
    const playerNode = (await hit(late, 30, undefined, 67)).a;
    const channelPort = await late.evaluate(
      (port) =>
        (window as unknown as Wall).__fbStitchDebug.wires.find(
          (w) => w.srcPort === port && w.srcPin === 67,
        )?.dstPort,
      playerNode,
    );
    assert(channelPort !== undefined);
    await capture(late, "effect");
    await wire(
      late,
      await hit(late, 30, playerNode, 67),
      await hit(late, 31, fx, 4),
    );
    await wire(
      late,
      await hit(late, 30, fx, 3),
      await hit(late, 31, channelPort, 4),
    );
    await late.waitForTimeout(800);
    await capture(late, "insert");
    assert.match(events().at(-1)!.graph, /T01 → delay/);
    assert.match(events().at(-1)!.graph, /delay #\d+.*→ channel/);
    await page.bringToFront();
    await click(page, 10);
    await capture(page, "reveal");
    const localEffect = (await root(page)).find((s) => s[1] === "delay")![0];
    const input = await hit(page, 31, localEffect, 4),
      outputPin = await hit(page, 30, localEffect, 3);
    const dial = {
      x: input.x + 0.2 * (outputPin.x - input.x),
      y: input.y - 0.08 * (outputPin.x - input.x),
    };
    await wire(
      page,
      { ...input, ...dial },
      { ...input, ...dial, y: dial.y - 84 },
    );
    await page.waitForTimeout(650);
    await capture(page, "adjust");
    await capture(late, "adjust-peer");
    assert.match(events().at(-1)!.graph, /delay #\d+ +(?:Control 1|On)/);
    assert.deepEqual((await state(page)).sampled, [true, true]);
    await settle(page, 2);
    await click(page, 35, A);
    await click(page, 10);
    await capture(page, "root");
    const device = await hit(page, 31, output, 4);
    const outlet = await hit(page, 30, A, 3);
    assert(device.y - outlet.y > 100, "Shared device move was lost");
    assert.deepEqual(
      await page.evaluate(
        () => (window as unknown as Wall).workstation.sockets,
      ),
      devices,
    );

    const committed = events().at(-1)!;
    await grant("revoke." + identity);
    await grant("renew.3." + identity, 403);
    for (let i = 0; i < 60 && editor.exitCode === null; i++)
      await page.waitForTimeout(100);
    assert.equal(editor.exitCode, 0, "Revoked editor continued reading");
    const after = await state(page);
    assert(after.level > 0 && after.identical);
    const strip = Number(first.graph.match(/T01 → channel #(\d+)/)?.[1]);
    assert(strip);
    // This authorized editor still sees the original T01 connection.
    // Its competing T02 replacement must leave the new Delay route intact.
    const stale = await channel(template, local, "/room");
    try {
      const { player, ticket } = await grant("edit." + identity);
      await request(stale, JOIN, {
        player,
        ticket: Buffer.from(ticket, "hex"),
      });
      const proposal = Buffer.alloc(48);
      [
        first.board,
        11,
        strip,
        sequencer,
        67,
        4,
        first.board,
        10,
        strip,
        sequencer,
        83,
        4,
      ].forEach((value, i) => proposal.writeUInt32LE(value, i * 4));
      for (let subject = 0; subject < proposal.length; subject += 32) {
        const bytes = proposal.subarray(subject, subject + 32);
        await request(stale, READ, {
          player,
          action: 0x46475550,
          subject,
          argument: bytes.length,
          ticket: bytes,
        });
      }
      const edit = { player, action: 16, argument: proposal.length, seq: 1 };
      await request(stale, INPUT, edit);
      await grant("revoke." + identity);
      await request(stale, INPUT, { ...edit, seq: 2 }, DENIED);
      await request(stale, READ, { player, action: 0x50414e4c }, DENIED);
    } finally {
      await stale.close();
    }
    await page.waitForTimeout(450);
    assert.deepEqual((await state(page)).cables, after.cables);
    // Fresh, explicit selection must reconstruct the live routes and fields.
    const joined = spawn(
      resolve(dirname(executable), "../Pattern.app/Contents/MacOS/Pattern"),
      [
        "--attach",
        await attach(),
        "--instance",
        [first.board, first.node, first.generation].join(":"),
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          PATTERN_TEST_CAPTURE: prefix + ".rejoined",
          PATTERN_TEST_WATCH: "1",
        },
      },
    );
    children.push(joined);
    const log = prefix + ".rejoined.watch.jsonl";
    for (let i = 0; i < 80; i++) {
      assert.equal(joined.exitCode, null);
      if (existsSync(log) && readFileSync(log, "utf8").includes("\n")) break;
      await page.waitForTimeout(100);
    }
    const actual = JSON.parse(
      readFileSync(log, "utf8").split("\n")[0],
    ) as Observation;
    assert.equal(actual.graph, committed.graph);
    assert(actual.tick > committed.tick);
    console.log("Revocation, continued playback and late attachment passed");
    await click(page, 2);
    await page.keyboard.type("Clear", { delay: 80 });
    await click(page, 24, 25);
    for (const p of [page, late]) {
      await p.waitForFunction(
        () =>
          !(window as unknown as Wall).__fbStitchDebug.slots.some(
            (s) => s.appId,
          ),
        null,
        { timeout: 8000 },
      );
      assert.deepEqual((await state(p)).cables, []);
    }
    await capture(page, "clear");
    assert.deepEqual(
      await page.evaluate(
        () => (window as unknown as Wall).workstation.sockets,
      ),
      devices,
    );
    for (let i = 0; i < 40 && joined.exitCode === null; i++)
      await page.waitForTimeout(100);
    assert.equal(joined.exitCode, 0, "Attached view did not detach cleanly");
    await late.close();
    await page.waitForTimeout(500);
    const fresh = await connect([wallInvite]);
    await hit(fresh, 2);
    assert.deepEqual(
      await root(fresh),
      [],
      "A new viewer resurrected cleared panes",
    );
    assert.deepEqual((await state(fresh)).cables, []);
    assert.deepEqual(
      await fresh.evaluate(
        () => (window as unknown as Wall).workstation.sockets,
      ),
      devices,
    );
    await capture(fresh, "after-clear");
    console.log("Late join after reset passed");

    // One silent lane on the AY bus. A later drop with an unknown bus
    // must leave this exact instance and its routes intact.
    const chipFile = resolve(dir, "single.pat1");
    const score = Buffer.alloc(48 + 1 + 16 * 3 + 3);
    score.write("PAT1");
    score[4] = 15;
    score[7] = 120;
    score[9] = 0x11;
    score.write("Single chip", 12);
    score.fill(255, 49, 97);
    score.set([1, 255, 12], 97);
    writeFileSync(chipFile, score);
    await page.bringToFront();
    await drop(chipFile);
    await page.waitForFunction(
      () =>
        (window as unknown as Wall).__fbStitchDebug.slots.some(
          (s) => s.appId === "aypsg",
        ),
      null,
      { timeout: 7000 },
    );
    await click(page, 10);
    const chipNodes = await root(page);
    assert.deepEqual(chipNodes.map((s) => s[1]).toSorted(), [
      "ay_voice",
      "aypsg",
      "oscilloscope",
      "pattern",
      "sequencer",
    ]);
    const scope = chipNodes.find((s) => s[1] === "oscilloscope")![0];
    await click(page, 35, scope);
    await capture(page, "chip");
    const routes = (await state(page)).cables;
    assert.equal(routes.length, 4);
    await click(page, 35, scope);
    score[9] = 0x31;
    writeFileSync(chipFile, score);
    await drop(chipFile);
    await page.waitForTimeout(900);
    assert.deepEqual(await root(page), chipNodes);
    assert.deepEqual((await state(page)).cables, routes);
    await capture(page, "rejected");
  } catch (e) {
    console.log(
      "debug",
      await page.evaluate(() => {
        const w = window as unknown as Wall;
        return [
          w.workstation.error,
          w.workstation.hits?.slice(-22),
          w.__fbStitchDebug?.slots.map((s) => [s.port, s.appId]),
          w.workstation.layout,
        ];
      }),
    );
    await capture(page, "failure");
    throw e;
  }
}

export async function cameraCard(page: Page, operate: () => Promise<void>) {
  const camera = "West lens";
  const prefix = process.env.COMPUTER_WORKSTATION_CAPTURE;
  const snap = async (step: string) => {
    if (prefix) await page.screenshot({ path: prefix + "." + step + ".png" });
  };
  const socket = await page.evaluate(
    (name) =>
      (window as unknown as Wall).workstation.sockets.findIndex(
        (s) => s.name === name,
      ),
    camera,
  );
  assert(socket >= 0);
  await click(page, 2);
  await click(page, 24, 24, socket);
  await click(page, 10);
  const title = await hit(page, 13);
  await wire(page, title, { ...title, x: title.x + 120, y: title.y + 70 });
  const placed = await hit(page, 13);
  assert(placed.x > title.x + 60);
  const signal = async (active: boolean) => {
    await page.waitForFunction(
      ({ name, on }) =>
        !!(window as unknown as Wall).workstation.sockets.find(
          (s) => s.name === name,
        )?.image === on,
      { name: camera, on: active },
      { timeout: 12500 },
    );
    await page.waitForTimeout(250);
    const next = await hit(page, 13);
    assert.equal(next.id, placed.id);
    assert.equal(next.x, placed.x);
    assert.equal(next.y, placed.y);
  };
  await signal(true);
  await snap("connected");
  await Promise.all([
    operate(),
    (async () => {
      await signal(false);
      await snap("unplugged");
      await signal(true);
      await snap("replugged");
    })(),
  ]);
  console.log(
    "Native cable pull and reconnect preserved the browser's moved camera",
  );
}
