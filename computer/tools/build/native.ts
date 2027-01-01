// The host build supplies source directories. A portable manifest never
// selects a library, import path or function. Rebuild the portable sibling
// from the reviewed sources before registering its exact digest.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readdirSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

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
// The Nix target ships just the World player on every platform.
export const combinedDesktop =
  process.platform === "darwin" && process.env.COMPUTER_RELEASE !== "1";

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

// Odin orders some procedures by byte offset. Windows distributions ship
// CRLF sources, so a matching compiler revision alone is insufficient.
let normalizedRoot: string | undefined;
function signalEnvironment(odin: string) {
  if (!normalizedRoot) {
    const root = execFileSync(odin, ["root"], { encoding: "utf8" }).trim();
    if (
      !readFileSync(resolve(root, "base/runtime/internal.odin")).includes(
        "\r\n",
      )
    ) {
      normalizedRoot = root;
    } else {
      const tmp = mkdtempSync(resolve("target", ".dsp-odin-"));
      process.once("exit", () => rmSync(tmp, { recursive: true, force: true }));
      mkdirSync(resolve(tmp, "vendor"));
      for (const lib of ["base", "core"]) {
        const source = resolve(root, lib);
        for (const name of readdirSync(source, {
          recursive: true,
          encoding: "utf8",
        })) {
          if (!name.endsWith(".odin")) continue;
          const out = resolve(tmp, lib, name);
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(
            out,
            readFileSync(resolve(source, name), "utf8").replaceAll(
              "\r\n",
              "\n",
            ),
          );
        }
      }
      normalizedRoot = tmp;
    }
  }
  return { ...process.env, ODIN_ROOT: normalizedRoot };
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
  const sdk = resolve(process.env.WASI_SDK_PATH || "target/wasi-sdk");
  const versionPath = resolve(sdk, "VERSION");
  const version = existsSync(versionPath)
    ? readFileSync(versionPath, "utf8")
    : "";
  if (
    !/^35\.0\+m\r?\n/.test(version) ||
    !/^llvm-version: 23\.1\.6$/m.test(version)
  )
    throw Error(
      "DSP builds require WASI SDK 35.0 (LLVM 23.1.6) at " +
        sdk +
        " or set WASI_SDK_PATH",
    );
  const run = (tool: string, args: string[]) =>
    execFileSync(
      resolve(sdk, "bin", tool + (process.platform === "win32" ? ".exe" : "")),
      args,
      { stdio: "inherit" },
    );
  mkdirSync("target", { recursive: true });
  const dir = mkdtempSync(resolve("target", ".dsp-"));
  try {
    // Odin nightlies ship different LLVM backends per OS. Emit one unoptimized
    // module and let the same SDK optimize, generate code and link everywhere.
    const odin = process.env.COMPUTER_ODIN ?? "odin";
    execFileSync(
      odin,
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
        "-o:none",
        "-vet",
        "-strict-style",
        "-use-single-module",
        "-thread-count:1",
        "-source-code-locations:filename",
        "-build-mode:llvm-ir",
        "-out:" + dir,
      ],
      { stdio: "inherit", env: signalEnvironment(odin) },
    );
    const obj = resolve(dir, "processor.o");
    run("clang", [
      "-Wno-override-module",
      "-O3",
      "-c",
      resolve(dir, "processor.ll"),
      "-o",
      obj,
    ]);
    const inputs = [obj];
    if (support) {
      const c = resolve(dir, "support.o");
      run("clang", [
        "-O3",
        "-DNDEBUG",
        "-mbulk-memory",
        "-c",
        support,
        "-o",
        c,
      ]);
      inputs.push(
        c,
        "-L" + resolve(sdk, "share/wasi-sysroot/lib/wasm32-wasip1"),
        "-lm",
        "-lc",
      );
    }
    // Local symbol names include source offsets and the linker output path.
    const out = resolve(dir, "dsp.wasm");
    run("wasm-ld", [
      ...inputs,
      "--stack-first",
      "-z",
      "stack-size=1048576",
      "--no-entry",
      "--strip-all",
      "-o",
      out,
    ]);
    const bytes = readFileSync(out);
    const mod = new WebAssembly.Module(bytes);
    if (WebAssembly.Module.imports(mod).length)
      throw Error("DSP imports are not supported in " + cart);
    writeFileSync(file, bytes);
    return bytes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
    const digest = createHash("sha256").update(bytes).digest();
    if (!bytes.equals(portable))
      throw Error(
        `DSP mismatch for ${cart}: packaged ${createHash("sha256").update(portable).digest("hex")}, rebuilt ${digest.toString("hex")}. Check Odin revision and rebuild the portable DSP.`,
      );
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
