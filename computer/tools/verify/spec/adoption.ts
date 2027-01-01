// Run the published modules through BIOS, validation and fe_cart_tick. GPU
// commands are validated here. Presentation and DSP have separate checks.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { serve } from "../../../hosts/web/scripts/serve.ts";
import { FE_CAP_FILES, FE_SYS_CJ } from "../../../hosts/web/src/abi.ts";
import { boot, loadLibrary } from "../../../hosts/web/src/machine.ts";
import type { App, Bytes, HostEvent } from "../../../hosts/web/src/protocol.ts";

const root = resolve(process.argv[2] ?? "target/desktop/play");
const file = (name: string) =>
  Uint8Array.from(readFileSync(resolve(root, name)));
const manifest: { apps?: App[]; projection?: { apps: App[] } } = JSON.parse(
  readFileSync(resolve(root, "boot.json"), "utf8"),
);
const apps = manifest.apps ?? manifest.projection?.apps;
assert(apps, "Expected a desktop or a World projection catalog");
const server = createServer(serve(root)).listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address !== "string");
const library = await loadLibrary("http://127.0.0.1:" + address.port).finally(
  () => server.close(),
);
const bios = file("host_bios.wasm").buffer;
const validator = file("host_validator.wasm").buffer;
const records = [];
const monitors = new Map<string, number>(
  ["sweep", "pattern", "sequencer"].map((id) => [id, 4] as const),
);
if (manifest.apps) {
  for (const app of ["song", "steps", "pocket", "tempo"]) monitors.set(app, 4);
}
for (const app of ["sampler", "channel"]) monitors.set(app, 4 + 256 * 4);
monitors.set("oscilloscope", 48004);
monitors.set("prism", 8196);
const encoder = new TextEncoder();
const editor = "prism/orbit.mesh.bento";
const source = Uint8Array.from(readFileSync("carts/" + editor));
const pin = (name: string, bytes: Bytes | null): HostEvent => ({
  type: "vfs_mount",
  path: "/mnt/pin/" + name,
  bytes,
});
for (const app of apps) {
  const { id } = app;
  if (id === "world") continue; // the game has its own boot and service grants
  const kv3 = readFileSync("carts/" + id + "/cart.kv3", "utf8");
  const uses = [
    ...kv3.match(/\buses\s*=\s*\[([^\]]*)\]/)![1].matchAll(/"([^"]*)"/g),
  ].map((m) => m[1]);
  const cart = file(app.cart_path).buffer;
  const imports = WebAssembly.Module.imports(new WebAssembly.Module(cart)).map(
    (i) => i.module + "." + i.name,
  );
  const calls: Record<string, number> = {};
  const opens: Record<string, number[]> = {};
  let requestBytes = 0,
    responseBudget = 0;
  const machine = await boot({ bios, validator, cart, library }, app, {
    dispW: app.default_w,
    dispH: app.default_h,
    gpuFeatures: 0x3ff,
    catalogCount: apps.length,
    stageBParent: id === "stitch",
    grantedAuthority: id === "stitch" ? undefined : FE_CAP_FILES,
    onSyscall(op, request, cap) {
      const key =
        op === FE_SYS_CJ ? "cj." + request.getUint32(0, true) : "sys." + op;
      calls[key] = (calls[key] ?? 0) + 1;
      requestBytes += request.byteLength;
      responseBudget += cap;
      if (key === "cj.1") {
        const name = new TextDecoder().decode(
          new Uint8Array(
            request.buffer,
            request.byteOffset + 20,
            request.byteLength - 20,
          ),
        );
        (opens[name] ??= []).push(request.getUint32(12, true));
      }
    },
  });
  const monitor = monitors.get(id);
  const events = monitor
    ? [pin("monitor", new Uint8Array(monitor))]
    : id === "editor"
      ? [
          pin("name", encoder.encode(editor)),
          pin("source", source),
          pin("edit", new Uint8Array()),
        ]
      : [];
  if (id === "sweep" || id === "song")
    events.push({
      type: "ptr",
      kind: 1,
      x: id === "sweep" ? 32 : 175,
      y: app.default_h - 20,
      buttons: 1,
      dx: 0,
      dy: 0,
      wx: 0,
      wy: 0,
    });
  machine.tick({ events });
  if (monitor) {
    assert(calls["cj.9"], id + " did not inspect input");
    machine.tick({ events: [pin("monitor", null)] });
    assert(calls["cj.6"], id + " retained stale monitor");
    machine.tick({ events: [events[0]] });
    assert.deepEqual(
      opens["/mnt/pin/monitor"],
      [1, 1],
      id + " did not reopen Read only",
    );
    assert.equal(calls["cj.9"], 3, id + " missed reattached input");
    if (id === "song") {
      assert(machine.tick().idle, "Song redrew an unchanged cursor");
      const next = machine.tick({
        events: [pin("monitor", Uint8Array.of(5, 0, 1, 0))],
      });
      assert(!next.idle, "Song ignored a new order and row");
    }
  }
  if (id === "editor") {
    assert.deepEqual(machine.editorOutput(), source);
    assert(calls["cj.10"] >= 2);
    machine.tick({
      events: [
        { type: "text", text: " " },
        { type: "key", code: 40, state: 1, mods: 2 },
      ],
    });
    assert.deepEqual(machine.editorOutput(), Uint8Array.from([32, ...source]));
    assert.deepEqual(
      opens["/mnt/pin/edit"],
      [2, 2],
      "Editor requires Write only",
    );
    machine.tick({
      events: [pin("name", null), pin("source", null), pin("edit", null)],
    });
    assert.equal(machine.editorOutput(), undefined);
  }
  if (Object.keys(calls).some((k) => k.startsWith("cj.")))
    assert(uses.includes("guest.cj"), id + " used undeclared CJ services");
  records.push({
    id,
    uses,
    imports,
    calls,
    opens,
    requestBytes,
    responseBudget,
  });
}
assert(records.some((r) => r.id === "editor"));
for (const id of monitors.keys())
  assert(
    records.some((r) => r.id === id),
    id + " missing from desktop",
  );
console.log(JSON.stringify(records, null, 2));
