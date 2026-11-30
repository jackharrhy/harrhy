import type { BlogEntryRecord } from "@harrhy/atproto";

export type GardenNote = BlogEntryRecord & {
  uri: string;
  cid: string;
  rkey: string;
  authorHandle?: string;
};

export interface Breadcrumb {
  name: string;
  path?: string;
}

function slugifySegment(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

export function canonicalRouteId(vaultRelativePath: string): string {
  const normalized = vaultRelativePath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/^Garden\//i, "")
    .replace(/\.(md|mdx)$/i, "");
  return normalized.split("/").map(slugifySegment).filter(Boolean).join("/");
}

export function getNoteRouteId(note: GardenNote): string {
  return note.path ? canonicalRouteId(note.path) : note.rkey;
}

export function getNoteUrl(note: GardenNote): string {
  const id = getNoteRouteId(note);
  return id === "home" ? "/" : `/${id}`;
}

export function buildNoteIndex(notes: GardenNote[]) {
  const byRouteId = new Map<string, GardenNote>();
  const byBasename = new Map<string, GardenNote>();

  for (const note of notes) {
    const id = getNoteRouteId(note);
    byRouteId.set(id, note);
    const base = id.split("/").at(-1);
    if (base && !byBasename.has(base)) {
      byBasename.set(base, note);
    }
  }

  return {
    byRouteId,
    resolveLink(rawTarget: string): string {
      const [targetPart, anchorPart] = rawTarget.split("#");
      const id = canonicalRouteId(targetPart ?? "");
      const anchor = anchorPart ? `#${slugifySegment(anchorPart)}` : "";
      if (id === "home") return `/${anchor}`;
      const direct = byRouteId.get(id);
      if (direct) return `${getNoteUrl(direct)}${anchor}`;
      const byBase = byBasename.get(id);
      if (byBase) return `${getNoteUrl(byBase)}${anchor}`;
      return `/${id}${anchor}`;
    },
  };
}

const projectNameMap: Record<string, string> = {
  "quakeless-ii": "Quakeless II",
  narrows: "narrows",
};

export function deslugifyFeedId(routeId: string): string {
  if (routeId.startsWith("devblog/")) {
    const parts = routeId.split("/");
    const project = parts[1] ?? "";
    const niceName =
      projectNameMap[project] ??
      project
        .split("-")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    return `${niceName}: ${parts.slice(2).join("/").replace(/-/g, " ")}`;
  }
  return routeId.replace(/-/g, " ").replace(/^linkblog\//, "");
}

export function getFeedPosts(
  notes: GardenNote[],
  source: string,
): GardenNote[] {
  const pattern =
    source === "devblog"
      ? /^devblog\/[^/]+\/\d{4}\/\d{2}\/\d{2}$/
      : source === "linkblog"
        ? /^linkblog\/\d{4}\/\d{2}\/\d{2}$/
        : /^posts\/[^/]+$/;

  return notes
    .filter((n) => pattern.test(getNoteRouteId(n)))
    .toSorted((a, b) => getNoteRouteId(b).localeCompare(getNoteRouteId(a)));
}

export function getFeedTree(
  notes: GardenNote[],
  source: string,
): Record<string, Record<string, Record<string, GardenNote>>> {
  const items = getFeedPosts(notes, source);
  const tree: Record<string, Record<string, Record<string, GardenNote>>> = {};
  const rx =
    source === "devblog"
      ? /^devblog\/[^/]+\/(\d{4})\/(\d{2})\/(\d{2})$/
      : /^linkblog\/(\d{4})\/(\d{2})\/(\d{2})$/;

  for (const post of items) {
    const match = rx.exec(getNoteRouteId(post));
    if (!match) continue;
    const [, year, month, day] = match;
    if (!year || !month || !day) continue;
    tree[year] ??= {};
    tree[year]![month] ??= {};
    tree[year]![month]![day] = post;
  }
  return tree;
}

export function shouldIncludeTitleInBreadcrumbs(routeId: string): boolean {
  return routeId.startsWith("devblog/") || routeId.startsWith("linkblog/");
}

export function getDisplayName(note: GardenNote): string {
  const id = getNoteRouteId(note);
  if (id === "home") return "Home";
  return id
    .split("/")
    .map((segment) =>
      segment
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
    )
    .join("/");
}

export function getBreadcrumbs(
  note: GardenNote,
  displayName: string,
  allRouteIds: Set<string>,
): Breadcrumb[] {
  const id = getNoteRouteId(note);
  const idSegments = id.split("/");
  const nameSegments = displayName.split("/");
  const includeTitle = shouldIncludeTitleInBreadcrumbs(id);
  const crumbs =
    nameSegments.length > 1
      ? includeTitle
        ? nameSegments
        : nameSegments.slice(0, -1)
      : [];

  return crumbs.map((name, index) => {
    const segIdx = Math.min(index, idSegments.length - 1);
    const path = idSegments
      .slice(0, segIdx + 1)
      .join("/")
      .toLowerCase();
    return {
      name,
      path: allRouteIds.has(path) && path !== id ? `/${path}` : undefined,
    };
  });
}

export function getRenderedTitle(
  note: GardenNote,
  displayName: string,
): string {
  const id = getNoteRouteId(note);
  const segments = displayName.split("/");
  const leaf =
    segments.length > 1 ? segments[segments.length - 1]! : displayName;
  if (shouldIncludeTitleInBreadcrumbs(id) && note.subtitle) {
    return note.subtitle;
  }
  return note.title && note.title !== leaf && !/^\d{2}$/.test(note.title)
    ? note.title
    : leaf;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function renderRssFeed(
  notes: GardenNote[],
  source: "linkblog" | "devblog" | "posts",
  origin: string,
): string {
  const items = getFeedPosts(notes, source).slice(0, 40);
  const label =
    source === "devblog"
      ? "Devblog"
      : source === "linkblog"
        ? "Linkblog"
        : "Posts";

  const xmlItems = items
    .map((item) => {
      const id = getNoteRouteId(item);
      const url = `${origin}${getNoteUrl(item)}`;
      const title =
        source === "posts"
          ? item.title
          : `${deslugifyFeedId(id)}${item.subtitle ? ` — ${item.subtitle}` : ""}`;
      return [
        "    <item>",
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(url)}</link>`,
        `      <guid>${escapeXml(url)}</guid>`,
        `      <pubDate>${new Date(item.createdAt).toUTCString()}</pubDate>`,
        item.subtitle
          ? `      <description>${escapeXml(item.subtitle)}</description>`
          : "",
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${escapeXml(`${label} — Jack Harrhy`)}</title>`,
    `    <link>${escapeXml(`${origin}/${source}`)}</link>`,
    `    <description>${escapeXml(`Jack Harrhy's ${label}`)}</description>`,
    xmlItems,
    "  </channel>",
    "</rss>",
  ].join("\n");
}
