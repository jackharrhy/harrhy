import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, relative, resolve } from "node:path";
import { cross, win, platform, target } from "./target.ts";

export function wasmtimeSdk() {
  const { url, sha256 } = target.wasmtime;
  const dir = resolve("target/wasmtime", platform);
  mkdirSync(dir, { recursive: true });
  const name = basename(url);
  const sdk = resolve(dir, name.replace(/\.(zip|tar\.xz)$/, ""));
  const archive = resolve(dir, name);
  const temp = mkdtempSync(dir + "/.prepare-");
  try {
    const cached = existsSync(archive);
    const src = cached ? archive : resolve(temp, name);
    if (!cached) execFileSync("curl", ["-fsSL", url, "-o", src]);
    if (createHash("sha256").update(readFileSync(src)).digest("hex") !== sha256)
      throw Error("Wasmtime SDK digest mismatch");
    if (!cached) renameSync(src, archive);
    if (!existsSync(sdk)) {
      if (cross) execFileSync("unzip", ["-q", archive, "-d", temp]);
      else execFileSync("tar", ["-xf", archive, "-C", temp]);
      try {
        renameSync(resolve(temp, basename(sdk)), sdk);
      } catch (err) {
        if (!existsSync(sdk)) throw err;
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return sdk;
}

// Link the adapter into each host. Only portable guest bytes reach the compiler.
export function wasmtimeBridge(embedded = false) {
  const root = wasmtimeSdk();
  const obj = resolve(root, win && embedded ? "test-adapter.o" : "adapter.o");
  const tmp = mkdtempSync(root + "/.compile-");
  try {
    execFileSync(process.env.COMPUTER_LINKER || "clang", [
      "-O2",
      "-c",
      ...(win
        ? [embedded ? "-fms-runtime-lib=static" : "-fms-runtime-lib=dll"]
        : ["-fPIC"]),
      "-I" + resolve(root, "include"),
      "core/wasm/wasmtime/wasmtime.c",
      "-o",
      tmp + "/adapter.o",
    ]);
    renameSync(tmp + "/adapter.o", obj);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return [
    obj,
    resolve(root, "lib", win ? "wasmtime.dll.lib" : "libwasmtime.a"),
  ];
}

// Odin removes a pair of quotes wrapping the whole linker option. Use
// repository-relative arguments so checkout paths with spaces still work.
export function wasmtimeOdinFlags() {
  return [
    ...(process.platform === "darwin" ? ["-fuse-ld=/usr/bin/ld"] : []),
    ...wasmtimeBridge(true).map((path) => relative(process.cwd(), path)),
  ].join(" ");
}
