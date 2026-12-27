import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fourmRoutes } from "../src/routers/fourm/helpers.tsx";
import { harbourRoutes } from "../src/routers/harbour/types.ts";
import { listsRoutes } from "../src/routers/lists/routes.ts";
import { plowRoutes } from "../src/plow/routes.ts";

const HUB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

interface RouteEntryLike {
  readonly method: string;
  readonly source: string;
  readonly regex: RegExp;
}

function compileRouteSource(source: string): RegExp {
  const path = source.startsWith("/") ? source : `/${source}`;
  const escaped = path
    .split("/")
    .map((seg) => {
      if (seg.startsWith("*")) return ".+";
      if (seg.startsWith(":")) return "[^/]+";
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function collectRouteEntries(
  obj: Record<string, unknown>,
  out: RouteEntryLike[] = [],
): RouteEntryLike[] {
  for (const val of Object.values(obj)) {
    if (!val || typeof val !== "object") continue;
    const candidate = val as {
      method?: unknown;
      pattern?: { source?: unknown };
    };
    if (candidate.pattern && typeof candidate.pattern.source === "string") {
      out.push({
        method:
          typeof candidate.method === "string"
            ? candidate.method.toUpperCase()
            : "ANY",
        source: candidate.pattern.source,
        regex: compileRouteSource(candidate.pattern.source),
      });
    } else {
      collectRouteEntries(val as Record<string, unknown>, out);
    }
  }
  return out;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const STATIC_PREFIXES = [
  "/assets/",
  "/static/",
  "/og.png",
  "/favicon",
  "/apple-touch-icon",
  "/siliconharbour.svg",
  "/news-icons/",
  "/tech-icons/",
  "/uploads/",
  "/media/",
  "/manifest.json",
  "/robots.txt",
  "/sitemap.xml",
];

interface ExtractedLink {
  readonly file: string;
  readonly line: number;
  readonly method: "GET" | "POST";
  readonly raw: string;
  readonly samplePath: string;
}

function normalizeSamplePath(raw: string): string | null {
  const cleaned = raw
    .replace(/\$\{[^}]+\}/g, "sample")
    .split("#")[0]!
    .split("?")[0]!;
  if (!cleaned.startsWith("/") || cleaned.startsWith("//")) return null;
  if (STATIC_PREFIXES.some((p) => cleaned === p || cleaned.startsWith(p))) {
    return null;
  }
  return cleaned;
}

function extractLinksFromFile(filePath: string): ExtractedLink[] {
  const src = readFileSync(filePath, "utf8");
  const rel = relative(HUB_ROOT, filePath);
  const out: ExtractedLink[] = [];

  const lineOf = (idx: number) => src.slice(0, idx).split("\n").length;

  const patterns: Array<{
    re: RegExp;
    method: "GET" | "POST" | "FORM";
  }> = [
    { re: /\bhref\s*=\s*"(\/[^"]*)"/g, method: "GET" },
    { re: /\bhref\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "GET" },
    { re: /\bhx-get\s*=\s*"(\/[^"]*)"/g, method: "GET" },
    { re: /\bhx-get\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "GET" },
    { re: /\bsse-connect\s*=\s*"(\/[^"]*)"/g, method: "GET" },
    { re: /\bhx-post\s*=\s*"(\/[^"]*)"/g, method: "POST" },
    { re: /\bhx-post\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "POST" },
    { re: /\baction\s*=\s*"(\/[^"]*)"/g, method: "FORM" },
    { re: /\baction\s*=\s*\{\s*`(\/[^`]*)`\s*\}/g, method: "FORM" },
  ];

  for (const { re, method } of patterns) {
    for (const m of src.matchAll(re)) {
      const raw = m[1]!;
      const samplePath = normalizeSamplePath(raw);
      if (!samplePath) continue;
      let resolvedMethod: "GET" | "POST" = method === "FORM" ? "POST" : method;
      if (method === "FORM") {
        // Check surrounding <form ...> tag for explicit method="get"
        const start = Math.max(0, (m.index ?? 0) - 200);
        const end = Math.min(src.length, (m.index ?? 0) + 200);
        const ctx = src.slice(start, end);
        if (/\bmethod\s*=\s*["']get["']/i.test(ctx)) {
          resolvedMethod = "GET";
        }
      }
      out.push({
        file: rel,
        line: lineOf(m.index ?? 0),
        method: resolvedMethod,
        raw,
        samplePath,
      });
    }
  }
  return out;
}

function matchesAnyRoute(
  routes: readonly RouteEntryLike[],
  method: "GET" | "POST",
  samplePath: string,
): boolean {
  for (const r of routes) {
    if (r.method !== "ANY" && r.method !== method) continue;
    if (r.regex.test(samplePath)) return true;
  }
  return false;
}

function assertAppLinksValid(
  appName: string,
  routeTable: Record<string, unknown>,
  viewDirs: string[],
) {
  const routes = collectRouteEntries(routeTable);
  assert.ok(routes.length > 0, `${appName} should have registered routes`);
  const failures: string[] = [];
  for (const dir of viewDirs) {
    for (const file of listTsFiles(join(HUB_ROOT, dir))) {
      for (const link of extractLinksFromFile(file)) {
        if (!matchesAnyRoute(routes, link.method, link.samplePath)) {
          failures.push(
            `${link.file}:${link.line} -> ${link.method} ${link.raw} (tested as ${link.samplePath})`,
          );
        }
      }
    }
  }
  assert.deepEqual(
    failures,
    [],
    `${appName} has view links/actions not matching any registered route:\n${failures.join("\n")}`,
  );
}

test("4orm views only reference registered fourmRoutes", () => {
  assertAppLinksValid("fourm", fourmRoutes as Record<string, unknown>, [
    "src/views/fourm",
    "src/fourm/help",
  ]);
});

test("Harbour views only reference registered harbourRoutes", () => {
  assertAppLinksValid("harbour", harbourRoutes as Record<string, unknown>, [
    "src/views/harbour",
  ]);
});

test("Lists views only reference registered listsRoutes", () => {
  assertAppLinksValid("lists", listsRoutes as Record<string, unknown>, [
    "src/views/lists",
  ]);
});

test("Plow views only reference registered plowRoutes", () => {
  assertAppLinksValid("plow", plowRoutes as Record<string, unknown>, [
    "src/views/plow",
  ]);
});
