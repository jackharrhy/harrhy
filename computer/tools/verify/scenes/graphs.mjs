import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { compileField } from "../../../hosts/web/src/fields.ts";
const module = new WebAssembly.Module(readFileSync(process.argv[2]));
const out = "target/graph-tests";
mkdirSync(out, { recursive: true });
const empty = new Uint8Array();
const projects = new Map();
let current;
for (const line of readFileSync("carts/stitch/finishes.kv3", "utf8").split(
  "\n",
)) {
  const m = line.match(/name = "(.+)" nodes = \[/);
  if (m) {
    current = [];
    projects.set(m[1], current);
  }
  if (line.trimStart().startsWith("[")) current.push(JSON.parse(line));
}
assert.equal(projects.size, 4);
for (const [name, rows] of projects) {
  const knob = rows.find((r) => r[6] === "Cloud" && r[0] === 12);
  const original = knob[4];
  const result = [];
  for (const [step, value] of [
    original,
    new Uint32Array(new Float32Array([3.125]).buffer)[0],
    original,
  ].entries()) {
    knob[4] = value;
    const graph = new Uint8Array(
      new Uint32Array([
        0x31474646,
        rows.length + 1,
        1,
        0,
        0,
        ...rows.flatMap((r) => r.slice(0, 5)),
      ]).buffer,
    );
    const before = graph.slice();
    const shaders = [
      compileField(module, 0, [graph, empty, empty]),
      compileField(module, 1, [graph, empty, empty]),
      compileField(module, 1, [empty, empty, graph]),
    ];
    assert.deepEqual(graph, before);
    if (step < 2)
      [graph, ...shaders].forEach((data, i) =>
        writeFileSync(out + "/" + name + step + "." + i, data),
      );
    result.push(shaders);
  }
  assert.deepEqual(result[0], result[2]);
  assert.equal(result[0][0] === result[1][0], true);
  assert.equal(result[0][1] === result[1][1], true);
  assert.equal(result[0][2] !== result[1][2], true);
  console.log(name, rows.length, "nodes, preview, wire, Apply, restore passed");
}
