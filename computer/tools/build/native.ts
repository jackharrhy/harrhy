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

export function compileSignal(
  cart: string,
  file: string,
  instanceSafe: boolean,
) {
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
  const imports: string[] = [],
    entries: string[] = [];
  for (const [i, cart] of carts.entries()) {
    if (!existsSync(cart + "/dsp/kernel.odin")) continue;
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
