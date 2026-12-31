// Run from computer/. Stage a self-contained, offline copy of the browser
// scheduler and the two signal paths, with identical scopes, mix and sink.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { compileSignal } from "../../build/native.ts";
const [project, out] = process.argv.slice(2);
if (!out)
  throw Error("usage: node tools/song/furnace/bench.mjs IMPORT_DIR NEW_DIR");
mkdirSync(out);
const put = (name, path) => copyFileSync(path, join(out, name));
put("chip.wasm", "hosts/web/chip.wasm");
put("score.vgm", join(project, "score/dsp.data"));
put("levels.bin", join(project, "score/levels.bin"));
put("score.wasm", join(project, "score/dsp.wasm"));
const names = ["sn76489", "aypsg", "dmgapu"];
for (const { port } of JSON.parse(
  readFileSync(join(project, "arrangement.json")),
).chips) {
  const id = names[port];
  put(id + ".wasm", join(project, id, "dsp.wasm"));
}
for (const id of ["oscilloscope", "sum", "speakers"])
  put(id + ".wasm", "carts/" + id + "/dsp.wasm");
compileSignal("tools/song/furnace", join(out, "reference.wasm"), false);
writeFileSync(
  join(out, "chip.mjs"),
  stripTypeScriptTypes(readFileSync("hosts/web/src/audio-chip.ts", "utf8")),
);
put("run.mjs", "tools/song/furnace/compare.mjs");
