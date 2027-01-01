// Export only the current catalog and matching native binaries. A developer's
// desktop may also contain private carts, old receipts and saved profiles.
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  mkdtempSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openSSLDlls } from "./windows.mjs";

const platform = {
  darwin: ["dylib"],
  linux: ["so", "player", "libSDL3.so.0", "libwasmedge.so.0"],
  win32: [
    "dll",
    "player.exe",
    "SDL3.dll",
    "wasmedge.dll",
    "dxcompiler.dll",
    "dxil.dll",
  ],
}[process.platform];
if (!platform || !process.argv[2])
  throw Error("Run node hosts/native/computer/package.mjs OUTPUT");
const [ext, ...runtime] = platform;
const dest = resolve(process.argv[2]);
if (existsSync(dest)) throw Error("Choose an empty destination path");
const src = "target/desktop";
const sha = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const out = mkdtempSync(join(dirname(dest), ".package-"));
const copy = (path, from = join(src, path)) =>
  copyFileSync(from, join(out, path));
try {
  for (const dir of ["programs", "native", "play/apps"])
    mkdirSync(join(out, dir), { recursive: true });
  for (const path of [...runtime, ...openSSLDlls(src)]) copy(path);
  copy("boot.kv3", "hosts/native/boot.kv3");
  copy("Inter-OFL.txt", "../packages/ui/src/fonts/Inter-OFL.txt");
  copy(
    "IBM-Plex-Mono-OFL.txt",
    "../packages/ui/src/fonts/IBM-Plex-Mono-OFL.txt",
  );
  copy("Atlas-NOTICES.txt", "carts/atlas/NOTICES.txt");
  copy("play/boot.json");
  copy("play/system.fgs1");
  copy("play/system.pack");
  const catalog = JSON.parse(readFileSync(join(out, "play/boot.json"), "utf8"));
  if (
    !catalog.apps.some(
      (a) => a.id === "stitch" && a.cart_sha256 === catalog.cart_sha256,
    )
  )
    throw Error("Rebuild the recursive desktop catalog");
  for (const { id, cart_sha256: digest } of catalog.apps) {
    if (!/^[a-z0-9_-]+$/.test(id)) throw Error("Invalid desktop program");
    const file = "programs/" + id + ".wasm";
    if (id === "atlas")
      copy(process.platform === "win32" ? "atlas-import.exe" : "atlas-import");
    copy(file);
    if (sha(join(out, file)) !== digest) throw Error("Stale program " + id);
    if (id !== "stitch") copy("play/apps/" + id + ".wasm", join(out, file));
    const receipt = "native/" + digest + ".kv3";
    copy(receipt);
    const hash = readFileSync(join(out, receipt), "utf8").match(
      /library="([0-9a-f]{64})"/,
    )?.[1];
    if (!hash) throw Error("Invalid receipt for " + id);
    const lib = "native/" + hash + "." + ext;
    copy(lib);
    if (sha(join(out, lib)) !== hash) throw Error("Stale library " + id);
  }
  copy("sweep.kv3", "tools/verify/rack/sweep.kv3");
  if (catalog.apps.some((app) => app.id === "rack_0"))
    copy("starter.kv3", "tools/verify/rack/starter.kv3");
  renameSync(out, dest);
} finally {
  rmSync(out, { recursive: true, force: true });
}
