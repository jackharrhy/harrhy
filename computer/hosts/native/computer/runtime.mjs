// Complete the locally built player with its platform dependencies.
import { copyFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";
import { openSSLDlls } from "./windows.mjs";

const out = resolve("target/desktop");
if (process.platform === "linux") {
  const player = join(out, "player");
  const deps = execFileSync("ldd", [player], {
    encoding: "utf8",
    env: {
      ...process.env,
      LD_LIBRARY_PATH: resolve(
        process.env.EDGE_LIB || "target/migration/wasm/lib64",
      ),
    },
  });
  for (const name of ["libwasmedge.so.0", "libSDL3.so.0"]) {
    const dep = deps
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith(name + " => /"));
    if (!dep) throw Error("Cannot locate " + name + " for " + player);
    const path = dep.slice(name.length + 4, dep.lastIndexOf(" ("));
    if (path !== join(out, name)) copyFileSync(path, join(out, name));
  }
}
if (process.platform === "win32") {
  const sdk = process.env.WindowsSdkVerBinPath;
  if (!sdk)
    throw Error(
      "Build from a Visual Studio developer shell with the Windows SDK",
    );
  for (const name of ["dxcompiler.dll", "dxil.dll"])
    copyFileSync(join(sdk, "x64", name), join(out, name));
  for (const name of openSSLDlls(out)) {
    const source = process.env.OPENSSL_ROOT
      ? join(process.env.OPENSSL_ROOT, "bin", name)
      : execFileSync("where.exe", [name], { encoding: "utf8" }).split(
          /\r?\n/,
        )[0];
    if (resolve(source) !== join(out, name))
      copyFileSync(source, join(out, name));
  }
  const odin = execFileSync(process.env.COMPUTER_ODIN || "odin", ["root"], {
    encoding: "utf8",
  }).trim();
  copyFileSync(join(odin, "vendor/sdl3/SDL3.dll"), join(out, "SDL3.dll"));
  copyFileSync(
    "target/migration/wasm/bin/wasmedge.dll",
    join(out, "wasmedge.dll"),
  );
}
const boot = join(out, "boot.kv3");
if (!existsSync(boot)) copyFileSync("hosts/native/boot.kv3", boot);
