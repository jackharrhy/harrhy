// Assemble an isolated local desktop. Only the stock build has native receipts.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  renameSync,
  readdirSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const files = process.argv.slice(2).map((f) => resolve(f));
if (!files.length) throw Error("Expected one or more local <id>.wasm files");
process.chdir(fileURLToPath(new URL("../..", import.meta.url)));
const stock = resolve("target/desktop");
const read = (name) => JSON.parse(readFileSync(name, "utf8"));
const catalog = read(join(stock, "play/boot.json"));
const names = new Set(catalog.apps.map((a) => a.id));
names.delete("stitch"); // The publisher supplies the compositor itself.
const extras = new Map();
for (const file of files) {
  const id = basename(file, ".wasm");
  if (
    !file.endsWith(".wasm") ||
    !/^[a-z0-9_-]{1,16}$/.test(id) ||
    id === "stitch" ||
    names.has(id)
  )
    throw Error("Invalid or duplicate app " + file);
  names.add(id);
  extras.set(id, file);
}
const out = mkdtempSync(resolve("target/local-desktop-"));
const library = join(out, ".library");
const win = process.platform === "win32";
const player = win ? "player.exe" : "player";
const copy = (name) => copyFileSync(join(stock, name), join(out, name));
try {
  // The normal packager checks all hashes and copies only current libraries.
  const stage = join(out, ".stock");
  execFileSync(process.execPath, ["hosts/native/computer/package.mjs", stage], {
    stdio: "inherit",
  });
  mkdirSync(library);
  for (const { id } of catalog.apps.filter((a) => a.id !== "stitch"))
    copyFileSync(
      join(stage, "programs", id + ".wasm"),
      join(library, id + ".wasm"),
    );
  for (const [id, file] of extras)
    copyFileSync(file, join(library, id + ".wasm"));
  const play = join(out, "play");
  execFileSync(
    resolve(win ? "target/computer.exe" : "target/computer"),
    ["desktop", play, ...names],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        COMPUTER_DESKTOP_APPS: library,
        COMPUTER_WORKSPACE_APPS:
          catalog.apps
            .find((a) => a.id === "world")
            ?.workspace.map((a) => a.id)
            .join(" ") ?? "",
      },
    },
  );
  const published = read(join(play, "boot.json"));
  if (published.cart_sha256 !== catalog.cart_sha256)
    throw Error("Rebuild the desktop first. Stitch changed since publication.");
  rmSync(library, { recursive: true });
  rmSync(join(stage, "play"), { recursive: true });
  for (const item of readdirSync(stage))
    renameSync(join(stage, item), join(out, item));
  rmSync(stage, { recursive: true });
  if (!existsSync(join(out, player))) copy(player);
  console.log(out);
} catch (err) {
  rmSync(out, { recursive: true, force: true });
  throw err;
}
