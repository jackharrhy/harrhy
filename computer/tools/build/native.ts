// The host build supplies source directories. A portable manifest never
// selects a library, import path or function. Rebuild the portable sibling
// from the reviewed sources before registering its exact digest.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

// A game's projection can narrow the reviewed catalog, never extend it.
export function stockApps(bundle?: string): string[] {
  const stock = readFileSync("carts/catalog.txt", "utf8").trim().split(/\s+/);
  if (!bundle) return stock;
  const { projection } = JSON.parse(
    readFileSync(resolve(bundle, "boot.json"), "utf8"),
  );
  const needed = new Set(projection.apps.map(({ id }: { id: string }) => id));
  return stock.filter((id) => needed.has(id));
}

// On macOS the World executable is also the standalone Stitch executable.
// The wall's projection still restricts which programs it can actually open.
export const combinedDesktop = process.platform === "darwin";

export function desktopApps(): string[] {
  const local = readFileSync("carts/desktop.txt", "utf8").trim().split(/\s+/);
  return [...stockApps(), ...local.filter(Boolean)];
}

// Only a reviewed cart in this checkout can add compiled C to a kernel.
// Downloaded cartridges provide Wasm bytes, never compiler inputs.
function signalSupport(cart: string) {
  const src = resolve(cart, "dsp/support.c");
  if (!existsSync(src)) return;
  if (
    !["", "/sn76489", "/aypsg", "/dmgapu"].some(
      (suffix) => resolve(cart) === resolve("tools/song/furnace" + suffix),
    ) &&
    !stockApps().some((id) => resolve("carts", id) === resolve(cart))
  )
    throw Error("Unreviewed DSP support source");
  return src;
}

export function compileSignal(
  cart: string,
  file: string,
  instanceSafe: boolean,
  outputs?: number,
) {
  const flags: string[] = [];
  if (outputs !== undefined) {
    if (!Number.isSafeInteger(outputs) || outputs <= 0)
      throw Error("Invalid signal output count");
    flags.push("-define:SIGNAL_OUTPUTS=" + outputs);
  }
  const support = signalSupport(cart);
  if (support) {
    const sdk = resolve(process.env.WASI_SDK_PATH || "target/wasi-sdk");
    const lib = resolve(sdk, "share/wasi-sysroot/lib");
    const target = existsSync(resolve(lib, "wasm32-wasip1"))
      ? "wasm32-wasip1"
      : "wasm32-wasi";
    execFileSync(
      resolve(sdk, "bin/clang"),
      [
        "-O3",
        "-DNDEBUG",
        "-mbulk-memory",
        "-c",
        support,
        "-o",
        resolve(cart, "dsp/support.o"),
      ],
      { stdio: "inherit" },
    );
    flags.push('-extra-linker-flags:-L"' + resolve(lib, target) + '" -lm -lc');
  }
  execFileSync(
    process.env.COMPUTER_ODIN ?? "odin",
    [
      "build",
      "sdk/odin/signal/module",
      "-collection:effect=" + resolve(cart),
      ...(instanceSafe ? ["-define:SIGNAL_INSTANCE_SAFE=true"] : []),
      ...(existsSync(cart + "/dsp/asset.odin")
        ? ["-define:SIGNAL_ASSET=true"]
        : []),
      ...flags,
      "-target:freestanding_wasm32",
      "-no-entry-point",
      "-o:speed",
      "-vet",
      "-strict-style",
      "-out:" + file,
    ],
    { stdio: "inherit" },
  );
  const bytes = readFileSync(file);
  const mod = new WebAssembly.Module(bytes);
  if (WebAssembly.Module.imports(mod).length)
    throw Error("DSP imports are not supported in " + cart);
  return bytes;
}

export function manifest(root: string, carts: string[], name = "registry") {
  mkdirSync(root, { recursive: true });
  const path = (dir: string) => relative(root, dir).split(sep).join("/");
  const support: string[] = [];
  const imports: string[] = [],
    entries: string[] = [];
  for (const [i, cart] of carts.entries()) {
    if (!existsSync(cart + "/dsp/kernel.odin")) continue;
    const native = signalSupport(cart);
    if (native) support.push(native);
    const file = root + "/dsp.wasm";
    const portable = readFileSync(cart + "/dsp.wasm");
    const instanceSafe = WebAssembly.Module.exports(
      new WebAssembly.Module(portable),
    ).some((e) => e.name === "create_state");
    const bytes = compileSignal(cart, file, instanceSafe);
    if (!bytes.equals(portable))
      throw Error("Rebuild the portable DSP for " + cart);
    const digest = createHash("sha256").update(bytes).digest();
    imports.push("import cart" + i + ' "' + path(cart + "/dsp") + '"');
    entries.push(
      "    processors.register({" +
        Array.from(digest).join(",") +
        "},cart" +
        i +
        ".kernel)",
    );
  }
  const pocket = resolve("carts/pocket/dsp/support.c");
  if (
    support.includes(resolve("carts/dmgapu/dsp/support.c")) &&
    !support.includes(pocket)
  )
    support.push(pocket);
  writeFileSync(root + "/support.json", JSON.stringify(support));
  const source = ["package " + name];
  if (entries.length)
    source.push(
      'import "base:runtime"',
      'import processors "' + path("hosts/native/odin/processors") + '"',
      ...imports,
      "@(init)",
      'register_kernels :: proc "contextless"() {',
      "    context=runtime.default_context()",
      ...entries,
      "}",
    );
  writeFileSync(root + "/manifest.odin", source.join("\n") + "\n");
}
