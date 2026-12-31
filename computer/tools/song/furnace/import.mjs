// Bake a local performance with stock Stitch, slate the score and wire each
// chip's stereo output through its own scope. Nothing is added to World.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { compileSignal } from "../../build/native.ts";

const [song, destination] = process.argv.slice(2);
if (!song?.endsWith(".fur") || !destination)
  throw Error(
    "Usage: FURNACE=/path/to/furnace node tools/song/furnace/import.mjs file.fur NEW_DIR",
  );
const dir = resolve(destination),
  cart = join(dir, "score"),
  shell = join(dir, "stitch");
const exe = process.platform === "win32" ? ".exe" : "";
const read = (path) => readFileSync(path, "utf8");
mkdirSync(dir);
mkdirSync(cart);
const home = mkdtempSync(join(dir, "settings-"));
const data = join(cart, "dsp.data"),
  report = join(dir, "export.txt");
execFileSync(
  process.env.FURNACE || "furnace",
  ["-loglevel", "error", "-txtout", report, "-vgmout", data, resolve(song)],
  {
    cwd: dir,
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, APPDATA: home },
    timeout: 120000,
    stdio: ["ignore", "ignore", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  },
);
const text = read(report).replaceAll("\r", "");
const meta = (key) =>
  text
    .split("- " + key + ": ")[1]
    ?.split("\n")[0]
    ?.trim() || "";
const systems =
  text.split("# Sound Chips\n")[1]?.split("\n# Instruments")[0] || "";
const chips = [
  ...systems.matchAll(
    /^- (.+)\n  - id: ([\dA-Fa-f]+)\n  - volume: ([.\d-]+)\n  - panning: ([.\d-]+)\n  - front\/rear: ([.\d-]+)/gm,
  ),
].map(([, name, id, gain, pan, depth]) => {
  const port = { "04": 0, 11: 1, "06": 2 }[id];
  if (port == null || !Number.isFinite(+gain) || !Number.isFinite(+pan))
    throw Error("Unsupported chip " + name);
  const pair = [-1, 1].map((side) =>
    Math.round(
      2048 *
        gain *
        Math.min(1, 1 + side * pan) *
        Math.min(1, 1 + Number(depth)),
    ),
  );
  if (pair.some((x) => !Number.isInteger(x) || x < -32768 || x > 32767))
    throw Error("Unsupported mix settings on " + name);
  return { name, port, gain: +gain, pan: +pan, depth: +depth, pair };
});
if (
  !chips.length ||
  chips.length !== systems.match(/^  - id:/gm)?.length ||
  new Set(chips.map((c) => c.port)).size !== chips.length
)
  throw Error("Expected one instance per supported chip");
const subsongs = text.split("# Subsongs\n")[1] || "";
if ((subsongs.match(/^## \d+:/gm) || []).length !== 1)
  throw Error("Select a single subsong before exporting");
const orders = (subsongs.split("orders:\n```\n")[1]?.split("```")[0] || "")
  .trim()
  .split("\n")
  .map((line) =>
    line
      .split("|")[1]
      ?.trim()
      .split(/\s+/)
      .map((x) => parseInt(x, 16)),
  );
if (
  !orders[0]?.length ||
  orders.some(
    (row) => row?.length !== orders[0].length || !row.every(Number.isInteger),
  )
)
  throw Error("Cannot read order matrix");
const title = meta("name") || "Untitled";
const bin = readFileSync(data);
const wasm = compileSignal(
  "tools/song/furnace/conductor",
  join(cart, "dsp.wasm"),
  false,
  chips.length,
);
const e = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
e.setup();
const ptr = e.reserve_asset(bin.length);
if (!ptr) throw Error("No register data");
new Uint8Array(e.memory.buffer, ptr, bin.length).set(bin);
if (!e.bind_asset())
  throw Error(
    "Unsupported VGM commands, invalid timing or too many writes in a 128-frame register block",
  );
const clocks = [12, 0x74, 0x80].map((at) => bin.readUInt32LE(at));
if (
  clocks.some(
    (clock, port) => Boolean(clock) !== chips.some((c) => c.port === port),
  )
)
  throw Error("Furnace did not export all systems");
const summary = {
  title,
  author: meta("author"),
  chips,
  orders,
  rows: +meta("pattern length"),
  ticks: bin.readUInt32LE(24),
};
writeFileSync(join(dir, "arrangement.json"), JSON.stringify(summary, null, 2));
const levels = Buffer.alloc(12);
for (const chip of chips)
  chip.pair.forEach((gain, i) =>
    levels.writeInt16LE(gain, 4 * chip.port + 2 * i),
  );
writeFileSync(join(cart, "levels.bin"), levels);
const labels = clocks.map((clock, i) =>
  !clock
    ? ""
    : [
        ["SN76489", bin[0x78] === 16 ? "YM2149" : "AY-3-8910", "Game Boy"][i],
        (clock / 1e6).toFixed(3) + " MHz",
      ].join("  "),
);
writeFileSync(
  join(cart, "title.txt"),
  [
    title.replace(/[^ -~]/g, "?").slice(0, 29),
    orders.length + " orders / " + orders[0].length + " lanes",
    ...labels,
  ].join("\n"),
);
copyFileSync("tools/song/furnace/main.odin", join(cart, "main.odin"));
const declared = clocks.flatMap((clock, i) =>
  clock ? ["registers_out:" + ["SN76489", "AY", "DMG"][i]] : [],
);
writeFileSync(
  join(cart, "cart.kv3"),
  read("tools/song/furnace/cart.kv3").replace(
    "REGISTER_OUTPUTS",
    declared.join(","),
  ),
);
const nodes = [],
  links = [];
function pane(app, x, y, w, h) {
  const id = nodes.length;
  nodes.push(
    `{ id = ${id} app = "${app}"${id === 0 ? " exposed = true" : ""} x = ${x} y = ${y} w = ${w} h = ${h} }`,
  );
  return id;
}
function wire(from, output, to, input) {
  links.push(
    `{ from = ${from} output = ${output} to = ${to} input = "${input}" }`,
  );
}
const receivers = [
  ["sn76489", "SN76489"],
  ["aypsg", bin[0x78] === 16 ? "YM2149" : "AY-3-8910"],
  ["dmgapu", "Game Boy APU"],
];
const folders = [cart];
const ids = ["chipscore", "oscilloscope", "sum", "speakers"];
const center = 142 * (chips.length - 1);
pane("chipscore", 0, center - 30, 360, 314);
let bus;
for (const [i, chip] of chips.toSorted((a, b) => a.port - b.port).entries()) {
  const [id, label] = receivers[chip.port];
  const folder = join(dir, id);
  mkdirSync(folder);
  folders.push(folder);
  ids.push(id);
  copyFileSync("tools/song/furnace/panel/main.odin", join(folder, "main.odin"));
  compileSignal("tools/song/furnace/" + id, join(folder, "dsp.wasm"), false);
  writeFileSync(
    join(folder, "cart.kv3"),
    `// fbag format:cart version:1
{
 id = "${id}"
 title = "${label}"
 category = "workbench"
 flags = "controls,movable,audio_out,registers:reg"
 default_w = 242
 default_h = 200
 summary = "Drive a ${label} with a timed register bus."
 profile = "vector_small"
 uses = ["host.input", "host.display", "vector", "host.files"]
 files = [{ path = "dsp.wasm" }]
 sources = ["main.odin"]
}
`,
  );
  const instrument = pane(id, 478, i * 284 + 22, 242, 200);
  const scope = pane("oscilloscope", 810, i * 284, 308, 244);
  wire(0, i, instrument, "reg");
  wire(instrument, 0, scope, "in");
  if (bus === undefined) {
    bus = scope;
    continue;
  }
  const mix = pane("sum", 1210 + 318 * (i - 1), 142 * i + 18, 222, 204);
  wire(bus, 0, mix, "a");
  wire(scope, 0, mix, "b");
  bus = mix;
}
const end = chips.length === 1 ? 1220 : 1210 + 318 * (chips.length - 1);
const graph = `// fbag format:canvas version:1
{
 title = "Chip score"
 projects = {
   Ensemble = {
     nodes = [
       ${nodes.join("\n       ")}
     ]
     links = [
       ${links.join("\n       ")}
     ]
     output = ${bus}
   }
 }
 nodes = [
   { id = 1 project = "Ensemble" x = 0 y = 32 }
   { id = 2 app = "speakers" x = ${end} y = ${center + 42} w = 212 h = 216 }
 ]
 links = [{ from = 0 to = 1 input = "in" }]
}
`;
cpSync("carts/stitch", shell, { recursive: true });
writeFileSync(join(shell, "song.kv3"), graph);
const apps = join(dir, "target");
for (const folder of [...folders, shell])
  execFileSync("target/tools/bake" + exe, ["--program", folder, dir], {
    stdio: "inherit",
  });
for (const id of ["oscilloscope", "sum", "speakers"])
  copyFileSync("hosts/web/apps/" + id + ".wasm", join(apps, id + ".wasm"));
execFileSync("target/computer" + exe, ["desktop", join(dir, "play"), ...ids], {
  stdio: "inherit",
  env: {
    ...process.env,
    COMPUTER_DESKTOP_APPS: apps,
    COMPUTER_DESKTOP_STITCH: join(apps, "stitch.wasm"),
  },
});
console.log(
  title,
  chips.map((c) => c.name),
  orders.length,
  "orders",
  summary.ticks / 44100,
  "seconds. Open /#canvas=song",
);
