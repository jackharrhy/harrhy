// Compile the Rack 2 starter patch as normal, independently bootable carts.
// Use the archive as data only. No Rack executable, plugins or artwork.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { relative } from "node:path";

const archive =
  process.argv[2] ?? homedir() + "/repos/contrib/Rack/template.vcv";
const input = execFileSync("zstd", ["-cd", archive]);
const patch = JSON.parse(
  execFileSync("tar", ["-xOf", "-", "patch.json"], { input }),
);
// Kind, receive sockets, sends, exposed parameters in dial order.
const types = {
  "Core/MIDIToCVInterface": [
    "MIDI",
    [],
    ["Pitch", "Gate", "Vel", "AT", "Bend", "Mod"],
    {},
  ],
  "Core/AudioInterface2": ["Out", ["in"], [], { Level: 0 }],
  "Fundamental/Octave": ["Octave", ["pitch"], ["out"], { Shift: 0 }],
  "Fundamental/LFO": ["LFO", [], ["Sin", "Tri"], { Rate: 2 }],
  "Fundamental/VCA-1": ["Gain", ["CV", "in"], ["out"], { Gain: 0 }],
  "Fundamental/VCO": [
    "Osc",
    ["pitch", "FM", "Sync", "PWM"],
    ["Sin", "Tri", "Saw", "Pulse"],
    { Pitch: 2, FM: 4, Width: 5 },
  ],
  "Fundamental/VCO2": [
    "Wave",
    ["FM", "Sync", "PWM", "pitch"],
    ["out"],
    { Pitch: 2, Shape: 3, FM: 4 },
  ],
  "Fundamental/ADSR": [
    "ADSR",
    ["A", "D", "S", "R", "Gate"],
    ["out"],
    { Attack: 0, Decay: 1, Release: 3 },
  ],
  "Fundamental/Noise": ["Noise", [], ["out"], {}],
  "Fundamental/VCMixer": [
    "Mix",
    ["CV", "A", "B", "C", "D"],
    ["out"],
    { Level: 0, Wave: 3, Noise: 4 },
  ],
  "Fundamental/VCF": [
    "Filter",
    ["Freq", "Res", "Drive", "in"],
    ["out"],
    { Cutoff: 0, Res: 2, FM: 3 },
  ],
  "Fundamental/Scope": ["Scope", ["in"], [], {}],
};
const modules = patch.modules.filter(
  (m) => m.plugin !== "Core" || m.model !== "Notes",
);
const ids = new Map(modules.map((m, i) => [m.id, i]));
const desc = modules.map((m) => {
  const d = types[m.plugin + "/" + m.model];
  if (!d || m.bypass || !Number.isSafeInteger(m.id))
    throw Error("Unsupported module " + m.model);
  return d;
});
// Starter patch arranged by signal flow, preserving cable indices.
const position = [
  [4, 1],
  [5, 1],
  [0, 0],
  [4, 0],
  [6, 0],
  [3, 0],
  [3, 1],
  [3, 2],
  [1, 3],
  [1, 1],
  [4, 3],
  [0, 2],
  [1, 2],
  [6, 2],
  [3, 3],
];
if (modules.length !== position.length || ids.size !== modules.length)
  throw Error("Expected Rack starter patch");
const nodes = [],
  carts = [],
  list = [];
const template = readFileSync("carts/speakers/main.odin", "utf8");
for (const [i, m] of modules.entries()) {
  const [kind, ins, outs, params] = desc[i];
  const [x, y] = position[i];
  const id = kind === "Scope" ? "oscilloscope" : "rack_" + i;
  nodes.push(
    `{ id = ${nodes.length} app = "${id}" x = ${x * 390} y = ${y * 260} w = 268 h = ${kind === "Scope" ? 340 : 218} }`,
  );
  if (kind === "Scope") continue;
  const dir = "target/rack/generated/" + id;
  mkdirSync(dir + "/dsp", { recursive: true });
  const flags = [
    "movable",
    ...ins.map((inputPin) => "audio:" + inputPin),
    ...outs.map((output) => "send:" + output),
  ];
  if (kind === "Out") flags.push("audio_sink");
  const values = Array(m.params.length).fill(0);
  for (const { id: paramId, value } of m.params) {
    if (
      !Number.isInteger(paramId) ||
      paramId < 0 ||
      paramId >= values.length ||
      !Number.isFinite(value)
    )
      throw Error("Invalid parameter");
    values[paramId] = value;
  }
  const indices = Object.values(params),
    labels = Object.keys(params);
  const defaults = indices.map((j) => {
    let value = values[j];
    if (kind === "Octave") value = (value + 4) / 8;
    if (kind === "LFO") value = (value + 5) / 10;
    if ((kind === "Osc" || kind === "Wave") && j === 2)
      value = (value + 12) / 24;
    return Math.round(value * 100);
  });
  const keyboard = kind === "MIDI";
  if (keyboard) flags.push("midi_in");
  writeFileSync(
    dir + "/cart.kv3",
    `// fbag format:cart version:1
{
    id = "${id}"
    title = "${keyboard ? "MIDI keys" : kind === "Out" ? "Audio out" : m.model}"
    flags = "${flags.join(",")}"
    category = "workbench"
    profile = "vector_small"
    uses = ["guest.cj", "host.input", "host.display", "vector", "host.files"]
    default_w = 260
    default_h = 186
    files = [{ path = "dsp.wasm" }]
    sources = ["main.odin"]
}
`,
  );
  const knobs = [...defaults, 0, 0, 0].slice(0, 3);
  const controls = indices.length
    ? `panel.dials(&p,b,[]string{${labels.map((label) => JSON.stringify(label)).join(",")}},(p.size.y-42)*0.5)`
    : `panel.label(&p,b,{p.size.x/2,(p.size.y-42)/2},"White noise")`;
  const ui = template
    .slice(0, template.indexOf("press ::"))
    .replace("package speakers", "package " + id)
    .replace(
      "enabled=true,knobs={55,0,0}",
      `enabled=true,knobs={${knobs.join(",")}}`,
    );
  const keys = readFileSync("tools/verify/rack/vcv/keys.odin.tmpl", "utf8");
  writeFileSync(
    dir + "/main.odin",
    keyboard
      ? ui.replace("r,press,paint)", "r,press,paint,refresh)") + keys
      : ui +
          `press :: proc(at:panel.Point) {panel.select(&p,at,${indices.length},(p.size.y-42)*0.5)}
paint :: proc(b:v.Canvas) {
    ${controls}
    panel.button(&p,b,"Mute","Enable")
}
`,
  );
  const path = (p) => relative(dir + "/dsp", p);
  writeFileSync(
    dir + "/dsp/kernel.odin",
    `package ${id}_dsp
import s "${path("sdk/odin/signal")}"
import v "${path("tools/verify/rack/vcv/voices")}"

initial:=[${values.length}]f32{${values.join(",")}}
Voice :: struct { state:v.State, params:[${values.length}]f32 }
indices:=[${indices.length}]int{${indices.join(",")}}
defaults:=[${defaults.length}]int{${defaults.join(",")}}
kind :: v.Kind.${kind}
kernel :: proc() -> s.Kernel {
    k,_:=v.bind(u32(kind))
    k.state_bytes=size_of(Voice)
    k.configure=configure
    k.rack_poly=true
    k.batchable=true
    k.standby=true
    k.block=block
    return k
}
block :: proc(f:^s.Frame,planes:[^]s.Stereo,n:int) {
    v.block(f,planes,n,kind)
}
configure :: proc(f:^s.Frame,words:s.Words) -> bool {
    voice:=cast(^Voice)f.state
    return v.control(f,words,kind,${i + 1},voice.params[:],initial[:],indices[:],defaults[:])
}
`,
  );
  carts.push(dir);
  list.push(id);
}
const occupied = new Set();
const links = patch.cables.map((w) => {
  const from = ids.get(w.outputModuleId),
    to = ids.get(w.inputModuleId);
  const label = desc[to]?.[1][w.inputId],
    key = to + "/" + w.inputId;
  if (!label || !desc[from]?.[2][w.outputId] || occupied.has(key))
    throw Error("Unsupported or duplicate cable " + key);
  occupied.add(key);
  return `{ from = ${from} output = ${w.outputId} to = ${to} input = "${label}" }`;
});
console.log(patch.version, nodes.length, "panes", links.length, "cables");
execFileSync(
  process.execPath,
  ["tools/build/dsp.mjs", "--instance-safe", ...carts],
  { stdio: "inherit" },
);
const layout = `// fbag format:canvas version:1
{
    title = "Rack starter"
    nodes = [
        ${nodes.join("\n        ")}
    ]
    links = [
        ${links.join("\n        ")}
    ]
}
`;
if (
  layout !==
  readFileSync("carts/stitch/vcv.kv3", "utf8").replaceAll("\r\n", "\n")
)
  throw Error("Only the Rack starter topology is supported");
writeFileSync("target/rack/apps.json", JSON.stringify(list));
