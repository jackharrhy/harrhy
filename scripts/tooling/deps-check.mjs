#!/usr/bin/env node
/**
 * Tach-style dependency boundary and cycle checker for the Harrhy monorepo.
 *
 * Scans TS/TSX source files across `apps/*\/src` and `packages/*\/src`, enforces
 * acyclic imports and architectural boundaries, and can emit a folder-level
 * Mermaid graph (`--mermaid`).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const SCAN_ROOTS = [
  "apps/hub/src",
  "apps/infra/src",
  ...fs
    .readdirSync(path.join(ROOT, "packages"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `packages/${d.name}/src`)
    .filter((pkgRel) => fs.existsSync(path.join(ROOT, pkgRel))),
];

const SOURCE_EXTS = new Set([".ts", ".tsx", ".mts", ".cts"]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "__tests__" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (
      SOURCE_EXTS.has(path.extname(entry.name)) &&
      !entry.name.endsWith(".d.ts") &&
      !/\.(test|spec)\.[cm]?tsx?$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;

function extractImports(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const clean = stripComments(raw);
  const edges = [];
  for (const match of clean.matchAll(IMPORT_RE)) {
    const isTypeOnly = Boolean(match[1]);
    const spec = match[2];
    if (!spec.startsWith(".")) continue;
    const resolved = resolveRelative(filePath, spec);
    if (resolved) {
      edges.push({ to: resolved, isTypeOnly, spec });
    }
  }
  return edges;
}

function resolveRelative(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base];
  const ext = path.extname(base);
  if (ext === ".js" || ext === ".jsx") {
    const stem = base.slice(0, -ext.length);
    candidates.push(`${stem}.ts`, `${stem}.tsx`);
  } else if (!ext) {
    candidates.push(
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, "index.ts"),
      path.join(base, "index.tsx"),
    );
  }
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return c;
    }
  }
  return null;
}

function rel(absPath) {
  return path.relative(ROOT, absPath).split(path.sep).join("/");
}

/** Tarjan's strongly connected components over runtime (non-type-only) edges. */
function findCycles(nodes, adj) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const edge of adj.get(v) ?? []) {
      if (edge.isTypeOnly) continue;
      const w = edge.to;
      if (!adj.has(w)) continue;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        cycles.push(scc.toSorted((a, b) => a.localeCompare(b)));
      } else if (scc.length === 1) {
        const selfEdges = adj.get(v) ?? [];
        if (selfEdges.some((e) => !e.isTypeOnly && e.to === v)) {
          cycles.push(scc);
        }
      }
    }
  }

  for (const node of nodes) {
    if (!indices.has(node)) strongConnect(node);
  }
  return cycles;
}

/** Extracts top-level subdomain under `apps/hub/src/<layer>/<name>` (file or dir). */
function hubSubdomain(relPath, layer, dirsOnly = false) {
  const prefix = `apps/hub/src/${layer}/`;
  if (!relPath.startsWith(prefix)) return null;
  const rest = relPath.slice(prefix.length);
  const parts = rest.split("/");
  if (dirsOnly && parts.length < 2) return null;
  return parts[0].replace(/\.[cm]?tsx?$/, "");
}

const ROUTER_DISPATCHERS = new Set(["app-registry", "edge"]);
const SHARED_ROUTER_HELPERS = new Set(["operator", "orbs-rpc"]);

function checkBoundaries(adj) {
  const violations = [];

  for (const [from, edges] of adj.entries()) {
    const fromRouter = hubSubdomain(from, "routers");
    const fromOrb = hubSubdomain(from, "orbs", true);
    const isHubView = from.startsWith("apps/hub/src/views/");
    const isHubClient = from.startsWith("apps/hub/src/client/");

    for (const { to, isTypeOnly } of edges) {
      const toRouter = hubSubdomain(to, "routers");
      const toOrb = hubSubdomain(to, "orbs", true);

      // 1. No cross-router imports in apps/hub/src/routers/*
      if (
        fromRouter &&
        toRouter &&
        fromRouter !== toRouter &&
        !ROUTER_DISPATCHERS.has(fromRouter) &&
        !SHARED_ROUTER_HELPERS.has(toRouter)
      ) {
        violations.push({
          rule: "no-cross-router-imports",
          from,
          to,
          detail: `router "${fromRouter}" must not import router "${toRouter}"`,
        });
      }

      // 2. No cross-orb runtime imports between apps/hub/src/orbs/<dirA>/* and orbs/<dirB>/*
      if (fromOrb && toOrb && fromOrb !== toOrb && !isTypeOnly) {
        violations.push({
          rule: "no-cross-orb-imports",
          from,
          to,
          detail: `orb "${fromOrb}" must not runtime-import orb "${toOrb}"`,
        });
      }

      // 3. Views must not import routers
      if (isHubView && toRouter) {
        violations.push({
          rule: "no-views-to-routers",
          from,
          to,
          detail: `views must not import routers ("${toRouter}")`,
        });
      }

      // 4. Client bundles must not runtime-import routers or orbs
      if (isHubClient && !isTypeOnly && (toRouter || toOrb)) {
        violations.push({
          rule: "no-client-to-server-runtime",
          from,
          to,
          detail: `client entry must not runtime-import ${toRouter ? `router "${toRouter}"` : `orb "${toOrb}"`}`,
        });
      }
    }
  }

  return violations;
}

function folderBucket(relPath, scopePrefix) {
  if (!relPath.startsWith(scopePrefix)) return null;
  const rest = relPath.slice(scopePrefix.length);
  const parts = rest.split("/");
  if (parts.length === 1) return "(root)";
  return parts[0];
}

function mermaidId(name) {
  return name.replace(/[^a-zA-Z0-9_]/g, "_");
}

function renderMermaid(adj, scope) {
  const scopePrefix = scope.endsWith("/") ? scope : `${scope}/`;
  const counts = new Map();
  for (const [from, edges] of adj.entries()) {
    const a = folderBucket(from, scopePrefix);
    if (!a) continue;
    for (const { to } of edges) {
      const b = folderBucket(to, scopePrefix);
      if (!b || a === b) continue;
      const key = `${a}-->${b}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const lines = ["flowchart LR"];
  const seen = new Set();
  const entries = [...counts.entries()].toSorted((x, y) => y[1] - x[1]);
  for (const [key, count] of entries) {
    const [a, b] = key.split("-->");
    for (const n of [a, b]) {
      if (!seen.has(n)) {
        seen.add(n);
        lines.push(`  ${mermaidId(n)}["${n}"]`);
      }
    }
    lines.push(`  ${mermaidId(a)} -->|${count}| ${mermaidId(b)}`);
  }
  return lines.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  const mermaidIdx = args.indexOf("--mermaid");
  const asJson = args.includes("--json");

  const files = [];
  for (const scanRoot of SCAN_ROOTS) {
    walk(path.join(ROOT, scanRoot), files);
  }

  const adj = new Map();
  let totalEdges = 0;
  for (const file of files) {
    const r = rel(file);
    const edges = extractImports(file).map((e) => ({
      to: rel(e.to),
      isTypeOnly: e.isTypeOnly,
    }));
    adj.set(r, edges);
    totalEdges += edges.length;
  }

  if (mermaidIdx !== -1) {
    const scope =
      args[mermaidIdx + 1] && !args[mermaidIdx + 1].startsWith("--")
        ? args[mermaidIdx + 1]
        : "apps/hub/src";
    console.log(renderMermaid(adj, scope));
    return;
  }

  const nodes = [...adj.keys()].toSorted((a, b) => a.localeCompare(b));
  const cycles = findCycles(nodes, adj);
  const violations = checkBoundaries(adj);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          files: nodes.length,
          edges: totalEdges,
          cycles,
          violations,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `deps-check: scanned ${nodes.length} files (${totalEdges} local edges)`,
    );
    if (cycles.length > 0) {
      console.error(`\nFound ${cycles.length} circular dependency group(s):`);
      for (const scc of cycles) {
        console.error(`  - ${scc.join(" <-> ")}`);
      }
    }
    if (violations.length > 0) {
      console.error(`\nFound ${violations.length} boundary violation(s):`);
      for (const v of violations) {
        console.error(`  - [${v.rule}] ${v.from} -> ${v.to} (${v.detail})`);
      }
    }
    if (cycles.length === 0 && violations.length === 0) {
      console.log("deps-check: 0 cycles, 0 boundary violations.");
    }
  }

  if (cycles.length > 0 || violations.length > 0) {
    process.exit(1);
  }
}

main();
