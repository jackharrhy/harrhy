import { spleen } from "../../sdk/board/font.ts";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  existsSync,
  writeFileSync,
  cpSync,
  mkdtempSync,
  copyFileSync,
  renameSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";

const run = (exe, args) => execFileSync(exe, args, { stdio: "inherit" });
const sources = "../packages/ui/src/fonts/";
const mono = "ibm-plex-mono-latin";
const ui = "InterVariable";
const italic = "InterVariable-Italic";
const instances = new Map([
  ["ui", ui + "/400/14"],
  ["bold", ui + "/600/14"],
  ["mono", mono + "/400/"],
  ["mono-bold", mono + "/600/"],
  ["italic", italic + "/400/14"],
]);
for (const spec of (process.env.COMPUTER_FONT_INSTANCES || "")
  .split(",")
  .filter(Boolean)) {
  const match = /^(inter|italic|mono)-(\d{3})(?:-(\d{2}))?$/.exec(spec);
  if (!match || (match[1] === "mono" && match[3]))
    throw Error("Invalid font instance " + spec);
  const family =
    match[1] === "mono" ? mono : match[1] === "italic" ? italic : ui;
  instances.set(
    spec,
    family + "/" + match[2] + "/" + (family === mono ? "" : (match[3] ?? 14)),
  );
}
const pages = "hosts/web/system.pack";
const output = "hosts/web/system.fgs1";
// Deliberately opt in individual build inputs, never a cart-selected host directory.
const extra = Object.entries(
  JSON.parse(process.env.COMPUTER_LIBRARY_FILES || "{}"),
).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
for (const [name, path] of extra) {
  if (
    !/^lib\/(?:[\w-]+\/)*[\w.-]+$/.test(name) ||
    name.endsWith(".fvec") ||
    typeof path !== "string"
  )
    throw Error("Invalid library file " + name);
}
const stamp = "target/tools/system.sha256";
const library =
  process.platform === "win32"
    ? "target/tools/computer_core_c89.lib"
    : "target/tools/libcomputer_core_c89.a";
const hash = createHash("sha256").update(JSON.stringify([...instances]));
for (const [name, path] of extra)
  hash
    .update(JSON.stringify(name))
    .update(createHash("sha256").update(readFileSync(path)).digest());
for (const file of [
  library,
  "sdk/odin/vector/unicode/glyphs.bin",
  "sdk/board/font.ts",
  "sdk/board/fb_bios_font.h",
  "sdk/board/Spleen-LICENSE.txt",
  "tools/resources/fonts.py",
  "tools/resources/build.mjs",
  ...Array.from([mono, ui, italic], (name) => sources + name + ".woff2"),
  ...["Inter", "IBM-Plex-Mono"].map((name) => sources + name + "-OFL.txt"),
])
  hash.update(readFileSync(file));
for (const folder of [
  "core/media/font",
  "core/media/outline",
  "sdk/odin/theme",
  "sdk/odin/vector",
  "tools/resources",
  "core/assets",
]) {
  for (const file of readdirSync(folder)
    .filter((n) => n.endsWith(".odin"))
    .toSorted())
    hash.update(readFileSync(join(folder, file)));
}
const key = hash.digest("hex");
const sha = () =>
  createHash("sha256")
    .update(readFileSync(output))
    .update(readFileSync(pages))
    .digest("hex");
if (
  !existsSync(stamp) ||
  !existsSync(output) ||
  !existsSync(pages) ||
  readFileSync(stamp, "utf8") !== key + sha()
) {
  const dir = mkdtempSync("target/resources-");
  try {
    const sdk = join(dir, "sdk");
    cpSync("sdk/odin", sdk, {
      recursive: true,
      filter: (p) => !p.includes(".") || p.endsWith(".odin"),
    });
    copyFileSync(library, join(sdk, "vector", "footbag.o"));
    const exe = resolve(
      dir,
      process.platform === "win32" ? "bake.exe" : "bake",
    );
    run(process.env.COMPUTER_ODIN || "odin", [
      "build",
      "tools/resources",
      "-collection:computer=" + sdk,
      "-out:" + exe,
      process.platform === "win32"
        ? "-extra-linker-flags:/LIBPATH:target/tools"
        : "-extra-linker-flags:-Ltarget/tools" +
          (process.platform === "darwin" ? " -fuse-ld=/usr/bin/ld" : ""),
    ]);
    run("uv", [
      "run",
      "--no-project",
      "--with",
      "fonttools==4.69.1",
      "--with",
      "brotli==1.2.1",
      "python",
      "tools/resources/fonts.py",
      dir,
      ...new Set(instances.values()),
    ]);
    writeFileSync(
      join(dir, "spleen"),
      Buffer.concat([spleen("8x16"), spleen("5x8")]),
    );
    run(exe, [
      dir + "/system.fgs1",
      ...["inter", "italic", "mono"].map(
        (name) => "lib/axis/" + name + "=" + join(dir, name),
      ),
      "lib/bitmap/spleen=" + join(dir, "spleen"),
      "lib/license/Spleen.txt=sdk/board/Spleen-LICENSE.txt",
      ...Array.from(
        instances,
        ([role, spec]) =>
          "lib/font/" +
          role +
          ".fvec=" +
          join(dir, spec.replaceAll("/", "-") + ".ttf"),
      ),
      ...extra.map(([name, path]) => name + "=" + path),
      ...["Inter", "IBM-Plex-Mono"].map(
        (name) => "lib/license/" + name + ".txt=" + sources + name + "-OFL.txt",
      ),
    ]);
    renameSync(dir + "/system.fgs1.pack", pages);
    renameSync(dir + "/system.fgs1", output);
    writeFileSync(stamp, key + sha());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
