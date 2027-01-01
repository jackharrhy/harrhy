// Build pinned upstream sources only during development or packaging.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const dir = resolve("target/quic");
mkdirSync(dir, { recursive: true });
function run(file, ...args) {
  execFileSync(file, args, { cwd: dir, stdio: "inherit" });
}
import sources from "../sources.json" with { type: "json" };
import { win as windows, cross } from "../../../tools/build/target.ts";
function source(path, pin) {
  const archives = process.env.COMPUTER_NETWORK_ARCHIVES;
  if (archives) {
    mkdirSync(resolve(dir, path), { recursive: true });
    run(
      "tar",
      "-xzf",
      resolve(archives, pin + ".tar.gz"),
      "-C",
      path,
      "--strip-components=1",
    );
    return;
  }
  const [repo, sha] = sources[pin].url
    .slice("https://codeload.github.com/".length)
    .split("/tar.gz/");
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
source("picoquic", "picoquic");
source("ptls", "ptls");
if (process.env.COMPUTER_NETWORK_ARCHIVES)
  source("ptls/deps/picotest", "picotest");
else run("git", "-C", "ptls", "submodule", "update", "--init", "--depth=1");
if (cross) {
  // clang-cl supports the builtins used by picotls but omits __GNUC__.
  // Keep its compile-time array check active in both macro definitions.
  if (!process.env.COMPUTER_NETWORK_ARCHIVES)
    throw Error("Cross builds require pinned archives");
  // MSVC's compatibility shim would erase Clang's SIMD vector attributes.
  for (const file of [
    "picoquic/picoquic/wincompat.h",
    "ptls/picotlsvs/picotls/wincompat.h",
  ]) {
    const header = resolve(dir, file);
    writeFileSync(
      header,
      readFileSync(header, "utf8").replace("#define __attribute__(X)", ""),
    );
  }
  const header = resolve(dir, "ptls/include/picotls.h");
  const contents = readFileSync(header, "utf8");
  const guard = "#if __GNUC__ >= 3";
  if (!contents.includes(guard))
    throw Error("Review the clang-cl picotls guard");
  writeFileSync(
    header,
    contents.replace(guard, guard + " || defined(__clang__)"),
  );
}
const root =
  process.env.OPENSSL_ROOT ||
  (process.platform === "darwin" && process.env.COMPUTER_RELEASE !== "1"
    ? "/opt/homebrew/opt/openssl"
    : "");

run(
  "cmake",
  "-S",
  "picoquic",
  "-B",
  "build",
  "-DCMAKE_BUILD_TYPE=Release",
  ...(cross
    ? [
        "-DCMAKE_TOOLCHAIN_FILE=" + process.env.CMAKE_TOOLCHAIN_FILE,
        "-DOPENSSL_SSL_LIBRARY=" + root + "/lib/libssl.lib",
        "-DOPENSSL_CRYPTO_LIBRARY=" + root + "/lib/libcrypto.lib",
        "-DOPENSSL_INCLUDE_DIR=" + root + "/include",
      ]
    : []),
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
