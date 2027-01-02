// Produce the SDK declarations and the review page from one specification.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { checks, needsPlayer } from "./verify/spec/checks.ts";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const out = "target/spec";
const hub = "../apps/hub/src/views/computer";
const check = process.argv.includes("--check");
const windows = process.platform === "win32";
const odin = process.env.COMPUTER_ODIN || "odin";
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { stdio: "inherit" });
const linker =
  process.platform === "darwin"
    ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
    : [];
const strict = ["-vet", "-strict-style"];
const generate = (tool: string, ...args: string[]) =>
  run(
    odin,
    "run",
    "tools/" + tool,
    ...strict,
    ...linker,
    "-out:" + out + "/" + tool + (windows ? ".exe" : ""),
    "--",
    ...args,
  );

mkdirSync(out, { recursive: true });
generate(
  "fdoc",
  "spec/spec.fdoc",
  "--json",
  out + "/spec.ir.gen.json",
  "--c-header",
  out + "/computer.h",
  "--odin",
  out + "/control.odin",
  "--pdf",
  out + "/spec.pdf",
  "--md",
  out + "/spec.md",
  "--typst",
  out + "/spec.typ",
);

const objects = [
  "sdk/fb_color.c",
  "sdk/fb_theme.c",
  "tools/theme/emit_fbt1.c",
].map((source) => {
  const obj = out + "/" + basename(source) + (windows ? ".obj" : ".o");
  run(
    "clang",
    "-std=c89",
    "-ffp-contract=off",
    "-Isdk",
    "-c",
    source,
    "-o",
    obj,
  );
  return obj;
});
const archive = out + (windows ? "/theme.lib" : "/libtheme.a");
rmSync(archive, { force: true });
run(windows ? "llvm-ar" : "ar", "rcs", archive, ...objects);
generate("theme", out + "/fbt1-tokens.gen.ts");

for (const target of [
  [],
  ["--target=wasm32-unknown-unknown", "-ffreestanding"],
]) {
  run(
    "clang",
    ...target,
    "-std=c11",
    "-x",
    "c",
    "-fsyntax-only",
    out + "/computer.h",
  );
}
const read = (file: string) =>
  readFileSync(file, "utf8").replaceAll("\r\n", "\n").trimEnd();
const doc = JSON.parse(read(out + "/spec.ir.gen.json"));
const { abi, nodes } = doc;
interface Node {
  file?: string;
  line?: number;
  name?: string;
  args?: string;
  text?: string;
  children?: Node[];
}
const header = readFileSync(out + "/computer.h", "utf8");
if (!check) writeFileSync("sdk/cj.gen.h", header);
else if (readFileSync("sdk/cj.gen.h", "utf8") !== header)
  throw new Error("Regenerate sdk/cj.gen.h with node tools/spec.ts");
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const specDigest = hash(
  readdirSync("spec")
    .filter((f) => f.endsWith(".fdoc"))
    .toSorted()
    .map((f) => hash(readFileSync("spec/" + f)) + "  spec/" + f + "\n")
    .join(""),
);
const profiles = new Map<string, string[]>();
const directory = "tools/verify/spec/carts";
const files = new Set(readdirSync(directory).filter((f) => f.endsWith(".h")));
const carts: { id: string; source: string }[] = [];
const other = new Map(checks);
const cases: { id: string; file: string; command: string }[] = [];
const examples: string[] = [];
const requirements: {
  id: string;
  section: string;
  file?: string;
  line?: number;
  contract: string;
  decisions: string[];
  check: string;
  command: string;
  kind: string;
}[] = [];
function plain(node: Node): string {
  return (
    node.text ??
    (node.children?.map(plain).join("") ||
      (node.name === "ref" ? (node.args ?? "") : ""))
  );
}
function collect(children: Node[], section = "") {
  for (const n of children) {
    if (n.name === "transcluded") continue;
    if (n.name === "profile") {
      const key = n.args ?? "";
      const ids = n.children
        ?.filter((child) => child.name === "ref")
        .map((child) => child.args ?? "");
      if (!/^[A-Z][a-z]*$/.test(key) || profiles.has(key) || !ids?.length)
        throw Error("Invalid or repeated profile " + key);
      profiles.set(key, ids);
    }
    if (n.name === "require") {
      const id = n.args ?? "";
      const external = other.get(id);
      const contract = n.children?.map(plain).join("").trim();
      if (!section || !contract) throw Error("Missing requirement text " + id);
      const command = external
        ? "node tools/verify/spec/checks.ts " +
          id +
          (needsPlayer(id) ? " PATH_TO_PLAYER" : "")
        : "node tools/verify/spec/run.ts";
      requirements.push({
        command,
        id,
        section,
        file: n.file,
        line: n.line,
        contract,
        decisions: decisions.get(id) ?? [],
        check: external?.source ?? directory + "/" + id + ".h",
        kind: external ? "external" : "guest",
      });
      if (external) {
        if (!statSync(external.source, { throwIfNoEntry: false })?.isFile())
          throw Error("Missing conformance source " + external.source);
        other.delete(id);
        cases.push({
          id,
          file: external.source,
          command,
        });
      } else {
        if (!/^[a-z][a-z0-9-]*$/.test(id) || !files.delete(id + ".h"))
          throw new Error("Missing or duplicate conformance check " + id);
        carts.push({ id, source: read(directory + "/" + id + ".h") });
      }
    }
    if (n.name === "code") {
      const body = n.children?.map((c) => c.text).join("") ?? "";
      if (n.args === "odin") examples.push(body);
      if (n.args === "files") {
        for (const file of body.trim().split(/\r?\n/))
          if (!statSync(file.trim(), { throwIfNoEntry: false })?.isFile())
            throw Error("Missing manual source " + file);
      }
      if (n.args === "c") {
        for (const target of [[], ["--target=wasm32-unknown-unknown"]])
          execFileSync(
            "clang",
            [
              ...target,
              "-Isdk",
              "-ffreestanding",
              "-std=c11",
              "-fsyntax-only",
              "-x",
              "c",
              "-",
            ],
            { input: body, stdio: ["pipe", "inherit", "inherit"] },
          );
      }
    }
    if (n.children)
      collect(n.children, n.name === "section" ? n.args : section);
  }
}
const decisions = new Map<string, string[]>();
const reasons = new Set<string>();
for (const anchor of doc.anchors)
  if (anchor.kind === "decision") reasons.add(anchor.id);
for (const anchor of doc.anchors) {
  const ids = new Set<string>();
  for (const link of anchor.backlinks) {
    if (reasons.has(link.from)) ids.add(link.from);
  }
  if (ids.size) decisions.set(anchor.id, [...ids]);
}
collect(nodes);
const remaining = new Set(requirements.map((r) => r.id));
for (const [name, ids] of profiles) {
  for (const id of ids)
    if (!remaining.delete(id))
      throw Error("Unknown or repeated requirement " + id + " in " + name);
}
if (remaining.size)
  throw Error("Unassigned requirements " + [...remaining].join(", "));
writeFileSync(
  out + "/profiles.json",
  JSON.stringify(
    { specDigest, profiles: Object.fromEntries(profiles) },
    null,
    2,
  ) + "\n",
);
writeFileSync(
  out + "/requirements.json",
  JSON.stringify(requirements, null, 2) + "\n",
);
if (other.size) throw Error("Unlinked checks " + [...other.keys()].join(", "));
if (files.size)
  throw new Error("Unlinked conformance carts " + [...files].join(", "));
writeFileSync(out + "/examples.odin", "package spec\n" + examples.join("\n"));
run(odin, "check", "tools/verify/spec", "-no-entry-point", ...strict);
run(odin, "check", out, "-no-entry-point", "-target:freestanding_wasm32");
for (const item of abi.enums) {
  if (!abi.odin.includes(item.odin) || !abi.cHeader.includes(item.c))
    throw new Error("Unchecked declaration for " + item.name);
}
if (
  abi.cHeader !== readFileSync(out + "/computer.h", "utf8") ||
  abi.odin !== readFileSync(out + "/control.odin", "utf8")
)
  throw new Error("Hub declarations differ from the checked bindings");
function renderDiagrams() {
  // The expanded conformance sources can stall a synchronous stdin pipe on macOS.
  const path = out + "/diagram-input.json";
  writeFileSync(
    path,
    JSON.stringify({
      ...doc,
      specDigest,
      profiles: Object.fromEntries(profiles),
      carts,
      cases,
      decisions: Object.fromEntries(decisions),
    }),
  );
  const fd = openSync(path, "r");
  try {
    return execFileSync(
      process.execPath,
      ["../apps/hub/scripts/render-computer-diagrams.ts"],
      { stdio: [fd, "pipe", "inherit"], encoding: "utf8" },
    );
  } finally {
    closeSync(fd);
    rmSync(path);
  }
}
for (const file of ["spec.ir.gen.json", "fbt1-tokens.gen.ts"]) {
  const source = out + "/" + file;
  const dest = hub + "/" + file;
  const input = file === "spec.ir.gen.json" ? renderDiagrams() : read(source);
  const formatted = execFileSync(
    process.execPath,
    ["node_modules/vite-plus/bin/vp", "fmt", "--stdin-filepath", dest.slice(3)],
    {
      cwd: "..",
      input,
      encoding: "utf8",
    },
  );
  if (!check) writeFileSync(dest, formatted);
  else if (formatted.replaceAll("\r\n", "\n").trimEnd() !== read(dest))
    throw new Error("Stale " + dest + ". Run node tools/spec.ts");
}
