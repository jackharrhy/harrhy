import {
  COMPONENT_GROUPS,
  SHOWCASE_COMPONENTS,
  SHOWCASE_THEMES,
  type ShowcaseComponentMeta,
  type ShowcaseThemeId,
} from "./fixtures.ts";
import {
  UI_CATALOG,
  type UiCatalogEntry,
  type UiCatalogGroupId,
} from "./ui-catalog.gen.ts";

export function entriesForGroup(
  group: UiCatalogGroupId,
): readonly UiCatalogEntry[] {
  return UI_CATALOG.filter((entry) => entry.group === group);
}

export function entriesForComponent(
  component: ShowcaseComponentMeta,
): readonly UiCatalogEntry[] {
  const byId = new Map(UI_CATALOG.map((entry) => [entry.id, entry]));
  return component.catalogIds
    .map((id) => byId.get(id))
    .filter((entry): entry is UiCatalogEntry => Boolean(entry));
}

export function buildImportSnippet(entry: UiCatalogEntry): string {
  const sample = entry.exports.slice(0, 4);
  if (sample.length === 0) {
    return `import * as ui from "${entry.importPath}";`;
  }
  const suffix = entry.exports.length > sample.length ? ", /* ... */" : "";
  return `import { ${sample.join(", ")}${suffix} } from "${entry.importPath}";`;
}

export function buildCatalogJson(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const themes = (Object.keys(SHOWCASE_THEMES) as ShowcaseThemeId[]).map(
    (id) => {
      const entry = SHOWCASE_THEMES[id];
      return {
        id,
        label: entry.label,
        description: entry.description,
        colorScheme: entry.tokens.colorScheme,
        canvas: entry.tokens.canvas,
        surface: entry.tokens.surface,
        ink: entry.tokens.ink,
        accent: entry.tokens.accent,
        border: entry.tokens.border,
        controlRadius: entry.tokens.controlRadius,
      };
    },
  );

  return {
    name: "@harrhy/ui",
    origin: cleanOrigin,
    llmsTxt: `${cleanOrigin}/llms.txt`,
    themes,
    entries: UI_CATALOG,
  };
}

export function buildUiLlmsTxt(origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const themeIds = Object.keys(SHOWCASE_THEMES) as ShowcaseThemeId[];

  const lines: string[] = [
    "# @harrhy/ui",
    "",
    "> Remix 3 component library and design system used across harrhy.xyz (Silicon Harbour, TeaCMS, Infra, Telemetry, Sluggers).",
    "",
    `- Docs: ${cleanOrigin}/`,
    `- Tokens & Themes: ${cleanOrigin}/tokens`,
    `- Catalog JSON: ${cleanOrigin}/catalog.json`,
    `- Total subpath exports: ${UI_CATALOG.length}`,
    "",
    "## Conventions (Remix 3 + @harrhy/ui)",
    "",
    "- Components are Remix 3 `Handle<Props>` functions returning a render closure `() => <... />`.",
    "- Styling uses Remix `css({...})` passed via `mix={...}` (never React `className` or Tailwind).",
    "- Design tokens come from `tokens` (`@harrhy/ui/theme`), spacing from `space(n)` (`@harrhy/ui/spacing`).",
    "- Compose themes with `composeTheme(baseTheme, densityOverrides.compact)` or `extendTheme(...)`.",
    '- Interactive client islands use `clientEntry("/assets/...#Export", fn)` hydrated via `createIslandRuntime` (`@harrhy/ui/client`).',
    "- Overlay primitives (`dialog`, `popover`, `tooltip`, `menu`, `accordion`, `tabs`, `select`, `toast`) wrap `@remix-run/ui` 0.16.",
    "",
    "## Themes (8 built-in)",
    "",
    ...themeIds.map((id) => {
      const t = SHOWCASE_THEMES[id];
      return `- \`${id}Theme\` (${t.tokens.colorScheme}) — ${t.description} [canvas=${t.tokens.canvas}, surface=${t.tokens.surface}, ink=${t.tokens.ink}, accent=${t.tokens.accent}]`;
    }),
    "",
    "Density overrides: `densityOverrides.standard`, `densityOverrides.compact`.",
    "",
    "## Subpath Exports",
    "",
  ];

  const groupOrder: readonly {
    id: UiCatalogGroupId;
    label: string;
    href: string;
  }[] = [
    ...COMPONENT_GROUPS.map((g) => ({
      id: g.id as UiCatalogGroupId,
      label: g.label,
      href: `${cleanOrigin}/components/${g.id}`,
    })),
    {
      id: "tokens",
      label: "Themes, Tokens & Runtime",
      href: `${cleanOrigin}/tokens`,
    },
  ];

  for (const group of groupOrder) {
    const entries = entriesForGroup(group.id);
    if (entries.length === 0) continue;
    lines.push(`### ${group.label} (${group.href})`);
    lines.push("");
    for (const entry of entries) {
      const exportList =
        entry.exports.length > 0
          ? ` | exports: ${entry.exports.slice(0, 10).join(", ")}${entry.exports.length > 10 ? ", ..." : ""}`
          : "";
      lines.push(
        `- \`${entry.importPath}\` — ${entry.title}: ${entry.summary}${exportList} (used in ${entry.usageCount} files; source: ${entry.githubUrl})`,
      );
    }
    lines.push("");
  }

  lines.push("## Component Pages", "");
  for (const comp of SHOWCASE_COMPONENTS) {
    lines.push(
      `- ${comp.title} (${cleanOrigin}/components/${comp.slug}) — ${comp.summary}`,
    );
  }
  lines.push("");

  return lines.join("\n").trimEnd() + "\n";
}

export function buildRootUiPrompt(origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return [
    "You are building UI with `@harrhy/ui` in a Remix 3 (`remix/component`) TypeScript app.",
    "",
    "Key conventions:",
    "- Write Remix 3 components as `function MyView(handle: Handle<Props>) { return () => ...; }`.",
    "- Style elements with `css({...})` passed to `mix={...}` using `tokens` from `@harrhy/ui/theme` and `space(n)` from `@harrhy/ui/spacing`.",
    "- Apply themes via `<StudioDocument theme={composeTheme(harbourTheme, densityOverrides.compact)}>` (8 themes: clean, harbour, garden, graphite, brutalist, dial, jello, sluggers).",
    "- Use `@harrhy/ui/native` for Button/Field/Input/Table/Badge/Notice/Panel, `@harrhy/ui/studio` for StudioShell/StudioSidebarNav/CollectionToolbar, and `@harrhy/ui/{dialog,popover,tooltip,menu,accordion,tabs,select,toast}` for @remix-run/ui 0.16 primitives.",
    "- Hydrate interactive islands with `clientEntry` + `createIslandRuntime` from `@harrhy/ui/client`.",
    "",
    `Full machine-readable reference: ${cleanOrigin}/llms.txt`,
    `Structured catalog JSON: ${cleanOrigin}/catalog.json`,
  ].join("\n");
}

export function buildGroupPrompt(
  groupId: UiCatalogGroupId,
  entries: readonly UiCatalogEntry[],
  origin: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const pageUrl =
    groupId === "tokens"
      ? `${cleanOrigin}/tokens`
      : `${cleanOrigin}/components/${groupId}`;

  return [
    `Use \`@harrhy/ui\` (${groupId}) in a Remix 3 (\`remix/component\`) app with \`mix={css({...})}\`, \`tokens\`, and \`space()\`.`,
    "",
    `Reference page: ${pageUrl}`,
    `Full llms.txt: ${cleanOrigin}/llms.txt`,
    "",
    "Available subpaths in this group:",
    ...entries.map((entry) => {
      const exportsStr =
        entry.exports.length > 0
          ? ` — exports: ${entry.exports.slice(0, 8).join(", ")}${entry.exports.length > 8 ? ", ..." : ""}`
          : "";
      return `- \`${entry.importPath}\`: ${entry.summary}${exportsStr}`;
    }),
  ].join("\n");
}

export function buildComponentPrompt(
  component: ShowcaseComponentMeta,
  entries: readonly UiCatalogEntry[],
  origin: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const pageUrl = `${cleanOrigin}/components/${component.slug}`;
  const lines = [
    `Use \`${component.title}\` from \`@harrhy/ui\` in a Remix 3 (\`remix/component\`) app.`,
    "",
    `Summary: ${component.summary}`,
    `Component page: ${pageUrl}`,
    `Full llms.txt: ${cleanOrigin}/llms.txt`,
    "",
    "Example usage:",
    "```tsx",
    component.usageSnippet,
    "```",
  ];

  if (entries.length > 0) {
    lines.push("", "Backing subpaths:");
    for (const entry of entries) {
      lines.push(`- \`${entry.importPath}\` (${entry.githubUrl})`);
    }
  }

  return lines.join("\n");
}

export function buildEntryPrompt(
  entry: UiCatalogEntry,
  origin: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const lines = [
    `Use \`${entry.importPath}\` (${entry.title}) from \`@harrhy/ui\` in a Remix 3 (\`remix/component\`) app.`,
    "",
    `Summary: ${entry.summary}`,
    `Import: \`${buildImportSnippet(entry)}\``,
    entry.exports.length > 0 ? `Exports: ${entry.exports.join(", ")}` : null,
    `Source: ${entry.githubUrl}`,
    `Docs: ${cleanOrigin}/llms.txt`,
    "",
    "Style with `mix={css({...})}`, `tokens` (`@harrhy/ui/theme`), and `space()` (`@harrhy/ui/spacing`).",
  ].filter((line): line is string => line !== null);

  if (entry.propTypes.length > 0) {
    lines.push("", "Prop types:", "```ts");
    for (const pt of entry.propTypes) {
      lines.push(pt.declaration, "");
    }
    lines.push("```");
  }

  return lines.join("\n").trimEnd();
}
