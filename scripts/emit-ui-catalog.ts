import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const uiDir = resolve(repoRoot, "packages/ui");
const uiPkg = JSON.parse(
  readFileSync(resolve(uiDir, "package.json"), "utf8"),
) as {
  exports: Record<string, string>;
};

const GITHUB_BLOB_BASE = "https://github.com/jackharrhy/harrhy/blob/main/";

export type UiCatalogGroupId =
  | "actions"
  | "forms"
  | "overlays"
  | "feedback"
  | "layout"
  | "data"
  | "tokens";

interface SubpathMeta {
  readonly group: UiCatalogGroupId;
  readonly title: string;
  readonly summary: string;
}

const SUBPATH_META: Readonly<Record<string, SubpathMeta>> = {
  "./native": {
    group: "actions",
    title: "Native Controls & Actions",
    summary:
      "Core native elements: Button, ButtonLink, Input, Textarea, Select, Checkbox, Field, CopyButton, Pagination, Panel, Heading, Text, and Table.",
  },
  "./copy-button": {
    group: "actions",
    title: "CopyButton",
    summary:
      "Clipboard copy button with automatic copied confirmation state and accessible status feedback.",
  },
  "./pagination": {
    group: "actions",
    title: "Pagination",
    summary:
      "Accessible page navigation bar with previous/next controls, ellipsis truncation, and active page state.",
  },
  "./combobox": {
    group: "forms",
    title: "Combobox",
    summary:
      "Searchable multi-select and single-select tag/entity combobox built for keyboard navigation.",
  },
  "./select": {
    group: "forms",
    title: "Select (@remix-run/ui)",
    summary:
      "Headless accessible custom select menu backed by @remix-run/ui/select and PopoverContext.",
  },
  "./dialog": {
    group: "overlays",
    title: "Dialog & DialogRoot",
    summary:
      "Native <dialog> wrapper plus composable @remix-run/ui/dialog primitives with focus containment and portal support.",
  },
  "./popover": {
    group: "overlays",
    title: "Popover (@remix-run/ui)",
    summary:
      "Anchored floating surface backed by @remix-run/ui/popover with focus restore and portal support.",
  },
  "./tooltip": {
    group: "overlays",
    title: "Tooltip (@remix-run/ui)",
    summary:
      "Accessible hover/focus tooltip and TooltipGroup backed by @remix-run/ui/tooltip.",
  },
  "./menu": {
    group: "overlays",
    title: "Menu (@remix-run/ui)",
    summary:
      "Dropdown, context menu, and submenu primitives backed by @remix-run/ui/menu.",
  },
  "./accordion": {
    group: "overlays",
    title: "Accordion (@remix-run/ui)",
    summary:
      "Expandable disclosure sections backed by @remix-run/ui/accordion.",
  },
  "./tabs": {
    group: "overlays",
    title: "Tabs (@remix-run/ui)",
    summary:
      "In-page tab panels and route-linked tab navigation backed by @remix-run/ui/tabs.",
  },
  "./interactive": {
    group: "overlays",
    title: "Interactive Bundle",
    summary:
      "Unified barrel re-exporting all @remix-run/ui interactive primitives (dialog, popover, tooltip, menu, accordion, tabs, select, toast, combobox).",
  },
  "./toast": {
    group: "feedback",
    title: "Toast & Toaster (@remix-run/ui)",
    summary:
      "Non-blocking toast notifications and manager backed by @remix-run/ui/toast.",
  },
  "./primitives": {
    group: "feedback",
    title: "Feedback & Surface Primitives",
    summary:
      "Badge, Notice, Panel, Heading, Text, and lightweight toast controller primitives.",
  },
  "./studio": {
    group: "layout",
    title: "Studio Shell & Chrome",
    summary:
      "Application shell (StudioDocument, StudioShell, StudioSidebarNav, StudioDomainSwitcher, StudioSegmentedControl, CollectionToolbar) used by Infra, TeaCMS, and Harbour /manage.",
  },
  "./brand-tile": {
    group: "layout",
    title: "Brand Tile & Domain Switcher Helpers",
    summary:
      "Lean-backed origin, href, and cross-domain switcher builders shared across hub and infra.",
  },
  "./code": {
    group: "data",
    title: "CodeBlock",
    summary:
      "Syntax-highlighted code block with copy button and Pierre Highlights token rendering.",
  },
  "./highlight": {
    group: "data",
    title: "Syntax Highlighter",
    summary:
      "Server-safe @pierre/highlights tokenizer producing themed CodeToken arrays.",
  },
  "./rehype-highlight": {
    group: "data",
    title: "Rehype Highlight Plugin",
    summary:
      "Rehype plugin applying @harrhy/ui syntax highlighting to Markdown code fences.",
  },
  "./analytics": {
    group: "data",
    title: "Analytics Dashboard",
    summary:
      "Traffic sparklines, Web Vitals cards, and top-page/referrer tables shared by Infra and TeaCMS.",
  },
  "./icons": {
    group: "data",
    title: "Icon Primitives",
    summary:
      "Consistent inline SVG icons sized and colored with design tokens.",
  },
  "./baseball": {
    group: "data",
    title: "Baseball Scorebook",
    summary: "Domain-specific scorebook cards and stat tables for Sluggers.",
  },
  "./theme": {
    group: "tokens",
    title: "Themes & Tokens",
    summary:
      "CSS variable token system (tokens), composeTheme, densityOverrides, and 8 built-in themes (clean, harbour, garden, graphite, brutalist, dial, jello, sluggers).",
  },
  "./spacing": {
    group: "tokens",
    title: "Spacing Scale",
    summary: "Deterministic space(n) spacing scale helper.",
  },
  "./recipes": {
    group: "tokens",
    title: "Style Recipes",
    summary:
      "Composable Remix css() recipes for buttons, inputs, surfaces, badges, and focus rings.",
  },
  "./styles": {
    group: "tokens",
    title: "Core Styles",
    summary: "Base reset, typography, and design token stylesheet helpers.",
  },
  "./fonts": {
    group: "tokens",
    title: "Self-Hosted Fonts",
    summary:
      "Font-face declarations and asset route helpers for self-hosted typography.",
  },
  "./client": {
    group: "tokens",
    title: "Client Runtime Helpers",
    summary: "Browser hydration boot helpers for @harrhy/ui islands.",
  },
};

function extractExportedSymbols(source: string): string[] {
  const symbols = new Set<string>();
  for (const m of source.matchAll(
    /^export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z0-9_]+)/gm,
  )) {
    symbols.add(m[1]!);
  }
  for (const m of source.matchAll(/^export\s*\{([^}]+)\}/gm)) {
    const body = m[1]!;
    for (const part of body.split(",")) {
      const cleaned = part.trim().replace(/^type\s+/, "");
      if (!cleaned) continue;
      const asMatch = cleaned.match(/\bas\s+([A-Za-z0-9_]+)$/);
      const name = asMatch ? asMatch[1]! : cleaned.split(/\s+/)[0]!;
      if (name && !part.trim().startsWith("type ")) {
        symbols.add(name);
      }
    }
  }
  return [...symbols].toSorted();
}

function extractPropSnippets(source: string): Array<{
  name: string;
  declaration: string;
}> {
  const results: Array<{ name: string; declaration: string }> = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const match = line.match(
      /^export\s+(?:interface|type)\s+([A-Za-z0-9_]*(?:Props|Options|Config|Data|Item|ThemeTokens))\b/,
    );
    if (!match) continue;
    const name = match[1]!;
    const chunk: string[] = [line];
    let depth =
      (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
    let j = i + 1;
    while (j < lines.length && j - i < 28) {
      if (depth <= 0 && (line.includes(";") || line.includes("}"))) break;
      const next = lines[j]!;
      chunk.push(next);
      depth +=
        (next.match(/\{/g)?.length ?? 0) - (next.match(/\}/g)?.length ?? 0);
      if (
        depth <= 0 &&
        (next.trim().endsWith(";") || next.trim().endsWith("}"))
      ) {
        break;
      }
      j++;
    }
    if (chunk.length >= 28) {
      chunk.push("  // ...");
      if (depth > 0) chunk.push("}");
    }
    results.push({ name, declaration: chunk.join("\n") });
    if (results.length >= 5) break;
  }
  return results;
}

function countImports(importSpec: string): number {
  try {
    const out = execFileSync(
      "git",
      [
        "grep",
        "-l",
        "-F",
        `"${importSpec}"`,
        "--",
        "apps/",
        "packages/",
        ":(exclude)packages/ui/",
        ":(exclude)apps/hub/src/views/ui-showcase/",
      ],
      { cwd: repoRoot, encoding: "utf8" },
    ).trim();
    return out ? out.split("\n").length : 0;
  } catch {
    return 0;
  }
}

interface GeneratedEntry {
  readonly id: string;
  readonly subpath: string;
  readonly importPath: string;
  readonly sourcePath: string;
  readonly githubUrl: string;
  readonly group: UiCatalogGroupId;
  readonly title: string;
  readonly summary: string;
  readonly exports: readonly string[];
  readonly propTypes: ReadonlyArray<{
    readonly name: string;
    readonly declaration: string;
  }>;
  readonly usageCount: number;
}

const entries: GeneratedEntry[] = [];

for (const [subpath, relFile] of Object.entries(uiPkg.exports)) {
  if (subpath === ".") continue;
  const meta = SUBPATH_META[subpath];
  if (!meta) continue;
  const sourcePath = `packages/ui/${relFile.replace(/^\.\//, "")}`;
  const fullPath = resolve(repoRoot, sourcePath);
  const source = readFileSync(fullPath, "utf8");
  const importPath = `@harrhy/ui/${subpath.replace(/^\.\//, "")}`;
  entries.push({
    id: subpath.replace(/^\.\//, ""),
    subpath,
    importPath,
    sourcePath,
    githubUrl: `${GITHUB_BLOB_BASE}${sourcePath}`,
    group: meta.group,
    title: meta.title,
    summary: meta.summary,
    exports: extractExportedSymbols(source),
    propTypes: extractPropSnippets(source),
    usageCount: countImports(importPath),
  });
}

const outPath = resolve(
  repoRoot,
  "apps/hub/src/views/ui-showcase/ui-catalog.gen.ts",
);

const output = `// AUTO-GENERATED by scripts/emit-ui-catalog.ts — do not edit by hand.
// Regenerate with: mise run ui (or pnpm run emit:ui)

export type UiCatalogGroupId =
  | "actions"
  | "forms"
  | "overlays"
  | "feedback"
  | "layout"
  | "data"
  | "tokens";

export interface UiCatalogPropType {
  readonly name: string;
  readonly declaration: string;
}

export interface UiCatalogEntry {
  readonly id: string;
  readonly subpath: string;
  readonly importPath: string;
  readonly sourcePath: string;
  readonly githubUrl: string;
  readonly group: UiCatalogGroupId;
  readonly title: string;
  readonly summary: string;
  readonly exports: readonly string[];
  readonly propTypes: readonly UiCatalogPropType[];
  readonly usageCount: number;
}

export const UI_CATALOG: readonly UiCatalogEntry[] = ${JSON.stringify(entries, null, 2)} as const;
`;

writeFileSync(outPath, output);
console.log(
  `Emitted ${entries.length} @harrhy/ui catalog entries -> ${outPath}`,
);
