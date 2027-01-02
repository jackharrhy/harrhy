// Exercise installation trust without touching the real desktop or user profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const dir = mkdtempSync("target/desktop-test-");
try {
  cpSync(process.argv[2] ?? "target/desktop", dir, { recursive: true });
  const player = resolve(
    dir,
    process.platform === "win32" ? "player.exe" : "player",
  );
  const boot = join(dir, "test.kv3");
  const run = (description: string, profile = "") => {
    writeFileSync(boot, description);
    const log = execFileSync(player, ["--boot", boot, "--headless", "24"], {
      encoding: "utf8",
      env: { ...process.env, COMPUTER_STITCH_PROFILE: profile },
    });
    console.log(log.trim());
    return log;
  };
  const rack = (expected: number, mode = "auto") => {
    const log = run(
      `{ program="stitch" route="/canvas/rack" executor="${mode}" }`,
    );
    if (mode === "wasm") assert.match(log, /runtime wasmtime/);
    assert.ok(log.includes((mode === "wasm" ? "wasm" : "native") + " stitch "));
    assert.match(log, /desktop nodes 4 cables 3 processors 4 faults 0/);
    assert.ok(log.includes(`native panes ${expected} native DSP ${expected}`));
  };
  for (const id of [
    "adder",
    "displays",
    "finish",
    "sweep",
    "delay",
    "oscilloscope",
    "prism",
    "editor",
    "speakers",
  ]) {
    assert.match(run(`{ program="${id}" }`), new RegExp("native " + id + " "));
  }
  assert.match(
    run('{ program="stitch" route="/canvas/playground" }'),
    /desktop nodes 4 cables 3 processors 4 faults 0 .*native panes 7 native DSP 4/,
  );
  // Each game has a separate generation of the same inner window handles.
  const recursive = run('{ program="stitch" route="/tiles/stitch,stitch" }');
  for (const port of [0, 1])
    assert.match(
      recursive,
      new RegExp(`workspace ${port} live 0 wires 0 faults 0 native root true`),
    );
  const twins = run('{ program="stitch" route="/tiles/adder,world,world" }');
  assert.match(
    twins,
    /desktop nodes 0 cables 0 processors 0 faults 0 .*native panes 3 native DSP 0/,
  );
  for (const port of [1, 2])
    assert.match(
      twins,
      new RegExp(
        `workspace ${port} live 0 wires 0 faults 0 native root true native panes 0\\b`,
      ),
    );
  // A desktop program can require a processor absent from the wall catalog.
  const mixed = run('{ program="stitch" route="/tiles/world,song" }');
  assert.match(
    mixed,
    /workspace 0 live 0 wires 0 faults 0 native root true native panes 0\b/,
  );
  assert.match(mixed, /processors 1 faults 0 .*native panes 2 native DSP 1\b/);
  if (process.argv[4]) {
    for (const executor of ["auto", "wasm"]) {
      const profile = resolve(dir, "tracker.json");
      cpSync(process.argv[4], profile);
      const log = run(
        `{ program="stitch" route="/canvas/rack" executor="${executor}" }`,
        profile,
      );
      assert.match(
        log,
        /desktop nodes 5 cables 3 processors 5 faults 0 armed false restored true/,
      );
      const linked = executor === "auto" ? 5 : 0;
      assert.ok(log.includes(`native panes ${linked} native DSP ${linked}`));
    }
  }
  // Optionally import the real browser save into a disposable native desktop.
  if (process.argv[3]) {
    const path = resolve(dir, "projection.json");
    cpSync(process.argv[3], path);
    const panels = () => {
      const saved: { panels: { id: string; state: number[] }[] } = JSON.parse(
        readFileSync(path, "utf8"),
      );
      return new Map(saved.panels.map((p) => [p.id, p.state]));
    };
    const source = panels();
    assert.equal(source.size, 14);
    assert(source.has("composite") && source.has("projector"));
    for (const executor of ["auto", "wasm"]) {
      const log = run(
        `{ program="stitch" route="/canvas/projection" executor="${executor}" }`,
        path,
      );
      assert.match(log, /faults 0 .*restored true/);
      const restored = panels();
      assert.deepEqual([...restored.keys()], [...source.keys()]);
      for (const id of ["adder", "displays"]) {
        assert.ok(source.get(id)?.length);
        assert.deepEqual(restored.get(id), source.get(id));
      }
    }
  }
  const profile = resolve(dir, "live.json");
  const live = run('{ program="stitch" route="/canvas/live" }', profile);
  const panel = JSON.parse(readFileSync(profile, "utf8")).panels.find(
    (p: { id: string }) => p.id === "editor",
  );
  const data = Buffer.from(panel.state);
  const source = readFileSync("carts/prism/orbit.mesh.bento");
  assert.deepEqual(data.subarray(76, 76 + data.readUInt32LE(72)), source);
  assert.match(live, /faults 0 .*native panes 7 native DSP 4/);
  rack(4);
  const wasm = readFileSync(join(dir, "play/apps/sweep.wasm"));
  const key = createHash("sha256").update(wasm).digest("hex");
  const receipt = join(dir, "native", key + ".kv3");
  const text = readFileSync(receipt, "utf8");
  const rootImage = readFileSync(join(dir, "play/stitch.wasm"));
  const rootKey = createHash("sha256").update(rootImage).digest("hex");
  const rootReceipt = join(dir, "native", rootKey + ".kv3");
  const original = readFileSync(rootReceipt);
  rmSync(rootReceipt);
  assert.throws(() => rack(4), /native cart stitch/);
  writeFileSync(rootReceipt, original);
  const rejected = () => assert.throws(() => rack(4), /native cart sweep/);
  rmSync(receipt);
  rejected();
  writeFileSync(receipt, text.replace("sweep", "different_cart"));
  rejected();
  writeFileSync(receipt, text.replace(/[0-9a-f]{64}/, "0".repeat(64)));
  rejected();
  writeFileSync(receipt, text);
  // Leave the correct receipt in place and corrupt only the private copy.
  const hash = text.match(/[0-9a-f]{64}/)?.[0];
  assert.ok(hash);
  const ext =
    process.platform === "win32"
      ? "dll"
      : process.platform === "darwin"
        ? "dylib"
        : "so";
  const library = join(dir, "native", hash + "." + ext);
  const bytes = readFileSync(library);
  writeFileSync(library, Buffer.concat([bytes, Buffer.from([0])]));
  rejected();
  writeFileSync(library, bytes);
  rack(0, "wasm");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
