import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { HarrhyAuthConfig } from "../config.ts";
import { wantsJson } from "../format.ts";
import {
  ArtbinHttpClient,
  sanitizeUploadFilename,
  shouldSkipExistingFile,
  slugifySegment,
  type ArtbinFolder,
  type FolderSegmentSpec,
} from "./client.ts";
import type { ArtbinIo } from "./upload.ts";

const SCRAPER_NAMES = [
  "sadgrl",
  "katamari",
  "texturetown",
  "early-web-graphics",
  "thejang",
] as const;

type ScraperName = (typeof SCRAPER_NAMES)[number];
type ScraperTarget = ScraperName | "all";

export interface ScrapeCliOptions {
  target: ScraperTarget;
  dryRun: boolean;
  limit?: number;
  force: boolean;
  concurrency: number;
  json: boolean;
  help: boolean;
}

interface ScraperFileItem {
  filename: string;
  download: () => Promise<Uint8Array>;
}

interface ScraperCategoryNode {
  name: string;
  slug: string;
  description?: string;
  files: ScraperFileItem[];
  children?: ScraperCategoryNode[];
}

export interface ScraperPlan {
  scraper: ScraperName;
  parentSlug: string;
  parentName: string;
  parentDescription: string;
  source: string;
  defaultConcurrency: number;
  categories: ScraperCategoryNode[];
  warnings: string[];
}

export interface ScrapeRunSummary {
  scraper: ScraperName;
  rootFolder: string;
  dryRun: boolean;
  discovered: number;
  uploaded: number;
  skipped: number;
  failed: number;
  warnings: string[];
  errors: Array<{ path: string; error: string }>;
}

const SCRAPE_USAGE = `Usage: harrhy artbin scrape <site|all> [options]

Idempotently scrape and upload remote asset collections into Artbin.

Sites:
  sadgrl               Sadgrl Tiled Backgrounds -> sadgrl-tiled-backgrounds/
  katamari             Katamari Object Library  -> katamari-object-library/
  texturetown          TextureTown              -> texturetown/
  early-web-graphics   Museum of Early Web Graphics -> museum-of-early-web-graphics/
  thejang              Texture Station (TheJang) -> thejang/
  all                  Run all 5 scrapers in sequence

Options:
  --dry-run            Discover assets and report what would be uploaded vs skipped
  --limit <n>          Limit number of discovered assets processed per scraper
  --force              Re-download and re-upload even if path or SHA-256 already exists
  --concurrency <n>    Parallel downloads/uploads (default: 4; early-web-graphics is paced at 1)
  --json               Output machine-readable JSON summary
  -h, --help           Show help
`;

export function parseScrapeArgs(
  argv: readonly string[],
): ScrapeCliOptions | { error: string } {
  try {
    const parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        "dry-run": { type: "boolean", default: false },
        limit: { type: "string", short: "l" },
        force: { type: "boolean", default: false },
        concurrency: { type: "string", short: "c", default: "4" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      return {
        target: "all",
        dryRun: false,
        force: false,
        concurrency: 4,
        json: false,
        help: true,
      };
    }

    const rawTarget = parsed.positionals[0]?.trim().toLowerCase() ?? "";
    if (!rawTarget) {
      return {
        error: `Missing <site> argument (${SCRAPER_NAMES.join("|")}|all).`,
      };
    }
    if (
      rawTarget !== "all" &&
      !(SCRAPER_NAMES as readonly string[]).includes(rawTarget)
    ) {
      return {
        error: `Unknown scraper "${rawTarget}". Expected one of: ${SCRAPER_NAMES.join(", ")}, all.`,
      };
    }

    let limit: number | undefined;
    if (parsed.values.limit !== undefined) {
      const n = Number.parseInt(parsed.values.limit, 10);
      if (!Number.isInteger(n) || n < 1) {
        return { error: "--limit must be a positive integer." };
      }
      limit = n;
    }

    const concurrency = Number.parseInt(parsed.values.concurrency ?? "4", 10);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
      return { error: "--concurrency must be an integer between 1 and 16." };
    }

    return {
      target: rawTarget as ScraperTarget,
      dryRun: parsed.values["dry-run"],
      limit,
      force: parsed.values.force,
      concurrency,
      json: parsed.values.json,
      help: false,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function downloadUrl(
  url: string,
  fetchImpl: typeof fetch = fetch,
  headers?: Record<string, string>,
): Promise<Uint8Array> {
  const res = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    throw new Error(
      `Failed to download ${url}: ${res.status} ${res.statusText}`,
    );
  }
  return new Uint8Array(await res.arrayBuffer());
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&nbsp;", " ");
}

function parseHtmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrText)) !== null) {
    const name = match[1]!.toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeHtmlEntities(val);
  }
  return attrs;
}

// ============================================================================
// 1. Sadgrl Tiled Backgrounds
// ============================================================================

const SADGRL_PAGE_URL =
  "https://sadgrlonline.github.io/archived-sadgrl.online/webmastery/downloads/tiledbgs.html";

const SADGRL_CATEGORIES = [
  { name: "Reds", slug: "reds" },
  { name: "Yellows & Oranges", slug: "yellows-oranges" },
  { name: "Greens", slug: "greens" },
  { name: "Blues", slug: "blues" },
  { name: "Purples", slug: "purples" },
  { name: "Pinks", slug: "pinks" },
  { name: "Blacks", slug: "blacks" },
  { name: "Grays", slug: "grays" },
  { name: "Whites", slug: "whites" },
  { name: "Transparents", slug: "transparents" },
] as const;

export function parseSadgrlHtml(html: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const categoryPattern =
    /<strong>([^<]+)<\/strong>\s*<br\s*\/?>\s*<br\s*\/?>([\s\S]*?)(?=<br\s*\/?>\s*<br\s*\/?>\s*<strong>|<\/div>|$)/gi;

  let match: RegExpExecArray | null;
  while ((match = categoryPattern.exec(html)) !== null) {
    const categoryName = decodeHtmlEntities(match[1]!).trim();
    const imageSection = match[2]!;
    const category = SADGRL_CATEGORIES.find(
      (c) => c.name.toLowerCase() === categoryName.toLowerCase(),
    );
    if (!category) continue;

    const imgPattern =
      /src=["'](https:\/\/sadhost\.neocities\.org\/images\/tiles\/[^"']+)["']/gi;
    const images: string[] = [];
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgPattern.exec(imageSection)) !== null) {
      const url = imgMatch[1]!;
      if (!images.includes(url)) {
        images.push(url);
      }
    }
    if (images.length > 0) {
      result.set(category.slug, images);
    }
  }
  return result;
}

async function discoverSadgrl(fetchImpl: typeof fetch): Promise<ScraperPlan> {
  const res = await fetchImpl(SADGRL_PAGE_URL, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(
      `Failed to fetch Sadgrl page: ${res.status} ${res.statusText}`,
    );
  }
  const html = await res.text();
  const imagesByCategory = parseSadgrlHtml(html);

  const categories: ScraperCategoryNode[] = SADGRL_CATEGORIES.filter((def) =>
    imagesByCategory.has(def.slug),
  ).map((def) => ({
    name: def.name,
    slug: def.slug,
    description: `${def.name} tiled backgrounds`,
    files: (imagesByCategory.get(def.slug) ?? []).map((url) => ({
      filename: url.split("/").pop() || "tile.gif",
      download: () => downloadUrl(url, fetchImpl),
    })),
  }));

  return {
    scraper: "sadgrl",
    parentSlug: "sadgrl-tiled-backgrounds",
    parentName: "Sadgrl Tiled Backgrounds",
    parentDescription: "Tiled backgrounds from sadgrl.online archive",
    source: "sadgrl",
    defaultConcurrency: 4,
    categories,
    warnings: [],
  };
}

// ============================================================================
// 2. Katamari Object Library
// ============================================================================

const KATAMARI_LIBRARY_URL = "https://katamari.andrew-boylan.com/";
const KATAMARI_ASSET_URL =
  "https://pub-13a5286ea5b347fbb60687b5ebb02b5a.r2.dev";

const KATAMARI_GAMES = [
  {
    slug: "katamari-damacy",
    name: "Katamari Damacy",
    manifest: "models-v3.json",
    models: "models-v3",
  },
  {
    slug: "we-love-katamari",
    name: "We Love Katamari",
    manifest: "we-love-katamari-models-v8.json",
    models: "we-love-katamari-models-v2",
  },
] as const;

async function discoverKatamari(fetchImpl: typeof fetch): Promise<ScraperPlan> {
  const categories: ScraperCategoryNode[] = [];
  for (const game of KATAMARI_GAMES) {
    const res = await fetchImpl(`${KATAMARI_ASSET_URL}/${game.manifest}`, {
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      throw new Error(`Could not fetch ${game.name} catalog: ${res.status}`);
    }
    const raw = (await res.json()) as unknown;
    if (!Array.isArray(raw)) {
      throw new Error(`Unexpected ${game.name} catalog payload`);
    }

    const filenames = new Set<string>();
    const files: ScraperFileItem[] = [];
    for (const item of raw) {
      if (
        typeof item !== "object" ||
        item === null ||
        typeof (item as Record<string, unknown>).status !== "string" ||
        typeof (item as Record<string, unknown>).file !== "string"
      ) {
        continue;
      }
      const status = (item as { status: string }).status;
      const rawFile = (item as { file: string }).file;
      if (status !== "exported") continue;

      const remoteName = rawFile.replace("..glb", ".glb");
      // eslint-disable-next-line no-control-regex
      if (!remoteName.endsWith(".glb") || /[/\\\x00-\x1f]/.test(remoteName)) {
        throw new Error(`Invalid ${game.name} model filename: ${rawFile}`);
      }
      const filename = sanitizeUploadFilename(remoteName);
      if (filenames.has(filename)) continue;
      filenames.add(filename);

      files.push({
        filename,
        download: () =>
          downloadUrl(
            `${KATAMARI_ASSET_URL}/${game.models}/${encodeURIComponent(remoteName)}`,
            fetchImpl,
          ),
      });
    }

    if (files.length === 0) {
      throw new Error(`No exported models in ${game.name} catalog`);
    }

    categories.push({
      name: game.name,
      slug: game.slug,
      description: `${game.name} models from Andrew Boylan's Katamari Object Library: ${KATAMARI_LIBRARY_URL}${game.name === "We Love Katamari" ? "we-love-katamari" : ""}`,
      files,
    });
  }

  return {
    scraper: "katamari",
    parentSlug: "katamari-object-library",
    parentName: "Katamari Object Library",
    parentDescription: `Textured models from Katamari Damacy and We Love Katamari, collected by Andrew Boylan: ${KATAMARI_LIBRARY_URL}`,
    source: "katamari",
    defaultConcurrency: 4,
    categories,
    warnings: [],
  };
}

// ============================================================================
// 3. TextureTown
// ============================================================================

const TEXTURETOWN_MANIFEST_URL = "https://textures.neocities.org/manifest.json";

interface TextureTownManifest {
  info: {
    base_url: string;
    textures_folder: string;
  };
  catalogue: Array<{
    name: string;
    niceName: string;
    files: string[];
  }>;
}

async function discoverTextureTown(
  fetchImpl: typeof fetch,
): Promise<ScraperPlan> {
  const res = await fetchImpl(TEXTURETOWN_MANIFEST_URL, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(
      `Failed to fetch TextureTown manifest: ${res.status} ${res.statusText}`,
    );
  }
  const manifest = (await res.json()) as TextureTownManifest;
  const { base_url, textures_folder } = manifest.info;

  const categories: ScraperCategoryNode[] = manifest.catalogue.map((cat) => ({
    name: cat.niceName,
    slug: slugifySegment(cat.name),
    description: `${cat.niceName} textures from TextureTown`,
    files: cat.files.map((fileName) => ({
      filename: fileName,
      download: () =>
        downloadUrl(
          `${base_url}/${textures_folder}/${cat.name}/${fileName}`,
          fetchImpl,
        ),
    })),
  }));

  return {
    scraper: "texturetown",
    parentSlug: "texturetown",
    parentName: "TextureTown",
    parentDescription: "Textures imported from textures.neocities.org",
    source: "texturetown",
    defaultConcurrency: 4,
    categories,
    warnings: [],
  };
}

// ============================================================================
// 4. Museum of Early Web Graphics (zero-cheerio HTML parser)
// ============================================================================

const MUSEUM_BASE_URL = "https://andybaga.neocities.org/museum/";
const MUSEUM_SECTIONS = [
  { slug: "clipart", name: "Clip Art" },
  { slug: "gifs", name: "GIFs" },
  { slug: "bars", name: "Bars" },
  { slug: "backgrounds", name: "Backgrounds" },
] as const;

class MuseumRequestError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`Museum request failed (${status}): ${url}`);
    this.status = status;
  }
}

function resolveMuseumAssetUrl(value: string, pageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(value, pageUrl);
  } catch {
    return null;
  }
  const allowed =
    (url.hostname === "andybaga.wordpress.com" &&
      url.pathname.startsWith("/wp-content/uploads/")) ||
    url.hostname === "andybaga.neocities.org";
  if (
    !allowed ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !/\.(gif|png|jpe?g|webp)$/i.test(url.pathname)
  ) {
    return null;
  }
  url.hash = "";
  return url.href;
}

export function parseMuseumGalleries(
  html: string,
  section: string,
): Array<{ slug: string; name: string; url: string }> {
  const galleries = new Map<
    string,
    { slug: string; name: string; url: string }
  >();
  const museumOrigin = new URL(MUSEUM_BASE_URL).origin;
  const pathPattern = new RegExp(
    `^/museum/${section}/([a-z0-9_-]+)(?:\\.html)?$`,
  );

  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    const attrs = parseHtmlAttributes(match[1]!);
    const href = attrs.href;
    if (!href) continue;

    let url: URL;
    try {
      url = new URL(href, `${MUSEUM_BASE_URL}${section}`);
    } catch {
      continue;
    }
    const pathMatch = url.pathname.match(pathPattern);
    if (url.origin !== museumOrigin || !pathMatch) continue;

    const slug = pathMatch[1]!;
    const rawText = decodeHtmlEntities(match[2]!.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    const name = rawText || slug;
    if (/adult/i.test(slug) || /\badult\b/i.test(name)) continue;

    galleries.set(slug, {
      slug,
      name,
      url: `${MUSEUM_BASE_URL}${section}/${slug}`,
    });
  }

  if (galleries.size === 0) {
    throw new Error(`No museum galleries found in ${section}`);
  }
  return [...galleries.values()];
}

export function parseMuseumImages(
  html: string,
  pageUrl: string,
  bars = false,
): string[] {
  const urls = new Set<string>();
  const tagRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;

  let anchorDepth = 0;
  let seenAnimatedAnchor = !bars;
  const tableStack: Array<{ isGalleryGrid: boolean }> = [];

  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    if (!match[2]) continue; // comment
    const isClosing = match[1] === "/";
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] ?? "";
    const selfClosing = rawAttrs.trimEnd().endsWith("/");

    if (tag === "a") {
      if (isClosing) {
        anchorDepth = Math.max(0, anchorDepth - 1);
      } else {
        const attrs = parseHtmlAttributes(rawAttrs);
        if (bars && attrs.name?.toLowerCase() === "animated") {
          seenAnimatedAnchor = true;
        }
        if (!selfClosing) {
          anchorDepth += 1;
        }
      }
      continue;
    }

    if (tag === "table") {
      if (isClosing) {
        tableStack.pop();
      } else if (!selfClosing) {
        const attrs = parseHtmlAttributes(rawAttrs);
        const widthNum = Number(attrs.width);
        const isGalleryGrid =
          attrs.border === "0" &&
          Boolean(attrs.width) &&
          Number.isFinite(widthNum) &&
          widthNum >= 600;
        tableStack.push({ isGalleryGrid });
      }
      continue;
    }

    if (tag === "img" && !isClosing) {
      if (anchorDepth > 0) continue;
      if (bars) {
        if (!seenAnimatedAnchor) continue;
      } else {
        const currentTable = tableStack[tableStack.length - 1];
        if (!currentTable?.isGalleryGrid) continue;
      }

      const attrs = parseHtmlAttributes(rawAttrs);
      if (!attrs.src) continue;
      const resolved = resolveMuseumAssetUrl(attrs.src, pageUrl);
      if (
        resolved &&
        !(bars && basename(new URL(resolved).pathname) === "elegantbarbl2.gif")
      ) {
        urls.add(resolved);
      }
    }
  }

  if (bars && !seenAnimatedAnchor) {
    throw new Error("Museum bars section was not found");
  }
  if (urls.size === 0) {
    throw new Error(`No museum images found in ${pageUrl}`);
  }
  return [...urls];
}

function buildMuseumCategory(
  name: string,
  slug: string,
  url: string,
  images: string[],
  pacedRequest: (targetUrl: string) => Promise<Response>,
): ScraperCategoryNode {
  return {
    name,
    slug,
    description: `${name}, curated by Andy Baga for the Museum of Early Web Graphics. Source: ${url}`,
    files: images.map((imageUrl) => {
      const original = sanitizeUploadFilename(
        decodeURIComponent(basename(new URL(imageUrl).pathname)),
      );
      const extension = extname(original);
      const id = createHash("sha256")
        .update(imageUrl)
        .digest("hex")
        .slice(0, 12);
      const stem = extension ? original.slice(0, -extension.length) : original;
      return {
        filename: `${stem.slice(0, 160)}-${id}${extension}`,
        download: async () =>
          new Uint8Array(await (await pacedRequest(imageUrl)).arrayBuffer()),
      };
    }),
  };
}

async function discoverEarlyWebGraphics(
  fetchImpl: typeof fetch,
  paceMs = 200,
): Promise<ScraperPlan> {
  async function pacedRequest(url: string): Promise<Response> {
    if (paceMs > 0) await sleep(paceMs);
    const res = await fetchImpl(url, {
      headers: {
        "user-agent": "Artbin (+https://github.com/jackharrhy/harrhy)",
      },
      signal: AbortSignal.timeout(120_000),
      redirect: "error",
    });
    if (!res.ok) throw new MuseumRequestError(res.status, url);
    return res;
  }

  const categories: ScraperCategoryNode[] = [];
  const warnings: string[] = [];

  for (const section of MUSEUM_SECTIONS) {
    const url = `${MUSEUM_BASE_URL}${section.slug}`;
    const html = await (await pacedRequest(url)).text();
    const group = buildMuseumCategory(
      section.name,
      section.slug,
      url,
      section.slug === "bars" ? parseMuseumImages(html, url, true) : [],
      pacedRequest,
    );

    if (section.slug !== "bars") {
      group.children = [];
      for (const gallery of parseMuseumGalleries(html, section.slug)) {
        let pageHtml: string;
        try {
          pageHtml = await (await pacedRequest(gallery.url)).text();
        } catch (err) {
          if (!(err instanceof MuseumRequestError) || err.status !== 404) {
            throw err;
          }
          warnings.push(err.message);
          continue;
        }
        group.children.push(
          buildMuseumCategory(
            gallery.name,
            gallery.slug,
            gallery.url,
            parseMuseumImages(pageHtml, gallery.url),
            pacedRequest,
          ),
        );
      }
      if (group.children.length === 0) {
        throw new Error(`No available museum galleries in ${section.name}`);
      }
    }

    categories.push(group);
  }

  return {
    scraper: "early-web-graphics",
    parentSlug: "museum-of-early-web-graphics",
    parentName: "Museum of Early Web Graphics",
    parentDescription: `Early-web clip art, animated GIFs, bars, and backgrounds collected and curated by Andy Baga. Original artists retain their rights; no blanket reuse licence is claimed. Source: ${MUSEUM_BASE_URL}main`,
    source: "early-web-graphics",
    defaultConcurrency: 1,
    categories,
    warnings,
  };
}

// ============================================================================
// 5. Texture Station (TheJang)
// ============================================================================

const THEJANG_BASE_URL = "https://thejang.com/textures";

const THEJANG_CATEGORIES = [
  { page: "backgrounds_blue.htm", name: "Blue (Dark)", slug: "blue-dark" },
  { page: "backgrounds_lt_blue.htm", name: "Blue (Light)", slug: "blue-light" },
  { page: "backgrounds_cyan.htm", name: "Cyan", slug: "cyan" },
  { page: "backgrounds_dk_gray.htm", name: "Gray (Dark)", slug: "gray-dark" },
  { page: "backgrounds_lt_gray.htm", name: "Gray (Light)", slug: "gray-light" },
  { page: "backgrounds_green.htm", name: "Green", slug: "green" },
  { page: "backgrounds_purple.htm", name: "Purples", slug: "purples" },
  {
    page: "backgrounds_red_yellow.htm",
    name: "Reds & Yellows",
    slug: "reds-yellows",
  },
  { page: "backgrounds_brown.htm", name: "Browns & Tans", slug: "browns-tans" },
  {
    page: "backgrounds_multicolor.htm",
    name: "MultiColor",
    slug: "multicolor",
  },
  {
    page: "backgrounds_miscrock.htm",
    name: "Stones & Rocks",
    slug: "stones-rocks",
  },
  { page: "backgrounds_wood.htm", name: "Wood", slug: "wood" },
  { page: "backgrounds_other.htm", name: "Other", slug: "other" },
] as const;

export function parseThejangHtml(html: string): string[] {
  const images: string[] = [];
  const imgRegex = /src=["'](i2\/Texture_[^"']+\.(?:jpg|gif))["']/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(html)) !== null) {
    const filename = match[1]!.replace(/^i2\//i, "");
    if (!images.includes(filename)) {
      images.push(filename);
    }
  }
  return images;
}

async function discoverThejang(fetchImpl: typeof fetch): Promise<ScraperPlan> {
  const categories: ScraperCategoryNode[] = [];
  const warnings: string[] = [];

  for (const def of THEJANG_CATEGORIES) {
    const url = `${THEJANG_BASE_URL}/${def.page}`;
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const html = await res.text();
      const textures = parseThejangHtml(html);
      categories.push({
        name: def.name,
        slug: def.slug,
        description: `${def.name} textures from Texture Station`,
        files: textures.map((filename) => ({
          filename,
          download: () =>
            downloadUrl(`${THEJANG_BASE_URL}/i2/${filename}`, fetchImpl),
        })),
      });
    } catch (err) {
      warnings.push(
        `Failed to fetch ${url}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    scraper: "thejang",
    parentSlug: "thejang",
    parentName: "TheJang",
    parentDescription:
      "Textures imported from thejang.com/textures (Texture Station)",
    source: "thejang",
    defaultConcurrency: 4,
    categories,
    warnings,
  };
}

// ============================================================================
// Shared Execution Engine
// ============================================================================

async function discoverScraperPlan(
  scraper: ScraperName,
  fetchImpl: typeof fetch,
): Promise<ScraperPlan> {
  switch (scraper) {
    case "sadgrl":
      return discoverSadgrl(fetchImpl);
    case "katamari":
      return discoverKatamari(fetchImpl);
    case "texturetown":
      return discoverTextureTown(fetchImpl);
    case "early-web-graphics":
      return discoverEarlyWebGraphics(fetchImpl);
    case "thejang":
      return discoverThejang(fetchImpl);
  }
}

interface PlannedAssetTask {
  folder: ArtbinFolder;
  file: ScraperFileItem;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const count = Math.min(concurrency, Math.max(items.length, 1));
  const workers = Array.from({ length: count }, async () => {
    while (index < items.length) {
      const current = items[index]!;
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(workers);
}

export async function executeScraperPlan(
  plan: ScraperPlan,
  client: ArtbinHttpClient,
  options: {
    dryRun: boolean;
    force: boolean;
    limit?: number;
    concurrency: number;
    jsonMode: boolean;
    io: ArtbinIo;
  },
): Promise<ScrapeRunSummary> {
  const rootSegment: FolderSegmentSpec = {
    slug: plan.parentSlug,
    name: plan.parentName,
    description: plan.parentDescription,
  };
  const rootFolder = await client.ensureFolderSegments([rootSegment], {
    dryRun: options.dryRun,
  });
  const existing = await client.listExistingFiles(rootFolder.id);

  const tasks: PlannedAssetTask[] = [];

  async function collectCategory(
    node: ScraperCategoryNode,
    ancestors: FolderSegmentSpec[],
  ): Promise<void> {
    const chain: FolderSegmentSpec[] = [
      ...ancestors,
      {
        slug: node.slug,
        name: node.name,
        description: node.description ?? null,
      },
    ];
    const folder = await client.ensureFolderSegments(chain, {
      dryRun: options.dryRun,
    });
    for (const file of node.files) {
      tasks.push({ folder, file });
    }
    if (node.children) {
      for (const child of node.children) {
        await collectCategory(child, chain);
      }
    }
  }

  for (const cat of plan.categories) {
    await collectCategory(cat, [rootSegment]);
  }

  const effectiveTasks =
    options.limit !== undefined ? tasks.slice(0, options.limit) : tasks;
  const effectiveConcurrency =
    plan.defaultConcurrency === 1 ? 1 : options.concurrency;

  const summary: ScrapeRunSummary = {
    scraper: plan.scraper,
    rootFolder: rootFolder.slug,
    dryRun: options.dryRun,
    discovered: effectiveTasks.length,
    uploaded: 0,
    skipped: 0,
    failed: 0,
    warnings: [...plan.warnings],
    errors: [],
  };

  if (!options.jsonMode) {
    const modeTag = options.dryRun ? " [dry-run]" : "";
    options.io.stdout(
      `[${plan.scraper}] Processing ${effectiveTasks.length} asset(s) into ${rootFolder.slug}${modeTag}...\n`,
    );
  }

  await runWithConcurrency(
    effectiveTasks,
    effectiveConcurrency,
    async (task) => {
      const safeName = sanitizeUploadFilename(task.file.filename);
      const expectedPath = `${task.folder.slug}/${safeName}`;

      // Fast path-based skip before downloading remote bytes
      const preCheck = shouldSkipExistingFile(
        existing,
        expectedPath,
        undefined,
        options.force,
      );
      if (preCheck.skip) {
        summary.skipped += 1;
        return;
      }

      if (options.dryRun) {
        existing.paths.add(expectedPath);
        summary.uploaded += 1;
        if (!options.jsonMode) {
          options.io.stdout(`  would upload: ${expectedPath}\n`);
        }
        return;
      }

      try {
        const bytes = await task.file.download();
        const outcome = await client.uploadFile({
          folder: task.folder,
          filename: safeName,
          bytes,
          source: plan.source,
          existing,
          force: options.force,
          dryRun: false,
        });
        if (outcome.status === "skipped") {
          summary.skipped += 1;
        } else {
          summary.uploaded += 1;
          if (!options.jsonMode) {
            options.io.stdout(`  uploaded: ${outcome.path}\n`);
          }
        }
      } catch (err) {
        summary.failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        summary.errors.push({ path: expectedPath, error: message });
        if (!options.jsonMode) {
          options.io.stderr(`  failed: ${expectedPath}: ${message}\n`);
        }
      }
    },
  );

  if (!options.jsonMode) {
    const verb = options.dryRun ? "would upload" : "uploaded";
    options.io.stdout(
      `[${plan.scraper}] Done (${rootFolder.slug}): ${summary.uploaded} ${verb}, ${summary.skipped} skipped, ${summary.failed} failed.\n`,
    );
  }

  return summary;
}

export async function runArtbinScrape(
  argv: readonly string[],
  ctx: {
    cfg?: HarrhyAuthConfig;
    io: ArtbinIo;
    client?: ArtbinHttpClient;
    fetchImpl?: typeof fetch;
  },
): Promise<number> {
  const parsed = parseScrapeArgs(argv);
  if ("error" in parsed) {
    ctx.io.stderr(`${parsed.error}\n\n${SCRAPE_USAGE}`);
    return 2;
  }
  if (parsed.help) {
    ctx.io.stdout(SCRAPE_USAGE);
    return 0;
  }

  const client = ctx.client ?? new ArtbinHttpClient({ cfg: ctx.cfg });
  if (!client.hasToken()) {
    ctx.io.stderr("Not signed in. Run `harrhy login`.\n");
    return 3;
  }

  const fetchImpl = ctx.fetchImpl ?? fetch;
  const targets: readonly ScraperName[] =
    parsed.target === "all" ? SCRAPER_NAMES : [parsed.target];

  const jsonMode = wantsJson(parsed.json);
  const results: ScrapeRunSummary[] = [];
  let hadFailure = false;

  for (const name of targets) {
    try {
      const plan = await discoverScraperPlan(name, fetchImpl);
      const summary = await executeScraperPlan(plan, client, {
        dryRun: parsed.dryRun,
        force: parsed.force,
        limit: parsed.limit,
        concurrency: parsed.concurrency,
        jsonMode,
        io: ctx.io,
      });
      results.push(summary);
      if (summary.failed > 0) hadFailure = true;
    } catch (err) {
      hadFailure = true;
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        scraper: name,
        rootFolder: name,
        dryRun: parsed.dryRun,
        discovered: 0,
        uploaded: 0,
        skipped: 0,
        failed: 1,
        warnings: [],
        errors: [{ path: name, error: message }],
      });
      if (!jsonMode) {
        ctx.io.stderr(`[${name}] Scraper error: ${message}\n`);
      }
    }
  }

  if (jsonMode) {
    ctx.io.stdout(
      `${JSON.stringify(targets.length === 1 ? results[0] : { results }, null, 2)}\n`,
    );
  }

  return hadFailure ? 1 : 0;
}
