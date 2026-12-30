import { execFileSync } from "node:child_process";
import { build } from "vite";
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// One ESM bundle for the server side of Remix. Do not include the TS loader,
// package manager, board renderer or browser host in the server dependency set.
const root = resolve(import.meta.dirname, "../..");
const outDir = process.argv[2];
if (!outDir) throw Error("Expected a private runtime directory");
const pinned = readFileSync(join(root, ".node-version"), "utf8").trim();
if (process.versions.node !== pinned)
  throw Error("Release packaging requires Node " + pinned);
mkdirSync(outDir, { recursive: true });
const player = join(outDir, "player");
if (process.platform === "darwin") {
  const links = execFileSync("otool", ["-L", player], { encoding: "utf8" });
  const sdl = links.match(/\s(\/[^\n]+\/libSDL3[^/\s]*\.dylib)\s/)?.[1];
  if (!sdl) throw Error("Missing player SDL dependency");
  const edge = resolve(root, "../target/migration/wasm/lib");
  for (const [src, name] of [
    [sdl, "libSDL3.dylib"],
    [join(edge, "libwasmedge.0.dylib"), "libwasmedge.0.dylib"],
  ]) {
    copyFileSync(src, join(outDir, name));
    chmodSync(join(outDir, name), 0o755);
  }
  execFileSync("install_name_tool", [
    "-change",
    sdl,
    "@rpath/libSDL3.dylib",
    "-rpath",
    edge,
    "@executable_path",
    player,
  ]);
  for (const file of ["libSDL3.dylib", "libwasmedge.0.dylib", "player"])
    execFileSync("codesign", [
      "--force",
      "--sign",
      "-",
      "--timestamp=none",
      join(outDir, file),
    ]);
} else if (process.platform === "linux") {
  const links = execFileSync("ldd", [player], { encoding: "utf8" });
  const sdl = links.match(/libSDL3\.so\.0 => (\/\S+)/)?.[1];
  if (!sdl) throw Error("Missing player SDL dependency");
  copyFileSync(sdl, join(outDir, "libSDL3.so.0"));
}
const node = process.execPath;
copyFileSync(
  node,
  join(outDir, process.platform === "win32" ? "node.exe" : "node"),
);
copyFileSync(
  process.env.COMPUTER_NODE_LICENSE || resolve(dirname(node), "../LICENSE"),
  join(outDir, "NODE-LICENSE"),
);
await build({
  root,
  configFile: false,
  publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: {
    target: "esnext",
    ssr: join(root, "server.ts"),
    outDir,
    emptyOutDir: false,
    license: { fileName: "DEPENDENCIES.md" },
    rolldownOptions: {
      output: { entryFileNames: "server.mjs", codeSplitting: false },
    },
  },
});
