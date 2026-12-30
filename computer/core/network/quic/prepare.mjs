// Build pinned upstream sources only during development or packaging.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const dir = resolve("target/quic");
mkdirSync(dir, { recursive: true });
function run(file, ...args) {
  execFileSync(file, args, { cwd: dir, stdio: "inherit" });
}
function source(path, repo, sha) {
  if (!existsSync(resolve(dir, path))) {
    run("git", "clone", "--no-checkout", "https://github.com/" + repo, path);
    run("git", "-C", path, "checkout", "--detach", sha);
  }
  const tip = execFileSync("git", ["-C", path, "rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  }).trim();
  if (tip !== sha) throw Error("Unexpected revision in " + path);
  run("git", "-C", path, "diff", "--exit-code", "HEAD");
}
source(
  "picoquic",
  "private-octopus/picoquic",
  "10be0f5b8187136f868c94a980be18c9f7461806",
);
source("ptls", "h2o/picotls", "e446233b4100ebcdec60901c05bfb7f4cd369c5d");
run("git", "-C", "ptls", "submodule", "update", "--init", "--depth=1");
const root =
  process.env.OPENSSL_ROOT ||
  (process.platform === "darwin" ? "/opt/homebrew/opt/openssl" : "");
const windows = process.platform === "win32";
run(
  "cmake",
  "-S",
  "picoquic",
  "-B",
  "build",
  "-DCMAKE_BUILD_TYPE=Release",
  ...(windows
    ? [
        `-DCMAKE_C_FLAGS=/I"${resolve(dir, "ptls/picotlsvs/picotls").replaceAll("\\", "/")}" /D_WINDOWS /D_CRT_SECURE_NO_WARNINGS`,
      ]
    : []),
  ...(process.env.PKG_CONFIG
    ? ["-DPKG_CONFIG_EXECUTABLE=" + process.env.PKG_CONFIG]
    : []),
  ...(root ? ["-DOPENSSL_ROOT_DIR=" + root] : []),
  "-DPICOQUIC_FETCH_PTLS=ON",
  "-DFETCHCONTENT_SOURCE_DIR_PICOTLS=" + resolve(dir, "ptls"),
  "-Dpicoquic_BUILD_TESTS=OFF",
  "-DBUILD_PICO_SIM=OFF",
  "-DDISABLE_DEBUG_PRINTF=ON",
);
run(
  "cmake",
  "--build",
  "build",
  "--config",
  "Release",
  "-j",
  "4",
  "--target",
  "picohttp-core",
);
run(
  process.env.CC || "clang",
  "-O2",
  "-std=gnu11",
  "-Wall",
  "-Iptls/include",
  "-Ipicoquic/picohttp",
  "-Ipicoquic/picoquic",
  ...(windows
    ? ["-D_WINDOWS", "-D_WIN32_WINNT=0x0A00", "-fms-runtime-lib=dll"]
    : []),
  "-c",
  resolve("core/network/quic/bridge.c"),
  "-o",
  "bridge.o",
);
run(
  process.env.CC || "clang",
  "-O2",
  "-std=c11",
  "-Wall",
  ...(root ? ["-I" + root + "/include"] : []),
  ...(windows ? ["-fms-runtime-lib=dll"] : []),
  "-c",
  resolve("core/network/quic/identity.c"),
  "-o",
  "identity.o",
);
if (windows) {
  const lib = (name) => {
    const base = name.startsWith("picotls")
      ? "build/_deps/picotls-build/"
      : "build/";
    return [base + "Release/", base]
      .map((d) => d + name + ".lib")
      .find((p) => existsSync(resolve(dir, p)));
  };
  run(
    process.env.CC || "clang",
    "-O2",
    "-fms-runtime-lib=dll",
    "-D_WINDOWS",
    "-c",
    "ptls/picotlsvs/picotls/wintimeofday.c",
    "-o",
    "wintimeofday.o",
  );
  run(
    "llvm-lib",
    "/out:transport.lib",
    "bridge.o",
    "identity.o",
    "wintimeofday.o",
    ...[
      "picohttp-core",
      "picoquic-core",
      "picotls-openssl",
      "picotls-minicrypto",
      "picotls-core",
    ].map(lib),
  );
}
