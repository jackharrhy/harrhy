import { existsSync, readFileSync, writeFileSync } from "node:fs";
const file = (name) => new URL(name, import.meta.url);
const rows = readFileSync(file("actions.kv3"), "utf8")
  .split("\n")
  .filter((l) => l.includes("{ name"))
  .map((l) => {
    const [, name, id, key, slot] = l.match(
      /name = "(\w+)" id = (\d+) key = (\d+) slot = (\d+)/,
    );
    return { name, id: +id, key: +key, slot: +slot };
  });
const play = rows.filter((r) => r.id > 255),
  edit = rows.filter((r) => r.id && r.id < 256);
function lookup(name, list, from, to) {
  const keys = list.map((r) => r[from]);
  if (new Set(keys).size !== keys.length) throw Error("duplicate " + name);
  return `\n${name} :: proc(k:u32) -> u32 {
    switch k {
${list.map((r) => "    case " + r[from] + ": return " + r[to]).join("\n")}
    }
    return 0
}
`;
}
const path = file("actions.odin");
const output =
  "// Generated from actions.kv3 by generate.mjs\npackage actions\n" +
  rows
    .map(
      (r) => r.name + " :: " + r.id + "\n" + r.name + "_Key :: " + r.key + "\n",
    )
    .join("") +
  lookup("bind", play, "key", "id") +
  lookup("slot", play, "id", "slot") +
  lookup("document", edit, "key", "id") +
  lookup("edit_slot", edit, "id", "slot");
if (!existsSync(path) || readFileSync(path, "utf8") !== output) {
  if (process.argv.includes("--check"))
    throw Error("Run node sdk/odin/actions/generate.mjs to refresh controls");
  writeFileSync(path, output);
}
