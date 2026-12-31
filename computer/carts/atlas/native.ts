// Header-only tile decoder and JSON parser, pinned for offline rebuilds.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, existsSync, renameSync } from "node:fs";
import { resolve, join } from "node:path";

export function nativeAtlas(tmp: string) {
  const dir = resolve("target/deps/atlas");
  mkdirSync(dir, { recursive: true });
  function dependency(file: string, url: string, digest: string) {
    const dest = join(dir, file);
    const download = join(tmp, file);
    const existing = existsSync(dest);
    if (!existing)
      execFileSync("curl", ["-fsSL", "--retry", "2", url, "-o", download]);
    if (
      createHash("sha256")
        .update(readFileSync(existing ? dest : download))
        .digest("hex") !== digest
    )
      throw Error("Unexpected Atlas dependency " + file);
    if (!existing) renameSync(download, dest);
    if (file.endsWith(".tgz")) execFileSync("tar", ["-xzf", dest, "-C", tmp]);
  }
  dependency(
    "vtzero-1.2.0.tgz",
    "https://codeload.github.com/mapbox/vtzero/tar.gz/refs/tags/v1.2.0",
    "bdbd4a70404fbd6efc8588cc34065aa401b3bcd2533b532e68ff790267f4fc23",
  );
  dependency(
    "protozero-1.8.0.tgz",
    "https://codeload.github.com/mapbox/protozero/tar.gz/refs/tags/v1.8.0",
    "d95ca543fc42bd22b8c4bce1e6d691ce1711eda4b4910f7863449e6517fade6b",
  );
  dependency(
    "json.hpp",
    "https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp",
    "aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63",
  );
  const win = process.platform === "win32",
    obj = join(tmp, win ? "atlas.obj" : "atlas.o");
  execFileSync(
    "clang++",
    [
      "-std=c++17",
      "-O2",
      "-DNDEBUG",
      ...(win ? ["-fms-runtime-lib=dll"] : ["-fPIC"]),
      "-I" + dir,
      "-I" + join(tmp, "vtzero-1.2.0/include"),
      "-I" + join(tmp, "protozero-1.8.0/include"),
      "-DATLAS_ROOT=" + JSON.stringify(process.cwd()),
      "-c",
      "carts/atlas/native.cpp",
      "-o",
      obj,
    ],
    { stdio: "inherit" },
  );
  return [
    obj,
    ...(win
      ? ["-lwinhttp"]
      : ["-lcurl", process.platform === "darwin" ? "-lc++" : "-lstdc++"]),
  ];
}

// Build the offline importer along with the trusted cart. No interpreter
// or build tools are involved when a user selects Create in Stitch.
export function installImporter(tmp: string, root: string) {
  const file =
    process.platform === "win32" ? "atlas-import.exe" : "atlas-import";
  execFileSync(
    process.env.COMPUTER_ODIN || "odin",
    [
      "build",
      "tools/atlas",
      "-collection:engine=engine",
      "-collection:shared=shared",
      "-define:ATLAS_ROOT=" + process.cwd(),
      "-out:" + join(tmp, file),
      "-o:speed",
      "-vet",
      "-strict-style",
      ...(process.platform === "darwin"
        ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
        : []),
    ],
    { stdio: "inherit" },
  );
  renameSync(join(tmp, file), join(root, file));
}
