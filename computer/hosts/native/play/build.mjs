import { execFileSync as run } from "node:child_process";
import {
  combinedDesktop,
  desktopApps,
  manifest,
  stockApps,
} from "../../../tools/build/native.ts";
import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { win, mac, odinTarget, target } from "../../../tools/build/target.ts";
const lib =
  process.env.EDGE_LIB ||
  process.cwd() + "/target/migration/wasm/" + (!mac && !win ? "lib64" : "lib");
const computer = process.argv.indexOf("--computer");
const plan = computer > 0;
const player = plan ? computer : process.argv.indexOf("--player");
const physics = !plan;
const defines = [];
// Use the local static VP8 library when available. Unpackaged machines
// still negotiate lossless pixels without a new runtime dependency.
const video = [];
const pkg = (v, name = "vpx") =>
  run("pkg-config", ["--variable=" + v, name], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

if (player > 0 && !plan && process.env.COMPUTER_VPX !== "0") {
  let inc, vpxLibrary;
  try {
    inc = pkg("includedir");
    vpxLibrary = resolve(pkg("libdir"), "libvpx.a");
  } catch {}
  if (inc && existsSync(inc + "/vpx/vp8cx.h") && existsSync(vpxLibrary)) {
    defines.push("-define:COMPUTER_VPX=true");
    video.push("-I" + inc, "hosts/native/odin/player/video.c", vpxLibrary);
  } else if (process.env.COMPUTER_VPX === "1")
    throw Error("Requested libvpx headers and static library unavailable");
}
if (player > 0 && !plan && process.env.COMPUTER_OPUS !== "0") {
  let opus, inc;
  try {
    inc = pkg("includedir", "opus");
    opus = resolve(pkg("libdir", "opus"), "libopus.a");
  } catch {}
  if (inc && existsSync(inc + "/opus/opus.h") && opus && existsSync(opus)) {
    defines.push("-define:COMPUTER_OPUS=true");
    video.push("-I" + inc, "hosts/native/odin/player/live_audio.c", opus);
  } else if (process.env.COMPUTER_OPUS === "1")
    throw Error("Requested libopus headers and static library unavailable");
}
const gpu = player > 0 || process.argv.includes("--gpu");
const dir = player > 0 ? process.argv[player + 1] + "/" : "target/direct/",
  obj = dir + (gpu ? "window." : "probe.") + (win ? "obj" : "o");
const dawn = "target/migration/dawn";
const stock = win && player < 0 && Boolean(process.env.WGPU_LIB);
const gpuFlags = gpu
  ? [
      "-collection:vendor=" +
        (stock
          ? (process.env.WGPU_VENDOR ?? dir + "vendor")
          : dawn + "/vendor"),
      "-define:COMPUTER_PRESENTER=true",
      ...(stock ? [] : ["-define:COMPUTER_DAWN=true"]),
    ]
  : [];
if (player > 0 && existsSync(resolve(dir, "presets")))
  defines.push("-define:BOARD_PRESETS=" + resolve(dir, "presets"));
if (player > 0 && !plan)
  defines.push("-define:PLAYER_AOT=" + resolve(dir, "aot"));
if (
  player > 0 &&
  !plan &&
  readdirSync(dir).includes("firmware") &&
  readdirSync(resolve(dir, "firmware")).length
) {
  const media = resolve(
    process.env.COMPUTER_FIRMWARE_DIR || "target/firmware",
    "media",
  );
  if (existsSync(media)) defines.push("-define:BOARD_MEDIA=" + media);
  defines.push(
    "-define:BOARD_FIRMWARE=true",
    "-define:BOARD_SOURCES=" + resolve(dir, "firmware"),
    "-define:BOARD_IMAGES=" + resolve(dir, "compiled"),
  );
}
if (gpu && player < 0) defines.push("-define:FIRMWARE_DIAGNOSTICS=true");
const call = (cmd, args) => run(cmd, args, { stdio: "inherit" });
const root = plan
  ? process.argv.includes("--verify-compositor")
    ? "tools/verify/rack/compositor"
    : "hosts/native/computer/standalone"
  : player > 0
    ? "hosts/native/play"
    : gpu
      ? "tools/verify/direct/window"
      : "tools/verify/direct";
const profile = player < 0 && process.argv.includes("--profile-tick");
if (profile) defines.push("-define:PROFILE_TICK=true");
const collections = [
  "direct=" + (profile ? "target/direct/meter" : dir),
  "computer=sdk/odin",
];
if (physics) collections.push("engine=engine", "shared=shared");
if (gpu && player > 0) defines.push("-define:CANVAS_COMPILER=true");
if (gpu && (player < 0 || process.env.COMPUTER_FRAME_PROFILE === "1"))
  defines.push("-define:COMPUTER_FRAME_PROFILE=true");
if (!process.argv.includes("--link-only")) {
  if (player > 0 && !plan) {
    const bundle = process.argv
      .find((s) => s.startsWith("--bundle="))
      ?.slice(9);
    const sources = (combinedDesktop ? desktopApps() : stockApps(bundle)).map(
      (id) => "carts/" + id,
    );
    manifest(resolve(dir, "registry"), sources);
  }
  call(process.env.COMPUTER_ODIN || "odin", [
    "build",
    root,
    ...odinTarget,
    "-source-code-locations:filename",
    ...gpuFlags,
    ...defines,
    "-define:LINK_VALIDATOR=true",
    ...collections.map((x) => "-collection:" + x),
    "-build-mode:obj",
    "-use-single-module",
    process.env.COMPUTER_OPT || "-o:speed",
    "-out:" + obj,
  ]);
}
const sdk = [
  "fe_posix",
  "cj",
  "fb_kv3",
  "fe_marshal",
  "fb_vec",
  "fb_color",
  "fb_theme",
  "odin/vector/bridge",
  ...(physics ? ["box3d/bridge"] : []),
].map((x) => "sdk/" + x + ".c");
const box = !physics
  ? []
  : readdirSync("sdk/box3d/src")
      .toSorted()
      .filter((x) => !x.startsWith(".") && x.endsWith(".c"))
      .map((x) => "sdk/box3d/src/" + x);
const opts = win
  ? [
      "-fms-runtime-lib=dll",
      "-D_DLL",
      "-D_MT",
      lib + "/wasmedge.lib",
      "-ladvapi32",
      "-luser32",
      "-lshell32",
      "-lws2_32",
      "-lole32",
      "-luuid",
      "-lwinmm",
      "-lbcrypt",
    ]
  : [
      "-L" + lib,
      "-Wl,-rpath," +
        (player > 0 && !mac
          ? "$ORIGIN"
          : mac && process.env.COMPUTER_RELEASE === "1"
            ? "@executable_path"
            : resolve(lib)),
      "-lwasmedge",
      "-lm",
      ...(mac ? [] : ["-lpthread", "-ldl", "-no-pie"]),
    ];
// Link the same dynamic CRT as Dawn and the C libraries. A static CRT
// default from an object file leaves the imported UCRT functions unresolved.
if (win) {
  const vc = process.env.VCToolsInstallDir;
  opts.push(
    "-Wl,/nodefaultlib:libcmt.lib,/nodefaultlib:libucrt.lib,/nodefaultlib:libvcruntime.lib",
    "-lmsvcrt",
    "-lucrt",
    "-lvcruntime",
    vc ? resolve(vc, "lib/x64/msvcprt.lib") : "-lmsvcprt",
  );
}
if (player > 0) {
  const base = "target/quic/",
    ptls = base + "build/_deps/picotls-build/";
  const ssl =
    process.env.OPENSSL_ROOT || (mac ? "/opt/homebrew/opt/openssl" : "");
  if (!plan) opts.push("target/migration/network/loopback.o");
  if (win)
    opts.push(
      base + "transport.lib",
      ...["ssl", "crypto"].map((name) =>
        ssl ? resolve(ssl, "lib", "lib" + name + ".lib") : "-llib" + name,
      ),
      "-lcrypt32",
    );
  else
    opts.push(
      base + "bridge.o",
      base + "identity.o",
      base + "build/libpicohttp-core.a",
      base + "build/libpicoquic-core.a",
      ...["openssl", "minicrypto", "core"].map(
        (name) => ptls + "libpicotls-" + name + ".a",
      ),
      ...(mac && process.env.COMPUTER_RELEASE !== "1"
        ? [ssl + "/lib/libssl.a", ssl + "/lib/libcrypto.a"]
        : ["-lssl", "-lcrypto", "-lpthread", "-ldl"]),
    );
}
if (player > 0)
  for (const name of plan
    ? ["computer_shader"]
    : [
        "computer_core_c89",
        "computer_geometry",
        "computer_shader",
        "computer_lua_c",
        "stb_image",
      ])
    opts.push("target/tools/" + (win ? name + ".lib" : "lib" + name + ".a"));
if (gpu) {
  // Standalone DX12 probes need the same compiler libraries as the player.
  if (win && player < 0 && !stock && process.env.WindowsSdkVerBinPath)
    for (const file of ["dxcompiler.dll", "dxil.dll"])
      copyFileSync(
        resolve(process.env.WindowsSdkVerBinPath, "x64", file),
        resolve(dir, file),
      );
  const release = stock
    ? ""
    : dawn + "/" + readdirSync(dawn).find((n) => n.startsWith("Dawn-"));
  const sdl =
    process.env.COMPUTER_SDL_DIR ||
    run(process.env.COMPUTER_ODIN || "odin", ["root"], {
      encoding: "utf8",
    }).trim() + "/vendor/sdl3";
  if (win)
    opts.push(
      stock ? process.env.WGPU_LIB : release + "/" + target.lib,
      "-ld3dcompiler",
      "-luserenv",
      "-lopengl32",
      "-loleaut32",
      "-lpropsys",
      sdl + "/SDL3.lib",
      "-ldxgi",
      "-ld3d12",
      "-ldxguid",
      "-lgdi32",
      "-lversion",
      "-lshlwapi",
      "-lkernel32",
      "-lruntimeobject",
      "-lsynchronization",
      "-lonecore",
      "-lntdll",
    );
  else if (mac)
    opts.push(
      release + "/" + target.lib,
      ...(process.env.COMPUTER_RELEASE === "1" ? [] : ["-L/opt/homebrew/lib"]),
      "-lSDL3",
      "-lc++",
      ...[
        "Foundation",
        "CoreFoundation",
        "CoreAudio",
        "CoreMIDI",
        "AudioToolbox",
        "AudioUnit",
        "Cocoa",
        "Metal",
        "IOSurface",
        "QuartzCore",
        "IOKit",
      ].flatMap((n) => ["-framework", n]),
    );
  else
    opts.push(
      release + "/" + target.lib,
      "-lSDL3",
      "-lstdc++",
      "-ldl",
      "-lpthread",
      "-lm",
    );
}
if (plan && mac)
  opts.push(
    "-Wl,-sectcreate,__TEXT,__info_plist,hosts/native/computer/camera.plist",
  );
const flags = physics
  ? ["-DBOX3D_DISABLE_SIMD", "-DB3_MAX_WORLDS=1", "-Isdk/box3d/include"]
  : [];
const support = physics ? [dir + "cart/main.c"] : [];
const dspSupport = resolve(dir, "registry/support.json");
if (player > 0 && existsSync(dspSupport))
  support.push(...JSON.parse(readFileSync(dspSupport, "utf8")));
if (!physics) flags.push("-DFB_NO_LINKED_ROOT");
const output =
  player > 0
    ? process.argv[player + 2]
    : dir + (gpu ? "game" : "run") + (win ? ".exe" : "");
call(process.env.COMPUTER_LINKER || "clang", [
  "-O2",
  "-ffp-contract=off",
  ...flags,
  "-DNDEBUG",
  "-Isdk",
  "sdk/fb_bom.c",
  obj,
  ...support,
  ...video,
  "hosts/native/odin/linked/bridge.c",
  ...sdk,
  ...box,
  ...opts,
  "-o",
  output,
]);
