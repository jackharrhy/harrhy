// Explicit trusted build step. No boot document can invoke this.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const [id, source, image, ...args] = process.argv.slice(2);
const receiptOnly = args.includes("--receipt-only");
const options = args.filter(
  (arg) => !arg.startsWith("--out=") && arg !== "--receipt-only",
);
if (!image || !/^[a-z0-9_-]+$/.test(id))
  throw Error(
    "install.mjs id source-dir matching.wasm [--events] [--physics] [support.c ...]",
  );
const physics = options.includes("--physics");
import { mac, win, odinTarget } from "../../../tools/build/target.ts";
const ext = mac ? "dylib" : win ? "dll" : "so";
const sha = (data) => createHash("sha256").update(data).digest("hex");
const wasm = readFileSync(image);
if (!wasm.subarray(0, 8).equals(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])))
  throw Error("expected Wasm");
const root = resolve(
  args.find((arg) => arg.startsWith("--out="))?.slice(6) ?? "target/desktop",
);
for (const dir of receiptOnly ? ["native"] : ["native", "programs"])
  mkdirSync(join(root, dir), { recursive: true, mode: 0o700 });
const tmp = mkdtempSync(join(root, ".install-"));
try {
  const obj = join(tmp, win ? "cart.obj" : "cart.o"),
    lib = join(tmp, "cart." + ext);
  const collections = ["-collection:computer=sdk/odin"];
  if (existsSync(join(source, "config/profile.odin")))
    collections.push("-collection:direct=" + resolve(source, ".."));
  if (existsSync("programs")) collections.push("-collection:programs=programs");
  if (existsSync("shared")) collections.push("-collection:shared=shared");
  if (existsSync("engine")) collections.push("-collection:engine=engine");
  const odinSources = readdirSync(source).filter((name) =>
    name.endsWith(".odin"),
  );
  if (odinSources.length)
    execFileSync(
      process.env.COMPUTER_ODIN || "odin",
      [
        "build",
        source,
        ...odinTarget,
        "-source-code-locations:filename",
        ...collections,
        "-build-mode:obj",
        "-no-entry-point",
        "-reloc-mode:pic",
        "-o:speed",
        "-out:" + obj,
      ],
      { stdio: "inherit" },
    );
  const files = [
    "fb_bom",
    "fe_posix",
    "cj",
    "fb_kv3",
    "fe_marshal",
    "fb_vec",
    "fb_color",
    "fb_theme",
    "odin/vector/bridge",
  ].map((x) => "sdk/" + x + ".c");
  if (existsSync(join(source, "main.c"))) files.push(join(source, "main.c"));
  if (id === "atlas" && resolve(source) === resolve("carts/atlas")) {
    const { nativeAtlas, installImporter } =
      await import("../../../carts/atlas/native.ts");
    files.push(...nativeAtlas(tmp));
    installImporter(tmp, root);
  }
  for (const arg of options) {
    if (arg.endsWith(".c")) files.push(resolve(arg));
    else if (!["--events", "--physics"].includes(arg))
      throw Error("Unknown option " + arg);
  }
  if (physics)
    files.push(
      "-DBOX3D_DISABLE_SIMD",
      "-DB3_MAX_WORLDS=1",
      "-Isdk/box3d/include",
      "sdk/box3d/bridge.c",
      ...readdirSync("sdk/box3d/src")
        .toSorted()
        .filter((x) => x.endsWith(".c"))
        .map((x) => "sdk/box3d/src/" + x),
    );
  const flags = mac
    ? ["-dynamiclib", "-Wl,-dead_strip", "-Wl,-exported_symbol,_fe_link_v1"]
    : win
      ? [
          "-shared",
          "-Wl,/OPT:REF",
          "-fms-runtime-lib=dll",
          "-D_DLL",
          "-D_MT",
          "-lbcrypt",
        ]
      : [
          "-shared",
          "-fPIC",
          "-fvisibility=hidden",
          "-Wl,-Bsymbolic,-z,defs,--gc-sections",
          "-lm",
          "-lpthread",
          "-ldl",
        ];
  const sources = odinSources
    .map((x) => readFileSync(join(source, x), "utf8"))
    .join("\n");
  if (sources.includes('"computer:luacart"')) files.push("sdk/lua/cartridge.c");
  for (const symbol of ["fe_cart_checkpoint", "fe_cart_parameter"]) {
    if (!new RegExp("^" + symbol + "\\s*::", "m").test(sources)) continue;
    if (mac) flags.push("-Wl,-exported_symbol,_" + symbol);
    if (win) flags.push("-Wl,/EXPORT:" + symbol);
  }
  execFileSync(
    process.env.COMPUTER_LINKER || "clang",
    [
      "-O2",
      "-ffp-contract=off",
      "-ffunction-sections",
      "-fdata-sections",
      "-DNDEBUG",
      "-DFB_CART_PLUGIN",
      "-Isdk",
      ...(odinSources.length ? [obj] : []),
      "hosts/native/odin/linked/bridge.c",
      ...files,
      ...flags,
      "-o",
      lib,
    ],
    { stdio: "inherit" },
  );
  if (mac && process.env.COMPUTER_RELEASE !== "1")
    execFileSync("codesign", [
      "--force",
      "--sign",
      "-",
      "--timestamp=none",
      lib,
    ]);
  const library = sha(readFileSync(lib));
  const receipt =
    '{ id="' +
    id +
    '" library="' +
    library +
    '" events="' +
    Number(options.includes("--events")) +
    '" }\n';
  function publish(path, data) {
    const file = join(tmp, "next");
    writeFileSync(file, data);
    renameSync(file, join(root, path));
  }
  renameSync(lib, join(root, "native", library + "." + ext));
  publish("native/" + sha(wasm) + ".kv3", receipt);
  if (!receiptOnly) publish("programs/" + id + ".wasm", wasm);
  console.log(id, sha(wasm), library);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
