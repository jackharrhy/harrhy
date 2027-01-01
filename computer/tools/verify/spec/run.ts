import assert from "node:assert/strict";
import { documents } from "./documents.ts";
import { checkPicture } from "../../../hosts/web/test/guest.ts";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { guestCall, type ResourcePort } from "../../../hosts/web/src/guest.ts";
import type {
  ValidatorExports,
  GuestExports,
} from "../../../hosts/web/src/abi.ts";

process.chdir(fileURLToPath(new URL("../../../", import.meta.url)));
const out = "target/conformance";
const dir = "tools/verify/spec";
mkdirSync(out, { recursive: true });
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { stdio: "inherit" });
const odin = process.env.COMPUTER_ODIN || "odin";
const edge = "target/migration/wasm/lib";
const dawn = "target/migration/dawn";
const release = readdirSync(dawn).find((name) => name.startsWith("Dawn-"));
assert(release, "Build the desktop to provision Dawn");
const vpx = execFileSync("pkg-config", ["--cflags", "--libs", "vpx"], {
  encoding: "utf8",
})
  .trim()
  .split(/\s+/);
const link = [
  "-L" + edge,
  "-lwasmedge",
  "-Wl,-rpath," + process.cwd() + "/" + edge,
  dawn + "/" + release + "/lib/libwebgpu_dawn.a",
  ...(process.platform === "darwin"
    ? [
        "-Wl,-dead_strip",
        "-lc++",
        ...[
          "Foundation",
          "CoreFoundation",
          "Cocoa",
          "Metal",
          "IOSurface",
          "QuartzCore",
          "IOKit",
        ].flatMap((name) => ["-framework", name]),
      ]
    : ["-Wl,--gc-sections", "-lstdc++", "-lpthread", "-ldl", "-lm"]),
];
const strict = ["-vet", "-strict-style"];
run(
  odin,
  "build",
  dir + "/web",
  "-target:freestanding_wasm32",
  "-source-code-locations:filename",
  "-no-entry-point",
  "-o:speed",
  ...strict,
  "-out:" + out + "/session.wasm",
);
interface Probe extends GuestExports {
  probe_select(index: number): number;
}
type Inputs = {
  id: string;
  host: string;
  guest: string;
  validator: string;
  delay?: string;
};
async function webTrace(
  { id, host, guest, validator, delay }: Inputs,
  invoke: typeof guestCall,
  provider?: ReturnType<typeof documents>,
) {
  const [session, program, validate] = await Promise.all(
    [host, guest, validator].map((bytes) =>
      WebAssembly.compile(Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))),
    ),
  );
  const core = new WebAssembly.Instance(session)
    .exports as unknown as ResourcePort & {
    project_advance(tick: number): void;
  };
  function mount(owner: number, target: number, rights: number) {
    if (provider) return provider.mount(owner, target, rights);
    const path = new TextEncoder().encode("/project/notes");
    const p = core.guest_buffer(path.length);
    new Uint8Array(core.memory.buffer, p, path.length).set(path);
    if (core.guest_mount(owner, target, rights))
      throw Error("host mount failed");
  }
  mount(0, 1, 39);
  mount(1, 2, 39);
  mount(1, 3, 7);
  mount(2, 4, 5);
  let calls = 0;
  const [bom] = WebAssembly.Module.customSections(program, "footbag.bom");
  const carts = Array.from({ length: 4 }, (_, index) => {
    const check = new WebAssembly.Instance(validate)
      .exports as unknown as ValidatorExports;
    let bytes = 0;
    const cart = new WebAssembly.Instance(program, {
      env: {
        fe_sys(
          token: number,
          op: number,
          src: number,
          n: number,
          dst: number,
          cap: number,
        ): number {
          if (
            token ||
            op !== 12 ||
            !(check.prov_authority() & 8) ||
            ++calls > check.prov_max_syscalls() >>> 0 ||
            (bytes += n + cap) > check.prov_max_syscall_io() >>> 0
          )
            throw Error(
              "unexpected import or budget " +
                [
                  token,
                  op,
                  calls,
                  bytes,
                  check.prov_authority(),
                  check.prov_max_syscalls(),
                  check.prov_max_syscall_io(),
                ],
            );
          const mem = cart.memory.buffer;
          const req = new Uint8Array(mem, src, n),
            reply = new Uint8Array(mem, dst, cap);
          return provider
            ? provider.call(index + 1, req, reply)
            : invoke(core, index + 1, req, reply);
        },
      },
    }).exports as unknown as Probe;
    if (!check.memory_limits(1024, 65536)) throw Error("invalid memory offer");
    new Uint8Array(
      check.memory.buffer,
      check.staging_ptr(),
      bom.byteLength,
    ).set(new Uint8Array(bom));
    const initial = cart.memory.buffer.byteLength / 65536;
    const rc = check.bom_validate_and_provision(
      bom.byteLength,
      initial,
      65535,
      0x3fffff,
      1,
      640,
      480,
      8,
    );
    if (rc !== 0) throw Error("provisioning: " + rc);
    if (
      cart.fe_wasm_configure(check.prov_ram_bytes(), check.prov_tx_bytes()) ||
      cart.fe_wasm_init()
    )
      throw Error("cart initialization failed");
    return {
      cart,
      check,
      reset() {
        bytes = 0;
      },
    };
  });
  const trace: string[] = [];
  let processDelay: ((tx: Uint8Array) => void) | undefined;
  if (delay) {
    const module = await WebAssembly.compile(
      Uint8Array.from(atob(delay), (c) => c.charCodeAt(0)),
    );
    const kernel = new WebAssembly.Instance(module).exports as unknown as {
      memory: WebAssembly.Memory;
      setup(): number;
      process(n: number): number;
    };
    const address = kernel.setup();
    const descriptor = new Uint32Array(kernel.memory.buffer, address, 5);
    if (
      descriptor[0] !== 0x32505344 ||
      descriptor[1] !== 1 ||
      descriptor[2] !== 1
    )
      throw Error("unexpected Delay module");
    const header = 8 + 128;
    const words = new Uint32Array(
      kernel.memory.buffer,
      descriptor[4],
      header + 512,
    );
    words[0] = 256;
    words[1] = 100 << 16;
    if (!kernel.process(128) || !kernel.process(128))
      throw Error("Delay warmup");
    processDelay = (tx) => {
      const pcm = new DataView(tx.buffer, tx.byteOffset, tx.length);
      for (let j = 0; j < 128; j++)
        words[header + 2 * j] = pcm.getUint32(24 + 8 * j, true);
      if (!kernel.process(128)) throw Error("Delay block");
      for (let j = 0; j < 128; j++)
        if (words[header + 256 + 2 * j] !== pcm.getUint32(28 + 8 * j, true))
          throw Error("Delay mismatch at frame " + j);
    };
  }
  for (let i = 0; ; i++) {
    if (id === "project-views") core.project_advance(i);
    const actor = carts[0].cart.probe_select(i);
    if (actor < 0) break;
    if (
      (id === "revocation" && i === 4) ||
      (id === "remote-execution" && i === 2)
    )
      mount(2, 2, 0);
    if (id === "revocation" && i === 7) mount(1, 2, 39);
    calls = 0;
    const { cart, check, reset } = carts[actor - 1];
    reset();
    const rx = new DataView(cart.memory.buffer, cart.fe_wasm_tick_in_ptr(), 80);
    rx.setUint32(0, i, true);
    rx.setUint32(12, 5, true);
    rx.setUint32(16, 1, true);
    rx.setUint32(28, i, true);
    const n = cart.fe_wasm_tick(i);
    if (provider) provider.finish(actor);
    else core.guest_finish(actor);
    if (n < 0 || n > cart.fe_wasm_cmd_buf_cap())
      throw Error(id + " step " + i + " guest result " + n);
    const tx = new Uint8Array(
      cart.memory.buffer,
      cart.fe_wasm_cmd_buf_ptr(),
      n,
    );
    processDelay?.(tx);
    if (n) {
      new Uint8Array(check.memory.buffer, check.staging_ptr(), n).set(tx);
      const prepared = check.tx_prepare(n);
      if (prepared < 0 || check.tx_commit() !== prepared)
        throw Error(id + " rejected submission: " + prepared);
    }
    trace.push(
      [
        i,
        actor,
        calls,
        Array.from(tx, (b) => b.toString(16).padStart(2, "0")).join(""),
      ].join("\t"),
    );
  }

  return trace;
}

const common = ["-ffreestanding", "-O2", "-ffunction-sections", "-Isdk"];
const sdk = ["fe_posix", "cj", "fb_bom", "fb_color", "fe_marshal"];
for (const name of sdk)
  run(
    "clang",
    ...common,
    "-c",
    "sdk/" + name + ".c",
    "-o",
    out + "/native" + name + ".o",
  );
run(
  odin,
  "build",
  dir + "/native",
  ...strict,
  "-build-mode:obj",
  "-use-single-module",
  "-define:LINK_VALIDATOR=true",
  "-collection:vendor=" + dawn + "/vendor",
  "-define:COMPUTER_DAWN=true",
  "-out:" + out + "/runner.o",
);
run(
  "clang",
  ...common,
  "-DFB_NO_LINKED_ROOT",
  "-c",
  "hosts/native/odin/linked/bridge.c",
  "-o",
  out + "/bridge.o",
);
const cases = readdirSync(dir + "/carts")
  .filter((f) => f.endsWith(".h"))
  .toSorted();
assert(cases.length);
const evidence = [];
const report = out + "/evidence.json";
writeFileSync(report, "[]\n");
for (const file of cases) {
  const id = file.slice(0, -2);
  const guest = [
    ...common,
    '-DSCENARIO="carts/' + file + '"',
    "-c",
    dir + "/cart.c",
  ];
  const staging = out + "/src/" + id;
  mkdirSync(staging, { recursive: true });
  const name = id.replaceAll("-", "_");
  const source = readFileSync(dir + "/cart.c", "utf8").replace(
    "#include SCENARIO",
    readFileSync(dir + "/carts/" + file, "utf8"),
  );
  writeFileSync(staging + "/main.c", source);
  writeFileSync(
    staging + "/cart.kv3",
    '{ id = "' +
      name +
      '" uses = ["guest.cj","host.files","host.audio","host.surface","host.display"] }',
  );
  run("target/tools/bake", "--program", staging, out);
  const wasm = out + "/target/" + name + ".wasm";
  run("clang", ...guest, "-o", out + "/guest.o");
  const exe = out + "/" + id + "-native";
  run(
    "clang",
    out + "/runner.o",
    out + "/guest.o",
    out + "/bridge.o",
    ...sdk.map((n) => out + "/native" + n + ".o"),
    "target/tools/libcomputer_core_c89.a",
    "hosts/native/odin/player/video.c",
    ...vpx,
    ...link,
    "-o",
    exe,
  );
  const traceFor = (mode: string) =>
    execFileSync(exe, [id, wasm, mode], { encoding: "utf8" })
      .replace(/\r?\n$/, "")
      .split(/\r?\n/);
  const native = traceFor("native");
  const edgeTrace = traceFor("wasmedge");
  assert.deepEqual(edgeTrace, native);
  if (id === "graphics")
    console.log("Native Dawn readback for linked and AOT guests");
  const inputs = {
    id,
    delay:
      id === "dsp" ? readFileSync("carts/delay/dsp.wasm", "base64") : undefined,
    host: readFileSync(out + "/session.wasm", "base64"),
    guest: readFileSync(wasm, "base64"),
    validator: readFileSync("hosts/web/host_validator.wasm", "base64"),
  };
  const imports = WebAssembly.Module.imports(
    new WebAssembly.Module(readFileSync(wasm)),
  );
  assert(
    imports.every((x) => x.module === "env" && x.name === "fe_sys"),
    JSON.stringify(imports),
  );
  const web = await webTrace(inputs, guestCall);
  const hosts = ["linked", "wasmedge", "node"];
  if (
    [
      "filesystem",
      "concurrent-edits",
      "document-pages",
      "document-observers",
      "revocation",
      "remote-execution",
    ].includes(id)
  ) {
    assert.deepEqual(
      await webTrace(inputs, guestCall, documents()),
      native,
      id,
    );
    hosts.push("independent-documents");
  }
  if (process.env.COMPUTER_CHROME) {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      executablePath: process.env.COMPUTER_CHROME,
      headless: true,
    });
    try {
      const page = await browser.newPage();
      await page.route("https://guest.test/", (route) =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
      );
      await page.goto("https://guest.test/");
      await page.addScriptTag({
        content:
          "window.runGuest = args => (" +
          webTrace.toString() +
          ")(args," +
          guestCall.toString() +
          ")",
      });
      const chrome = await page.evaluate(
        (args: Inputs) =>
          (
            globalThis as unknown as {
              runGuest: (input: Inputs) => Promise<string[]>;
            }
          ).runGuest(args),
        inputs,
      );
      assert.deepEqual(chrome, web);
      hosts.push("chrome");
      if (id === "graphics" || id === "media")
        console.log(
          await page.evaluate(checkPicture, {
            id,
            hex: chrome[0].split("\t")[3],
          }),
        );
      console.log(id, "Chrome matches Wasm trace");
    } finally {
      await browser.close();
    }
  }
  for (const [target, trace] of [
    ["native", native],
    ["wasmedge", edgeTrace],
    ["wasm", web],
  ] as const) {
    writeFileSync(
      out + "/" + id + "." + target + ".tsv",
      trace.join("\n") + "\n",
    );
    assert(trace.length);
    for (const row of trace) {
      const [index, , , hex] = row.split("\t");
      const frame = Buffer.from(hex, "hex");
      if (id === "graphics") {
        assert.equal(frame.length, 80);
        assert.equal(frame.readUInt16LE(), 15);
        assert.equal(
          frame.subarray(64).toString("hex"),
          "ff0000ff00ff00ff0000ffffffffffff",
        );
      } else if (id === "media") {
        assert.equal(frame.length, 4160);
        for (let i = 0; i < 4096; i++)
          assert.equal(frame[64 + i], i % 4 === 3 || i % 128 >= 64 ? 255 : 0);
      } else if (id === "dsp") {
        assert.equal(frame.readUInt16LE(), 5);
        for (let i = 0; i < 256; i++)
          assert.equal(
            frame.readFloatLE(24 + 4 * i),
            i === (index === "0" ? 254 : 1) ? 0.5 : 0,
          );
      } else if (id === "remote-execution" && Number(index) < 3) {
        assert.equal(frame.readUInt32LE(16), Number(index) + 1);
      } else assert.equal(frame.length, 0);
    }
    console.log(id, target, trace.length, "steps passed");
  }
  assert.deepEqual(web, native, id);
  evidence.push({
    id,
    hosts,
    steps: native.length,
    calls: native.reduce((n, row) => n + Number(row.split("\t")[2]), 0),
    imports: imports.map((x) => x.name),
  });
}
writeFileSync(report, JSON.stringify(evidence, null, 2) + "\n");
