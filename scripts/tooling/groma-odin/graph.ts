import { posix } from "node:path";
import type { observe } from "./index.ts";

type Scan = Pick<ReturnType<typeof observe>, "operations" | "invocations">;
export type Site = {
  file: string;
  line: number;
  caller: string;
  target: string;
  callee: string;
  scope: "code" | "test" | "tool" | "provider";
};
export type Edge = { from: string; to: string; sites: Site[] };

function scope(file: string, target: string): Site["scope"] {
  if (file.endsWith("_test.odin") || /\/(tests|verify)\//.test(file))
    return "test";
  if (file.includes("/tools/")) return "tool";
  // compileSignal supplies effect:dsp per cartridge. The scan uses Sweep
  // as a representative build, not a dependency of the portable SDK.
  if (
    file.startsWith("computer/sdk/odin/signal/module/") &&
    target.startsWith("computer/carts/")
  )
    return "provider";
  return "code";
}

export function dependencies(scan: Scan) {
  const ops = new Map(scan.operations.map((op) => [op.id, op]));
  const edges = new Map<string, Edge>();
  for (const call of scan.invocations) {
    if (call.binding || call.unresolved || call.targets.length !== 1) continue;
    const caller = ops.get(call.source);
    const callee = ops.get(call.targets[0]);
    if (!caller || !callee) continue;
    const from = posix.dirname(caller.file);
    const to = posix.dirname(callee.file);
    if (from === to) continue;
    const key = from + "\0" + to;
    const edge = edges.get(key) ?? { from, to, sites: [] as Site[] };
    edge.sites.push({
      file: caller.file,
      line: call.line,
      caller: caller.name,
      target: callee.file,
      callee: callee.name,
      scope: scope(caller.file, callee.file),
    });
    edges.set(key, edge);
  }
  return [...edges.values()].toSorted(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
}

export function codeEdges(edges: Edge[]) {
  return edges
    .map((e) => ({
      ...e,
      sites: e.sites.filter((site) => site.scope === "code"),
    }))
    .filter((e) => e.sites.length);
}

// Strongly connected packages form a cycle even when no pair calls each
// other directly. Report each group once, in stable order.
export function cycles(edges: Edge[]) {
  const outgoing = Map.groupBy(edges, (e) => e.from);
  const incoming = Map.groupBy(edges, (e) => e.to);
  const seen = new Set<string>();
  const order: string[] = [];
  function finish(node: string) {
    if (seen.has(node)) return;
    seen.add(node);
    for (const edge of outgoing.get(node) ?? []) finish(edge.to);
    order.push(node);
  }
  for (const node of outgoing.keys()) finish(node);
  seen.clear();
  function collect(node: string, group: string[]) {
    if (seen.has(node)) return;
    seen.add(node);
    group.push(node);
    for (const edge of incoming.get(node) ?? []) collect(edge.from, group);
  }
  const groups: string[][] = [];
  for (const node of order.toReversed()) {
    const group: string[] = [];
    collect(node, group);
    if (group.length > 1) groups.push(group.toSorted());
  }
  return groups;
}

export function rank(edges: Edge[]) {
  const incoming = Map.groupBy(edges, (e) => e.to);
  const outgoing = Map.groupBy(edges, (e) => e.from);
  return [...new Set([...incoming.keys(), ...outgoing.keys()])]
    .map((pkg) => {
      const deps = outgoing.get(pkg) ?? [];
      const exclusive = new Map<string, string[]>();
      for (const edge of deps) {
        const files = new Set(edge.sites.map((s) => s.file));
        if (files.size !== 1) continue;
        const file = edge.sites[0].file;
        const targets = exclusive.get(file) ?? [];
        targets.push(edge.to);
        exclusive.set(file, targets);
      }
      return {
        pkg,
        callers: incoming.get(pkg)?.length ?? 0,
        dependencies: deps.length,
        sites: deps.reduce((n, e) => n + e.sites.length, 0),
        exclusive: [...exclusive].toSorted((a, b) => b[1].length - a[1].length),
      };
    })
    .toSorted(
      (a, b) => b.dependencies - a.dependencies || a.pkg.localeCompare(b.pkg),
    );
}
