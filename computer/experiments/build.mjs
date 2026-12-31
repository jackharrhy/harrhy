// Offline, opt-in compatibility builds. Never search for games on a user's disk.
import { execFileSync as run } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  copyFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { probe } from "./blendo/verify.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const mode = process.argv[2];
if (!["examples", "raylib", "sfml", "blendo", "all"].includes(mode))
  throw Error(
    "Usage: node experiments/build.mjs examples|raylib|sfml|blendo|all",
  );
const wants = (id) => mode === "all" || mode === id;
const archive = "19a3d11343c5d151c21434449185c2951c0bb347";
const exe = process.platform === "win32" ? ".exe" : "";
const dest = resolve("target/experiments");
mkdirSync(dest, { recursive: true });
const temp = mkdtempSync(join(dest, ".build-"));
const apps = join(temp, "apps");
mkdirSync(apps);
try {
  if (wants("examples")) {
    for (const id of readdirSync("experiments/examples").toSorted()) {
      run(
        "target/tools/bake" + exe,
        ["--program", "experiments/examples/" + id, temp],
        { stdio: "inherit" },
      );
      copyFileSync(
        join(temp, "target", id + ".wasm"),
        join(apps, id + ".wasm"),
      );
    }
  }
  if (mode !== "examples") {
    const old = process.env.COMPUTER_ARCHIVE;
    if (!old)
      throw Error("Set COMPUTER_ARCHIVE to the local historical JJ checkout");
    const repo = run("jj", ["--ignore-working-copy", "git", "root"], {
      cwd: old,
      encoding: "utf8",
    }).trim();
    const engine = join(temp, "engine");
    mkdirSync(engine);
    const extract = (...paths) => {
      const bytes = run(
        "git",
        ["--git-dir=" + repo, "archive", archive, "--", ...paths],
        { maxBuffer: 64 * 1024 * 1024 },
      );
      run("tar", ["-x", "-C", engine], { input: bytes });
    };
    const ids = readdirSync("experiments/ports/carts")
      .filter(
        (id) =>
          (wants("raylib") && id.startsWith("rl_")) ||
          (wants("sfml") && id.startsWith("sf_")),
      )
      .toSorted();
    if (ids.length) {
      // The historical compiler provides the legacy C/C++ profiles. The
      // current SDK and production build do not need those dependencies.
      extract("sdk", ...ids.map((id) => "carts/" + id));
      cpSync("experiments/ports/sdk", join(engine, "sdk"), { recursive: true });
      const cc =
        process.env.COMPUTER_ARCHIVE_CC ||
        resolve(old, "target/release/footbag" + exe);
      const env = {
        ...process.env,
        WASI_SDK_PATH: process.env.WASI_SDK_PATH || resolve("target/wasi-sdk"),
      };
      for (const id of ids) {
        const cart = join(engine, "carts", id);
        cpSync("experiments/ports/carts/" + id, cart, { recursive: true });
        run(cc, ["cc", "--engine", engine, "--out", apps, cart], {
          cwd: engine,
          stdio: "inherit",
          env,
        });
      }
    }
    if (wants("blendo")) {
      const base = "computer/crates/footbag-board/";
      extract(base + "assets/blendo_core.wasm", base + "roms/blendo_test.fb2");
      probe(join(engine, base));
    }
  }
  const files = readdirSync(apps)
    .filter((name) => name.endsWith(".wasm"))
    .toSorted();
  if (files.length) {
    if (!existsSync("target/desktop/play/boot.json"))
      throw Error("Build the stock desktop first");
    run(
      process.execPath,
      ["tools/build/library.mjs", ...files.map((file) => join(apps, file))],
      { stdio: "inherit" },
    );
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
