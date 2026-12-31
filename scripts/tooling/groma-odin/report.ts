import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { parseArgs } from "node:util";
import { observe, projectFiles } from "./index.ts";
import { codeEdges, cycles, dependencies, rank, type Edge } from "./graph.ts";

const root = resolve(import.meta.dirname, "../../..");
const { values } = parseArgs({
  options: {
    map: { type: "string" },
    project: { type: "string" },
    focus: { type: "string" },
    json: { type: "boolean" },
    code: { type: "boolean" },
  },
});
const paths = projectFiles(root);
const scan = observe(root, paths);
if (scan.diagnostics.length) {
  for (const issue of scan.diagnostics)
    console.error(issue.file, issue.message);
  throw Error(
    "Incomplete compiler evidence. Prepare the analysis inputs in computer/README.md.",
  );
}
const all = dependencies(scan);
const code = codeEdges(all);
const edges = values.code ? code : all;
const ranked = rank(code);
const count = (list: Edge[]) => list.reduce((n, e) => n + e.sites.length, 0);
const short = (dir: string) => dir.replace(/^computer\//, "");
const groups = cycles(code);
const focus = values.focus;
if (
  focus &&
  (!values.map || !scan.files.some((f) => posix.dirname(f.file) === focus))
)
  throw Error(
    "--focus needs --map and a repository-relative package directory",
  );
if (values.json) {
  console.log(
    JSON.stringify(
      { packages: scan.roots, edges, codeCycles: groups, codePackages: ranked },
      null,
      2,
    ),
  );
} else {
  console.log(
    `${scan.files.length} Odin files in ${scan.roots.length} packages`,
  );
  console.log(
    `All direct calls across packages: ${count(all)} sites, ${all.length} ordered pairs`,
  );
  console.log(
    `Excluding tests, tools and injected providers: ${count(code)} sites, ${code.length} pairs, ${groups.length} cyclic groups`,
  );
  for (const group of groups) console.log(group.join(", "));
  console.table(
    ranked.slice(0, 10).map((p) => ({
      package: short(p.pkg),
      dependencies: p.dependencies,
      callers: p.callers,
      sites: p.sites,
      "dependencies used by one file": p.exclusive
        .map(
          ([file, targets]) =>
            posix.basename(file) + " (" + targets.length + ")",
        )
        .slice(0, 3)
        .join(", "),
    })),
  );
}

// Groma's CLI stores ordinary calls as authored rows, which survive rescans.
// Rebuild an isolated projection so deleted calls disappear on the next run
// and human descriptions and callback evidence in Harrhy stay intact.
function exportMap(output?: string) {
  const work = values.project
    ? resolve(values.project)
    : mkdtempSync(join(tmpdir(), "groma-packages-"));
  if (values.project) mkdirSync(work);
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { cwd: work, encoding: "utf8", stdio: "pipe" });
  const groma = (...args: string[]) => run("groma", ...args);
  try {
    run("git", "init", "-q");
    for (const file of paths) {
      const dest = join(work, file);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(root, file), dest);
    }
    cpSync(import.meta.dirname, join(work, "scanner"), { recursive: true });
    copyFileSync(
      join(work, "scanner/package.json"),
      join(work, "scanner/snapshot/package.json"),
    );
    writeFileSync(join(work, "observation.json"), JSON.stringify(scan));
    groma("init", "harrhy", "--directory", "groma");
    groma("plugin", "add", "./scanner/snapshot");
    const result = groma("scan");
    const owners = groma(
      "view",
      "harrhy",
      "--plain",
      "--max-count",
      String(paths.length),
    );
    const ids = new Map<string, string>();
    for (const match of owners.matchAll(
      /^(\S+)  component  .+?  ((?:computer|games)\/.+\.odin)$/gm,
    ))
      ids.set(posix.dirname(match[2]), match[1]);
    if (ids.size !== scan.roots.length)
      throw Error("Unexpected Groma package ownership: " + result);
    const adjacent = new Set<string>();
    function link(from: string, to: string) {
      if (!focus || focus === from || focus === to) {
        adjacent.add(from);
        adjacent.add(to);
      }
    }
    for (const edge of edges) link(edge.from, edge.to);
    const packages = new Map(
      scan.operations.map((op) => [op.id, posix.dirname(op.file)]),
    );
    for (const call of scan.invocations) {
      if (!call.binding) continue;
      for (const target of call.targets)
        link(packages.get(call.source)!, packages.get(target)!);
    }
    if (focus) adjacent.add(focus);
    // A focused export only needs this neighbourhood, unless the caller
    // also asked to retain a complete CLI project for later inspection.
    const local = focus && !values.project;
    const visible = local
      ? edges.filter((e) => adjacent.has(e.from) && adjacent.has(e.to))
      : edges;
    const byPackage = Map.groupBy(edges, (e) => e.from);
    const incoming = Map.groupBy(edges, (e) => e.to);
    for (const [dir, id] of ids) {
      if (local && !adjacent.has(dir)) continue;
      const deps = byPackage.get(dir) ?? [];
      const consumers = incoming.get(dir)?.length ?? 0;
      const key =
        "pkg-" +
        short(dir)
          .split("/")
          .toReversed()
          .join("-")
          .replaceAll(/[^a-z0-9]+/g, "-");
      ids.set(dir, key);
      groma(
        "edit",
        id,
        "--id",
        key,
        "--title",
        short(dir),
        "--technology",
        "Odin",
        "--description",
        `${dir} · ${deps.length} dependencies · ${consumers} calling packages · ${count(deps)} outgoing direct call sites`,
      );
    }
    console.error(
      `Groma mapped ${ids.size} packages. Adding ${visible.length} directed relationships.`,
    );
    for (const edge of visible) {
      const targets = [...Map.groupBy(edge.sites, (s) => s.callee)].toSorted(
        (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
      );
      const witness = targets[0][1][0];
      const names = targets
        .slice(0, 3)
        .map(([name]) => name)
        .join(", ");
      const more =
        targets.length > 3 ? " and " + (targets.length - 3) + " more" : "";
      const scopes = [
        ...new Set(edge.sites.map((site) => site.scope)),
      ].toSorted((a, b) => a.localeCompare(b));
      const note =
        scopes.length === 1 && scopes[0] === "code"
          ? ""
          : " · " + scopes.join(", ");
      groma(
        "add",
        "relation",
        witness.file,
        witness.target,
        "--description",
        `Calls ${names}${more} · ${edge.sites.length} site${edge.sites.length === 1 ? "" : "s"}${note} · ${posix.basename(witness.file)}:${witness.line}`,
        "--technology",
        "Odin",
      );
    }
    if (!output) return;
    const selected = [...adjacent].map((dir) => ids.get(dir)!);
    const extras = [...ids]
      .filter(([dir]) => !adjacent.has(dir))
      .map(([, id]) => id)
      .toSorted();
    if (focus) {
      groma("edit", ...selected, "--add-tags", "focus");
      console.error(
        groma("export", output, "--include-filter", "focus").trim(),
      );
      return;
    }
    // The orthogonal router can reject a layout where a route hits a node.
    // Vary only unconnected packages. Never discard a relationship to fit.
    let retry = false;
    while (true) {
      try {
        console.error(
          groma(
            "export",
            output,
            ...(retry ? ["--include-filter", "connected"] : []),
          ).trim(),
        );
        if (retry)
          console.error(
            `Omitted ${extras.length} isolated packages to route every relationship.`,
          );
        return;
      } catch (error) {
        if (
          !extras.length ||
          !selected.length ||
          !String(error).includes("Shared sheet routing safety")
        )
          throw error;
        groma(
          "edit",
          ...(retry ? [extras.shift()!] : selected),
          "--add-tags",
          "connected",
        );
        retry = true;
      }
    }
  } finally {
    if (!values.project) rmSync(work, { recursive: true, force: true });
  }
}
if (values.map || values.project) exportMap(values.map && resolve(values.map));
