import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import type { SessionExports } from "../../../hosts/web/src/abi.ts";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
const out = "target/conformance";
const dir = "tools/verify/spec";
mkdirSync(out, { recursive: true });
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { stdio: "inherit" });
const odin = process.env.COMPUTER_ODIN || "odin";
const linker =
  process.platform === "darwin"
    ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld -Wl,-dead_strip"]
    : ["-extra-linker-flags:-Wl,--gc-sections"];
const strict = ["-vet", "-strict-style"];
run(
  odin,
  "build",
  "hosts/web/session",
  "-target:freestanding_wasm32",
  "-source-code-locations:filename",
  "-no-entry-point",
  "-o:speed",
  ...strict,
  "-out:" + out + "/session.wasm",
);
interface Probe {
  memory: WebAssembly.Memory;
  fe_cart_init(host: number): number;
  fe_cart_destroy(): void;
  probe_select(index: number): number;
  probe_tick(lo: number, hi: number): number;
  probe_tx(): number;
  probe_expected(): number;
}
// This function runs unchanged in Node or in an isolated Chrome page.
async function webTrace({ host, guest }: { host: string; guest: string }) {
  const [session, program] = await Promise.all(
    [host, guest].map((bytes) =>
      WebAssembly.compile(Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))),
    ),
  );
  const desktop = () =>
    new WebAssembly.Instance(session).exports as unknown as SessionExports;
  const cart = new WebAssembly.Instance(program).exports as unknown as Probe;
  const parent = desktop(),
    ada = desktop(),
    jo = desktop();
  const names = new TextEncoder().encode("stitch");
  const start = parent.wire_begin(2, names.length);
  new Uint8Array(parent.memory.buffer, start, names.length).set(names);
  for (let i = 0; i < 2; i++)
    parent.wire_slot(i, i + 1, 2, 0, 0, 0, 0, 0, 0, names.length);
  const desks = [parent, ada, jo];
  for (const d of desks) d.wire_publish();
  if (cart.fe_cart_init(0) !== 0) throw new Error("Cart initialization failed");
  const trace: string[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; ; i++) {
    const actor = cart.probe_select(i);
    if (actor < 0) break;
    const d = desks[actor];
    if (actor) {
      const count = parent.wire_exports(actor);
      const src = parent.wire_transfer(count);
      const dst = d.wire_transfer(count);
      new Uint8Array(d.memory.buffer, dst, count).set(
        new Uint8Array(parent.memory.buffer, src, count),
      );
      if (d.wire_receive()) d.wire_publish();
    }
    const image = new DataView(d.memory.buffer, d.wire_image(), 8);
    const n = cart.probe_tick(
      image.getUint32(0, true),
      image.getUint32(4, true),
    );
    if (n < 28) throw new Error("Missing command");
    const tx = new DataView(cart.memory.buffer, cart.probe_tx(), n);
    if (tx.getUint32(0, true) !== 19 || tx.getUint32(8, true) !== 0x31525343)
      throw new Error("Expected a resource event");
    const size = tx.getUint32(16, true);
    if (tx.getUint32(4, true) !== size + 12 || size + 20 > n)
      throw new Error("Invalid command size");
    const request = new Uint8Array(tx.buffer, tx.byteOffset + 20, size);
    const at = d.wire_command(size);
    new Uint8Array(d.memory.buffer, at, size).set(request);
    const len = d.wire_submit(0);
    const reply = decoder.decode(
      new Uint8Array(d.memory.buffer, d.wire_reply(), len),
    );
    const expected = new Uint8Array(cart.memory.buffer, cart.probe_expected());
    trace.push(
      [
        actor,
        decoder.decode(request.subarray(8)),
        decoder.decode(expected.subarray(0, expected.indexOf(0))),
        reply,
      ].join("\t"),
    );
    d.wire_publish();
  }
  cart.fe_cart_destroy();
  return trace;
}

const common = ["-ffreestanding", "-O2", "-ffunction-sections", "-Isdk"];
for (const arch of ["native", "wasm32"]) {
  run(
    "clang",
    ...common,
    ...(arch === "native" ? [] : ["-target", "wasm32"]),
    "-c",
    "sdk/fe_posix.c",
    "-o",
    out + "/" + arch + ".o",
  );
}
const cases = readdirSync(dir + "/carts")
  .filter((f) => f.endsWith(".h"))
  .toSorted();
assert(cases.length);
for (const file of cases) {
  const id = file.slice(0, -2);
  const guest = [
    ...common,
    '-DSCENARIO="carts/' + file + '"',
    "-c",
    dir + "/cart.c",
  ];
  const wasm = out + "/" + id + ".wasm";
  run("clang", "-target", "wasm32", ...guest, "-o", out + "/guest.o");
  run(
    "wasm-ld",
    "--no-entry",
    "--export-memory",
    ...[
      "fe_cart_init",
      "fe_cart_tick",
      "fe_cart_destroy",
      "probe_select",
      "probe_tick",
      "probe_expected",
      "probe_tx",
    ].map((x) => "--export=" + x),
    out + "/guest.o",
    out + "/wasm32.o",
    "-o",
    wasm,
  );
  run("clang", ...guest, "-o", out + "/guest.o");
  rmSync(out + "/probe.a", { force: true });
  run("ar", "rcs", out + "/probe.a", out + "/guest.o", out + "/native.o");
  const exe = out + "/" + id + "-native";
  run(odin, "build", dir + "/native", ...strict, ...linker, "-out:" + exe);
  const native = execFileSync(exe, { encoding: "utf8" })
    .trimEnd()
    .split(/\r?\n/);
  const inputs = {
    host: readFileSync(out + "/session.wasm", "base64"),
    guest: readFileSync(wasm, "base64"),
  };
  const web = await webTrace(inputs);
  if (process.env.COMPUTER_CHROME) {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      executablePath: process.env.COMPUTER_CHROME,
      headless: true,
    });
    try {
      const page = await browser.newPage();
      const chrome = await page.evaluate(webTrace, inputs);
      assert.deepEqual(chrome, web);
      console.log(id, "Chrome matches Wasm trace");
    } finally {
      await browser.close();
    }
  }
  for (const [target, trace] of [
    ["native", native],
    ["wasm", web],
  ] as const) {
    writeFileSync(
      out + "/" + id + "." + target + ".tsv",
      trace.join("\n") + "\n",
    );
    const errors = trace.filter((row) => {
      const fields = row.split("\t");
      return fields.length !== 4 || fields[2] !== fields[3];
    });
    console.log(id, target, trace.length - errors.length + "/" + trace.length);
    for (const row of errors)
      console.error("  desktop, command, expected, actual:", row);
    if (!trace.length || errors.length) process.exitCode = 1;
  }
  if (JSON.stringify(web) !== JSON.stringify(native)) {
    console.error("Native and Wasm disagree on", id);
    process.exitCode = 1;
  }
}
