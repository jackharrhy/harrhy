// Opt-in test executable. Always compile portable inputs from the same local
// sources as the linked factories. Rebuild on every run, with no native cache.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const staging = mkdtempSync("target/rack/link-");
const root = staging + "/native";
try {
  cpSync("tools/verify/rack/native", root, { recursive: true });
  const layout = readFileSync("carts/stitch/vcv.kv3", "utf8");
  const ids = Array.from(layout.matchAll(/app = "(\w+)"/g), (m) => m[1]);
  const imports: string[] = [],
    entries: string[] = [];
  const odin = process.env.COMPUTER_ODIN ?? "odin";
  for (const [i, id] of ids.entries()) {
    const generated = /^rack_\d+$/.test(id);
    const cart = generated ? "target/rack/generated/" + id : "carts/" + id;
    const file = root + "/dsp.wasm";
    execFileSync(
      odin,
      [
        "build",
        "sdk/odin/signal/module",
        "-collection:effect=" + resolve(cart),
        ...(generated ? ["-define:SIGNAL_INSTANCE_SAFE=true"] : []),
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
    if (!bytes.equals(readFileSync(cart + "/dsp.wasm")))
      throw Error(
        "Rebuild the desktop and regenerate matched inputs for " + id,
      );
    const digest = createHash("sha256").update(bytes).digest();
    imports.push("import cart" + i + ' "../../../../' + cart + '/dsp"');
    entries.push(
      "    trusted[{" +
        Array.from(digest).join(",") +
        "}]=cart" +
        i +
        ".kernel",
    );
  }
  writeFileSync(
    root + "/manifest.odin",
    [
      "package main",
      'import "base:runtime"',
      ...imports,
      "@(init)",
      'install_test_kernels :: proc "contextless"() {',
      "    context=runtime.default_context()",
      ...entries,
      "}",
      "",
    ].join("\n"),
  );
  const lib = resolve("target/migration/wasm/lib");
  const linker =
    process.platform === "win32"
      ? "/LIBPATH:" + lib
      : (process.platform === "darwin" ? "-fuse-ld=/usr/bin/ld " : "") +
        "-L" +
        lib +
        " -Wl,-rpath," +
        lib;
  execFileSync(
    odin,
    [
      "build",
      root,
      "-o:speed",
      "-vet",
      "-strict-style",
      "-out:target/rack/compare" + (process.platform === "win32" ? ".exe" : ""),
      "-extra-linker-flags:" + linker,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(staging, { recursive: true, force: true });
}
