#!/usr/bin/env node
/**
 * Tach-style dependency boundary and cycle checker for the Harrhy monorepo.
 *
 * Scans TS/TSX source files across `apps/*\/src` and `packages/*\/src`, enforces
 * acyclic runtime imports and architectural boundaries, and can emit a folder-level
 * Mermaid graph (`--mermaid`).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function discoverSrcRoots(parentDir) {
  const full = path.join(ROOT, parentDir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `${parentDir}/${d.name}/src`)
    .filter((pkgRel) => fs.existsSync(path.join(ROOT, pkgRel)));
}

const SCAN_ROOTS = [
  ...discoverSrcRoots("apps"),
  ...discoverSrcRoots("packages"),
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

/**
 * Strips `//` and `/* ... *\/` comments while respecting single, double, and
 * template string literals so `"//"` inside strings is never truncated.
 */
function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = source[i];
        out += c;
        if (c === "\\" && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const FROM_IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

function isAllInlineTypeClause(clause) {
  if (!clause) return false;
  const trimmed = clause.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  const body = trimmed.slice(1, -1).trim();
  if (!body) return false;
  const parts = body
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => /^type\s+/.test(p));
}

function extractImports(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const clean = stripComments(raw);
  const edges = [];

  for (const match of clean.matchAll(FROM_IMPORT_RE)) {
    const isTypeOnly = Boolean(match[1]) || isAllInlineTypeClause(match[2]);
    const spec = match[3];
    if (!spec.startsWith(".")) continue;
    const resolved = resolveRelative(filePath, spec);
    if (resolved) edges.push({ to: resolved, isTypeOnly, spec });
  }

  for (const match of clean.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    const spec = match[1];
    if (!spec.startsWith(".")) continue;
    const resolved = resolveRelative(filePath, spec);
    if (resolved) edges.push({ to: resolved, isTypeOnly: false, spec });
  }

  for (const match of clean.matchAll(DYNAMIC_IMPORT_RE)) {
    const spec = match[1];
    if (!spec.startsWith(".")) continue;
    const resolved = resolveRelative(filePath, spec);
    if (resolved) edges.push({ to: resolved, isTypeOnly: false, spec });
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
const HUB_DOMAIN_LAYERS = new Set([
  "orbs",
  "plow",
  "fourm",
  "fire",
  "api",
  "shared",
]);
/** Fail-closed allowlist of root files in `apps/hub/src/` safe for browser bundles. */
const HUB_CLIENT_SAFE_ROOT_FILES = new Set(["apps/hub/src/brand.ts"]);
const INFRA_SERVER_FILES = new Set([
  "apps/infra/src/store.ts",
  "apps/infra/src/orb.ts",
  "apps/infra/src/router.tsx",
  "apps/infra/src/worker.ts",
  "apps/infra/src/auth.ts",
  "apps/infra/src/mcp.ts",
  "apps/infra/src/mmdb.ts",
]);

function hubTopLayer(relPath) {
  const prefix = "apps/hub/src/";
  if (!relPath.startsWith(prefix)) return null;
  const parts = relPath.slice(prefix.length).split("/");
  return parts.length > 1 ? parts[0] : "(root)";
}

function checkBoundaries(adj) {
  const violations = [];

  for (const [from, edges] of adj.entries()) {
    const fromRouter = hubSubdomain(from, "routers");
    const fromOrb = hubSubdomain(from, "orbs", true);
    const fromHubLayer = hubTopLayer(from);
    const isHubView = from.startsWith("apps/hub/src/views/");
    const isHubClient = from.startsWith("apps/hub/src/client/");
    const isInfraClient =
      from.startsWith("apps/infra/src/client/") ||
      from.startsWith("apps/infra/src/components/");

    for (const { to, isTypeOnly } of edges) {
      const toRouter = hubSubdomain(to, "routers");
      const toOrb = hubSubdomain(to, "orbs", true);
      const toHubLayer = hubTopLayer(to);
      const isToHubOrb = to.startsWith("apps/hub/src/orbs/");
      const isToHubView = to.startsWith("apps/hub/src/views/");
      const isToHubClient = to.startsWith("apps/hub/src/client/");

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

      // 4. Views must not runtime-import orbs (except generated state machine constants)
      if (
        isHubView &&
        isToHubOrb &&
        !isTypeOnly &&
        !to.endsWith(".machine.gen.ts")
      ) {
        violations.push({
          rule: "no-views-to-orbs-runtime",
          from,
          to,
          detail: "views must only type-import from orbs",
        });
      }

      // 5. Client bundles must never import routers or orbs (not even type-only)
      if (isHubClient && (toRouter || isToHubOrb)) {
        violations.push({
          rule: "no-client-to-orbs-or-routers",
          from,
          to,
          detail: `client entry must not import ${toRouter ? `router "${toRouter}"` : "orbs"}`,
        });
      }

      // 6. Client bundles must never import non-allowlisted root modules in apps/hub/src/
      if (
        isHubClient &&
        toHubLayer === "(root)" &&
        !HUB_CLIENT_SAFE_ROOT_FILES.has(to)
      ) {
        violations.push({
          rule: "no-client-to-server-root",
          from,
          to,
          detail: "client entry must not import server root modules",
        });
      }

      // 7. Routers must never import client bundles
      if (fromRouter && isToHubClient) {
        violations.push({
          rule: "no-routers-to-client",
          from,
          to,
          detail: `router "${fromRouter}" must not import client modules`,
        });
      }

      // 8. Domain/data layers must never import views or client
      if (
        fromHubLayer &&
        HUB_DOMAIN_LAYERS.has(fromHubLayer) &&
        (isToHubView || isToHubClient)
      ) {
        violations.push({
          rule: "no-domain-to-views",
          from,
          to,
          detail: `domain layer "${fromHubLayer}" must not import ${isToHubView ? "views" : "client"}`,
        });
      }

      // 9. Infra client/components must not runtime-import server modules
      if (isInfraClient && !isTypeOnly && INFRA_SERVER_FILES.has(to)) {
        violations.push({
          rule: "no-infra-client-to-server-runtime",
          from,
          to,
          detail:
            "infra client/components must not runtime-import server modules",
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

function renderMermaid(adj, rawScope) {
  const normalized = rawScope.replace(/^\.\//, "").replace(/\/+$/, "");
  const scopePrefix = `${normalized}/`;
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

// The compiler-backed Groma test checks resolved calls. Catch type-only
// dependencies in the normal preflight too, without requiring a staged game.
function checkMapImports() {
  const violations = [];
  for (const name of ["runtime", "history", "mapdata"]) {
    const dir = `computer/engine/${name}`;
    for (const file of fs.readdirSync(path.join(ROOT, dir))) {
      if (!file.endsWith(".odin")) continue;
      const from = `${dir}/${file}`;
      const source = fs.readFileSync(path.join(ROOT, from), "utf8");
      const imports = /^\s*import\s+(?:\w+\s+)?"([^"]*[:/]kv3(?:\/[^"]*)?)"/gm;
      for (const [, to] of source.matchAll(imports)) {
        violations.push({
          from,
          to,
          rule: "world-map-data",
          detail:
            "Decode authored KV3 in source or mapedit, pass typed records to gameplay",
        });
      }
    }
  }
  return violations;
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
  const violations = [...checkBoundaries(adj), ...checkMapImports()];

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
