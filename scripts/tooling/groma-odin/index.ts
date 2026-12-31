import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { codeEdges, cycles, dependencies, rank } from "./graph.ts";

const odin = process.env.COMPUTER_ODIN || "odin";
type Slot = {
  owner: number;
  offset: number;
  index: number;
  type_offset: number;
};
type Binding = { argument: number; field: number; name: string; value: number };
type Outline = {
  name: string;
  needs_build: boolean;
  declarations: {
    name: string;
    kind: "function" | "type";
    visibility: "public" | "internal" | "private";
    line: number;
    offset: number;
  }[];
  fields: Slot[];
  parameters: Slot[];
  calls: {
    caller: number;
    callee: number;
    receiver: number;
    line: number;
    start: number;
    supplied: Binding[];
  }[];
};
type Site = { source: string; position: number; line: number };
type Invocation = Site & {
  targets: string[];
  unresolved: boolean;
  member?: string;
  binding?: { file: string; position: number; line: number };
};
type Semantics = {
  version: number;
  files: string[];
  entities: { kind: string; name: string; file: number; offset: number }[];
  exported: { file: number; definitions: number[]; uses: number[] }[];
};
type Operation = { file: string; id: string; name: string; position: number };
type Diagnostic = {
  severity: string;
  code: string;
  message: string;
  file: string;
};

function run(root: string, args: string[], executable = odin) {
  return execFileSync(executable, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 << 20,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// Groma requests an outline per component during export. Compile the scanner's
// own parser once per process. The requested source snapshot is data only.
let parser: string | undefined;
function parserPath(root: string) {
  if (parser) return parser;
  const dir = mkdtempSync(join(tmpdir(), "groma-parser-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const exe = join(dir, process.platform === "win32" ? "calls.exe" : "calls");
  const source = fileURLToPath(new URL("calls.odin", import.meta.url));
  run(root, [
    "build",
    source,
    "-file",
    "-out:" + exe,
    ...(process.platform === "darwin"
      ? ["-extra-linker-flags:-fuse-ld=/usr/bin/ld"]
      : []),
  ]);
  parser = exe;
  return exe;
}

function outlines(root: string, paths: readonly string[], temp: string) {
  const list = join(temp, "files.json");
  writeFileSync(list, JSON.stringify(paths));
  const lines = run(root, [list], parserPath(root));
  return lines
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Outline);
}

function profile(dir: string) {
  if (dir === "tools/verify/csg") return "csg";
  if (dir === "hosts/web/fields") return "wasi";
  if (
    [
      "hosts/web/chip",
      "hosts/web/session",
      "core/validator/firmware",
      "sdk/odin/signal/module",
    ].includes(dir)
  )
    return "wasm";
  if (dir.startsWith("hosts/native/") || dir === "tools/verify/rack/compositor")
    return "native";
  return "default";
}

function directory(path: string) {
  return posix.relative("computer", posix.dirname(path));
}

function check(
  root: string,
  paths: readonly string[],
  syntax: Outline[],
  temp: string,
  diagnostics: Diagnostic[],
) {
  const cwd = join(root, "computer");
  const stage = resolve(
    cwd,
    process.env.COMPUTER_GROMA_STAGE || "target/groma-build/analysis",
  );
  const replay = join(cwd, "target/verify/csg");
  const hasReplay = existsSync(join(replay, "cart/config/profile.odin"));
  const staged = ["cart/config", "registry", "aot"].every((dir) =>
    existsSync(join(stage, dir)),
  );
  const dawn = existsSync(join(cwd, "target/migration/dawn/vendor"));
  const dirs = new Set(paths.map(directory));
  const skipped = new Set<string>();
  if (!staged || !hasReplay) {
    // Missing imports prevent Odin from emitting *any* evidence for a workspace.
    // Keep these packages in the inventory and check their independent peers.
    paths.forEach((file, i) => {
      const dir = directory(file);
      const csg = profile(dir) === "csg";
      if (csg ? hasReplay : staged) return;
      if (!syntax[i].needs_build || !dirs.delete(dir)) return;
      skipped.add(dir);
      diagnostics.push({
        file,
        severity: "warning",
        code: "odin.build",
        message: csg
          ? "Run the CSG replay with COMPUTER_KEEP_STAGE=1 to retain the cutter configuration."
          : "Package requires generated World imports. Run the native build with COMPUTER_KEEP_STAGE=1.",
      });
    });
  }
  const batches = Map.groupBy(dirs, profile);
  // Atlas tests compile alongside the production camera, in a separate test package.
  const overlay = join(temp, "overlay.json");
  const camera = "computer/carts/atlas/camera.odin";
  writeFileSync(
    overlay,
    JSON.stringify({
      Replace: paths.includes(camera)
        ? {
            [join(cwd, "tools/atlas/tests/camera.odin")]: join(root, camera),
          }
        : {},
    }),
  );
  const exports = new Map<
    string,
    { doc: Semantics; unit: Semantics["exported"][number] }
  >();
  function batch(name: string, packages: string[], target?: string) {
    if (!packages.length) return;
    const output = join(temp, name + ".json");
    const flags = [
      "computer=sdk/odin",
      "engine=engine",
      "shared=shared",
      "programs=programs",
      "source=.",
      "effect=carts/sweep",
    ].map((c) => "-collection:" + c);
    if (name === "csg") flags.push("-collection:direct=" + replay);
    else if (staged) flags.push("-collection:direct=" + stage);
    const native = name === "native" || name === "windows" || name === "darwin";
    if (native) {
      if (dawn)
        flags.push(
          "-collection:vendor=target/migration/dawn/vendor",
          "-define:COMPUTER_DAWN=true",
        );
      flags.push("-define:COMPUTER_PRESENTER=true");
      if (staged) flags.push("-define:PLAYER_AOT=" + join(stage, "aot"));
    }
    if (target) flags.push("-target:" + target);
    try {
      run(cwd, [
        "check",
        ...packages,
        "-workspace",
        "-no-entry-point",
        "-ignore-unused-defineables",
        "-overlay:" + overlay,
        "-export-semantics:json",
        "-export-semantics-file:" + output,
        ...flags,
      ]);
    } catch (error) {
      // With missing AOT or GPU files, Odin can still export checked declarations.
      const problems = String((error as { stderr?: string }).stderr)
        .split("\n")
        .filter((line) => line.includes("Error:"));
      if (
        !native ||
        (staged && dawn) ||
        !existsSync(output) ||
        !problems.length ||
        problems.some(
          (line) =>
            !/Failed to `#load` file: .*\.wasm;|Could not find the compiled WGPU Native library/.test(
              line,
            ),
        )
      )
        throw error;
      diagnostics.push({
        file: paths.find((path) => directory(path) === packages[0])!,
        severity: "warning",
        code: "odin.native",
        message:
          "Partial native compiler export. Missing Wasm images or WebGPU library.",
      });
    }
    const doc = JSON.parse(readFileSync(output, "utf8")) as Semantics;
    if (doc.version !== 1) throw Error("Unsupported Odin semantic export");
    doc.files = doc.files.map((path) =>
      relative(root, path).split(sep).join("/"),
    );
    for (const unit of doc.exported) {
      const file = doc.files[unit.file];
      if (!exports.has(file)) exports.set(file, { doc, unit });
    }
  }
  for (const [name, packages] of batches) {
    batch(
      name,
      packages,
      name === "wasm"
        ? "freestanding_wasm32"
        : name === "wasi"
          ? "wasi_wasm32"
          : undefined,
    );
  }
  for (const platform of ["windows", "darwin"]) {
    const missing = paths.filter(
      (path) =>
        dirs.has(directory(path)) &&
        !exports.has(path) &&
        path.endsWith("_" + platform + ".odin"),
    );
    batch(platform, [...new Set(missing.map(directory))], platform + "_amd64");
  }
  for (const file of paths) {
    if (!skipped.has(directory(file)) && !exports.has(file))
      diagnostics.push({
        file,
        severity: "warning",
        code: "odin.inactive",
        message: "No active compiler target for this file",
      });
  }
  return exports;
}

export function projectFiles(root: string) {
  return execFileSync(
    "git",
    [
      "ls-files",
      "-co",
      "--exclude-standard",
      "-z",
      "--",
      "computer/*.odin",
      "games/world/*.odin",
    ],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter(
      (file) => file && !/(^|\/)(experiments|target|node_modules)\//.test(file),
    )
    .toSorted();
}

export function observe(root: string, paths: readonly string[]) {
  const temp = mkdtempSync(join(tmpdir(), "groma-odin-"));
  try {
    const diagnostics: Diagnostic[] = [];
    const syntax = outlines(root, paths, temp);
    const checked = check(root, paths, syntax, temp, diagnostics);
    const operations = new Map<string, Operation>();
    const roots = new Map<
      string,
      { id: string; name: string; kind: string; file: string }
    >();
    const calls: (Site & {
      target: string;
      supplied: (Binding & { provider: string })[];
    })[] = [];
    const fields = new Map<string, Slot>();
    const receivers: (Site & {
      parameter: Slot;
      record: string;
      field: string;
      member: string;
    })[] = [];
    const files = paths.map((file, i) => {
      const { name, calls: expressions } = syntax[i];
      const id = posix.dirname(file) + ":" + name;
      if (!roots.has(id)) roots.set(id, { id, name, kind: "package", file });
      // Keep ownership stable across build profiles. Only compiler identities
      // below can participate in call resolution.
      const symbols = syntax[i].declarations.map((decl) => ({
        id: file + "#" + decl.offset,
        name: decl.name,
        kind: decl.kind === "type" ? "Type" : "Procedure",
      }));
      const checkedFile = checked.get(file);
      if (checkedFile) {
        const { doc, unit } = checkedFile;
        const data = readFileSync(join(root, file));
        // Odin offsets are UTF-8 bytes. Groma's source positions count UTF-16 units.
        const position = (byte: number) =>
          data.toString("utf8", 0, byte).length;
        const uses = new Map<number, number>();
        for (let j = 0; j < unit.uses.length; j += 2)
          uses.set(unit.uses[j], unit.uses[j + 1]);
        const lookup = (offset: number) => doc.entities[uses.get(offset) ?? -1];
        const keyOf = (entity: Semantics["entities"][number]) =>
          doc.files[entity.file] + "#" + entity.offset;
        const parameters = new Map(
          syntax[i].parameters.map((slot) => [slot.offset, slot]),
        );
        for (const field of syntax[i].fields)
          fields.set(file + "#" + field.offset, field);
        for (let j = 0; j < unit.definitions.length; j += 2) {
          const offset = unit.definitions[j];
          const entity = doc.entities[unit.definitions[j + 1]];
          if (entity.kind !== "Procedure") continue;
          const key = file + "#" + offset;
          operations.set(key, {
            id: key,
            file,
            name: entity.name,
            position: position(offset),
          });
        }
        for (const call of expressions ?? []) {
          const entity = lookup(call.callee);
          if (!entity || entity.file < 0) continue;
          const site = {
            source: file + "#" + call.caller,
            position: position(call.start),
            line: call.line,
          };
          if (entity.kind === "Procedure") {
            const supplied = call.supplied.flatMap((slot) => {
              const fn = lookup(slot.value);
              return fn?.kind === "Procedure"
                ? [{ ...slot, provider: keyOf(fn) }]
                : [];
            });
            calls.push({ ...site, target: keyOf(entity), supplied });
          } else if (entity.kind === "Field") {
            const receiver = lookup(call.receiver);
            if (receiver?.kind !== "Parameter" || receiver.file !== unit.file)
              continue;
            const parameter = parameters.get(receiver.offset);
            if (!parameter || parameter.owner !== call.caller) continue;
            const record = lookup(parameter.type_offset);
            if (record?.kind === "Type")
              receivers.push({
                ...site,
                parameter,
                record: keyOf(record),
                field: keyOf(entity),
                member: entity.name,
              });
          }
        }
      }
      return { file, roots: [id], symbols };
    });
    const invocations: Invocation[] = [];
    const callbacks = Map.groupBy(receivers, (r) => r.source);
    for (const { target, supplied, ...call } of calls) {
      const caller = operations.get(call.source);
      if (!caller || !operations.has(target)) continue;
      invocations.push({ ...call, targets: [target], unresolved: false });
      // A invokes B with a record containing C. The field call belongs to
      // B, and each concrete argument in A is a separate binding witness.
      for (const receiver of callbacks.get(target) ?? []) {
        const { field, parameter, member, record, ...site } = receiver;
        const slot = fields.get(field);
        if (
          !slot ||
          field.slice(0, field.lastIndexOf("#") + 1) + slot.owner !== record
        )
          continue;
        const match = supplied.find(
          (b) =>
            b.argument === parameter.index &&
            (b.name ? b.name === member : b.field === slot.index),
        );
        if (!match || !operations.has(match.provider)) continue;
        invocations.push({
          ...site,
          member,
          targets: [match.provider],
          unresolved: false,
          binding: {
            file: caller.file,
            line: call.line,
            position: call.position,
          },
        });
      }
    }
    const sourceUnits = [...Map.groupBy(files, (f) => f.roots[0]).values()]
      .filter((group) => group.length > 1)
      .map((group) => ({
        primary: group[0].file,
        files: group.map((f) => f.file),
      }));
    return {
      schemaVersion: 1,
      scanner: {
        id: "odin",
        technology: "Odin",
        engine: "odin check",
        engineVersion: run(root, ["version"]).trim().split("version ").at(-1),
      },
      roots: [...roots.values()],
      files,
      sourceUnits,
      operations: [...operations.values()],
      invocations,
      diagnostics,
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export default {
  id: "odin",
  async checkReadiness(root: string) {
    if (!run(root, ["help", "check"]).includes("-export-semantics:"))
      throw Error(
        "Use the ComputerJack Odin toolchain with -export-semantics support",
      );
  },
  async readCodeStructure(
    root: string,
    references: { file: string; symbols: string[] }[],
  ) {
    if (!references.length) return [];
    const temp = mkdtempSync(join(tmpdir(), "groma-outline-"));
    try {
      const files = outlines(
        root,
        references.map((r) => r.file),
        temp,
      );
      return references.flatMap(({ file, symbols }, i) => {
        const declarations = files[i].declarations.map(
          ({ name, kind, line, visibility }) => ({
            name,
            kind,
            line,
            visibility,
            entry: symbols.includes(name),
            ...(kind === "type" ? { members: [] } : {}),
          }),
        );
        return declarations.length ? [{ file, declarations }] : [];
      });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
  async scan(root: string, _settings: unknown, files: readonly string[]) {
    if (!files.length) return;
    const observation = observe(root, files);
    if (observation.diagnostics.length) return observation;
    const edges = dependencies(observation);
    const code = codeEdges(edges);
    const [first] = rank(code);
    if (first) {
      observation.diagnostics.push({
        file: first.pkg,
        severity: "info",
        code: "odin.packages",
        message: `${edges.length} direct package pairs, ${code.length} excluding tests, tools and injected providers. Widest fan-out: ${first.dependencies}. Run pnpm deps:odin for details.`,
      });
    }
    for (const group of cycles(code)) {
      observation.diagnostics.push({
        file: group[0],
        severity: "warning",
        code: "odin.cycle",
        message: "Mutually reachable packages: " + group.join(", "),
      });
    }
    return observation;
  },
};
