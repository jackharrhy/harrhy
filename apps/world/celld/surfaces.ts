import {
  isValidSurfaceId,
  isValidSurfaceMediaId,
  parseSurfaceOrigin,
  resolveRefBoardId,
} from "../shared/surface-config.ts";
import type {
  FourmCard,
  FourmPage,
  FourmRecentPost,
  FourmSurfacePayload,
  FourmThread,
  RefSurfaceItem,
  RefSurfacePayload,
  SlideEntry,
  SlideKind,
  SlidePosition,
  SlidesSurfacePayload,
} from "../shared/surfaces.ts";

export interface SurfacesEnv {
  HARRHY_WORLD_4ORM_ORIGIN?: string;
  HARRHY_WORLD_REF_ORIGIN?: string;
  HARRHY_WORLD_REF_BOARD_ID?: string;
  HARRHY_WORLD_REF_TOKEN?: string;
  HARRHY_WORLD_SLIDES_ORIGIN?: string;
  HARRHY_WORLD_DEV_SURFACES?: string;
}

function isDevSurfacesEnabled(env: SurfacesEnv): boolean {
  return env.HARRHY_WORLD_DEV_SURFACES === "1";
}

function devFourmPayload(
  origin: string,
  fetchedAt: number,
): FourmSurfacePayload {
  return {
    ok: true,
    configured: true,
    status: "ok",
    origin,
    cards: [
      {
        username: "jack",
        headline: "Pool hall & worldview",
        excerpt: "Building BSP rooms, cue physics, and diegetic wall surfaces.",
        accentColor: "#e8a848",
        borderStyle: "solid",
        profileUrl: `${origin}/u/jack`,
      },
      {
        username: "moss",
        headline: "House cue bot",
        excerpt: "Always down for an 8-ball rack on Moss Table.",
        accentColor: "#63b384",
        borderStyle: "solid",
        profileUrl: `${origin}/u/moss`,
      },
      {
        username: "clank",
        headline: "Local dev preview",
        excerpt:
          "Sample 4orm member cards wired via HARRHY_WORLD_DEV_SURFACES=1.",
        accentColor: "#78a6e8",
        borderStyle: "solid",
        profileUrl: `${origin}/u/clank`,
      },
    ],
    pages: [
      {
        title: "Consolidation Roadmap",
        username: "jack",
        slug: "consolidation-roadmap",
        url: `${origin}/u/jack/page/consolidation-roadmap`,
        publishedAt: "Local Dev",
      },
      {
        title: "Hellforge BSP Notes",
        username: "jack",
        slug: "hellforge-bsp-notes",
        url: `${origin}/u/jack/page/hellforge-bsp-notes`,
        publishedAt: "Local Dev",
      },
      {
        title: "8-Ball Table Physics",
        username: "moss",
        slug: "8ball-table-physics",
        url: `${origin}/u/moss/page/8ball-table-physics`,
        publishedAt: "Local Dev",
      },
    ],
    threads: [
      {
        id: "hall-layout",
        title: "Pool Hall layout & street door polish",
        authorUsername: "jack",
        authorDisplayName: "Jack",
        replyCount: 14,
        isPinned: true,
        url: `${origin}/forum/hall-layout`,
      },
      {
        id: "radio-jukebox",
        title: "Diegetic jukebox track requests",
        authorUsername: "moss",
        authorDisplayName: "Moss",
        replyCount: 7,
        isPinned: false,
        url: `${origin}/forum/radio-jukebox`,
      },
      {
        id: "bsp-movement",
        title: "Source-esque movement across all rooms",
        authorUsername: "jack",
        authorDisplayName: "Jack",
        replyCount: 9,
        isPinned: false,
        url: `${origin}/forum/bsp-movement`,
      },
    ],
    recentPosts: [
      {
        id: "p1",
        threadId: "hall-layout",
        threadTitle: "Pool Hall layout & street door polish",
        authorUsername: "jack",
        excerpt:
          "Moved the street door flush with the south wall and stripped the HUD.",
        url: `${origin}/forum/hall-layout#post-p1`,
      },
      {
        id: "p2",
        threadId: "radio-jukebox",
        threadTitle: "Diegetic jukebox track requests",
        authorUsername: "moss",
        excerpt:
          "Radio lives in the west-wall jukebox now — walk up or press E.",
        url: `${origin}/forum/radio-jukebox#post-p2`,
      },
    ],
    fetchedAt,
  };
}

function devRefPayload(boardId: string, fetchedAt: number): RefSurfacePayload {
  return {
    ok: true,
    configured: true,
    status: "ok",
    boardId,
    sequence: 3,
    items: [
      {
        id: "ref-hall-wood",
        assetId: "hall-trim-wood",
        filename: "hall-trim-wood.webp",
        x: 40,
        y: 30,
        width: 320,
        height: 220,
        rotation: -2,
        z: 1,
        mediaUrl: "/textures/hall-trim-wood.webp",
        link: {
          url: "https://harrhy.xyz",
          title: "Hall Walnut Trim",
          siteName: "harrhy.xyz",
        },
      },
      {
        id: "ref-billboard",
        assetId: "player-billboard",
        filename: "player-billboard.png",
        x: 400,
        y: 50,
        width: 280,
        height: 240,
        rotation: 2,
        z: 2,
        mediaUrl: "/billboard/player-billboard.png",
        link: {
          url: "https://world.harrhy.xyz",
          title: "Player Sprite Atlas",
          siteName: "world.harrhy.xyz",
        },
      },
    ],
    fetchedAt,
  };
}

function devSlidesPosition(nowMs: number): SlidePosition {
  const index = Math.floor(nowMs / 10_000) % 3;
  return {
    scope: "local-dev",
    cursor: index,
    position: index,
    slideId: `dev-slide-${index + 1}`,
    alternate: false,
    revision: 1,
  };
}

function devSlidesPayload(nowMs: number): SlidesSurfacePayload {
  return {
    ok: true,
    configured: true,
    status: "ok",
    position: devSlidesPosition(nowMs),
    slides: [
      {
        id: "dev-slide-1",
        kind: "poster",
        title: "world.harrhy.xyz",
        body: "Pool Hall · Burger Street · Systems Garden — local dev deck active.",
        mediaUrl: null,
        x: 10,
        y: 18,
        width: 80,
      },
      {
        id: "dev-slide-2",
        kind: "text",
        title: "Diegetic Spaces",
        body: "Walk through doors between rooms. Use the west-wall jukebox for synced Radio.",
        mediaUrl: null,
        x: 10,
        y: 18,
        width: 80,
      },
      {
        id: "dev-slide-3",
        kind: "text",
        title: "Next: Unified BSP Rooms",
        body: "Bringing Systems Garden onto the Worldview BSP renderer with shared Box3D props.",
        mediaUrl: null,
        x: 10,
        y: 18,
        width: 80,
      },
    ],
    fetchedAt: nowMs,
  };
}

const CACHE_TTL_MS = 15_000;
const MAX_SURFACE_JSON_BYTES = 1024 * 1024;
const MAX_SURFACE_TEXT_BYTES = 1024 * 1024;
const MAX_REF_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_SLIDES_MEDIA_BYTES = 16 * 1024 * 1024;

const ALLOWED_REF_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const ALLOWED_SLIDES_MEDIA_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
]);

const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

let cachedFourm: {
  origin: string;
  expiresAt: number;
  payload: FourmSurfacePayload;
} | null = null;

export function clearSurfacesCache(): void {
  cachedFourm = null;
}

function decodeUriSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&amp;/g, "&");
}

function stripHtmlMarkup(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ");
}

export function stripHtmlToText(input: unknown, maxLength = 220): string {
  if (typeof input !== "string") return "";
  const decoded = stripHtmlMarkup(decodeHtmlEntities(stripHtmlMarkup(input)))
    .replace(/<\/?script\b[^>]*>?/gi, " ")
    .replace(/<\/?style\b[^>]*>?/gi, " ")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (decoded.length <= maxLength) return decoded;
  return `${decoded.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function safeOriginLink(raw: unknown, origin: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const resolved = trimmed.startsWith("/")
    ? URL.parse(trimmed, origin)
    : URL.parse(trimmed);
  if (!resolved || resolved.origin !== origin) return null;
  return resolved.href;
}

function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parsed = URL.parse(raw.trim());
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return null;
  return parsed.href;
}

function sanitizeColor(raw: unknown, fallback = "#d99b43"): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(
    trimmed,
  )
    ? trimmed
    : fallback;
}

export function parseFourmRssPages(
  xml: string,
  origin: string,
  limit = 12,
): FourmPage[] {
  const pages: FourmPage[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && pages.length < limit) {
    const block = match[1] ?? "";
    const titleRaw = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1];
    const linkRaw = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1];
    const pubDateRaw = /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(
      block,
    )?.[1];
    if (!linkRaw) continue;
    const linkText = decodeHtmlEntities(
      linkRaw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"),
    ).trim();
    const safeUrl = safeOriginLink(linkText, origin);
    if (!safeUrl) continue;
    const parsedUrl = new URL(safeUrl);
    const pageMatch = /^\/u\/([^/]+)\/page\/(.+)$/.exec(parsedUrl.pathname);
    if (!pageMatch) continue;
    const username = decodeUriSegment(pageMatch[1]!);
    const slug = decodeUriSegment(pageMatch[2]!);
    if (!username || !slug) continue;
    const titleText = stripHtmlToText(
      (titleRaw ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"),
      120,
    );
    pages.push({
      title: titleText || slug,
      username,
      slug,
      url: safeUrl,
      publishedAt: pubDateRaw ? stripHtmlToText(pubDateRaw, 64) : null,
    });
  }
  return pages;
}

export function normalizeFourmPayload(options: {
  origin: string;
  homeData: unknown;
  forumData: unknown;
  feedXml: string | null;
  fetchedAt?: number;
}): FourmSurfacePayload {
  const { origin, homeData, forumData, feedXml } = options;
  const fetchedAt = options.fetchedAt ?? Date.now();
  const home =
    homeData && typeof homeData === "object"
      ? (homeData as Record<string, unknown>)
      : {};
  const forum =
    forumData && typeof forumData === "object"
      ? (forumData as Record<string, unknown>)
      : {};

  const rawCards = Array.isArray(home.cards) ? home.cards : [];
  const cards: FourmCard[] = [];
  for (const raw of rawCards.slice(0, 12)) {
    if (!raw || typeof raw !== "object") continue;
    const card = raw as Record<string, unknown>;
    const username = stripHtmlToText(card.username, 48);
    if (!username) continue;
    const profileUrl =
      safeOriginLink(`/u/${encodeURIComponent(username)}`, origin) ?? origin;
    cards.push({
      username,
      headline: stripHtmlToText(card.headline, 90),
      excerpt: stripHtmlToText(card.rendered_content ?? card.content, 180),
      accentColor: sanitizeColor(card.accent_color),
      borderStyle: stripHtmlToText(card.border_style, 24) || "solid",
      profileUrl,
    });
  }

  const rawRecent = Array.isArray(home.recent_forum_posts)
    ? home.recent_forum_posts
    : [];
  const recentPosts: FourmRecentPost[] = [];
  for (const raw of rawRecent.slice(0, 6)) {
    if (!raw || typeof raw !== "object") continue;
    const post = raw as Record<string, unknown>;
    const id = String(post.id ?? "").trim();
    const threadId = String(post.thread_id ?? "").trim();
    if (!id || !threadId) continue;
    const url =
      safeOriginLink(
        `/forum/${encodeURIComponent(threadId)}#post-${encodeURIComponent(id)}`,
        origin,
      ) ?? `${origin}/forum`;
    recentPosts.push({
      id,
      threadId,
      threadTitle: stripHtmlToText(post.thread_title, 96) || "Thread",
      authorUsername: stripHtmlToText(post.author_username, 48) || "member",
      excerpt: stripHtmlToText(post.rendered_content ?? post.content, 160),
      url,
    });
  }

  const rawThreads = Array.isArray(forum.threads) ? forum.threads : [];
  const threads: FourmThread[] = [];
  for (const raw of rawThreads.slice(0, 8)) {
    if (!raw || typeof raw !== "object") continue;
    const thread = raw as Record<string, unknown>;
    const id = String(thread.id ?? "").trim();
    if (!id) continue;
    const url =
      safeOriginLink(`/forum/${encodeURIComponent(id)}`, origin) ??
      `${origin}/forum`;
    threads.push({
      id,
      title: stripHtmlToText(thread.title, 96) || "Untitled thread",
      authorUsername: stripHtmlToText(thread.author_username, 48) || "member",
      authorDisplayName: stripHtmlToText(thread.author_display_name, 64),
      replyCount:
        typeof thread.reply_count === "number" &&
        Number.isFinite(thread.reply_count)
          ? thread.reply_count
          : 0,
      isPinned: Boolean(thread.is_pinned),
      url,
    });
  }

  const pages = feedXml ? parseFourmRssPages(feedXml, origin, 12) : [];
  return {
    ok: true,
    configured: true,
    status: "ok",
    origin,
    cards,
    pages,
    threads,
    recentPosts,
    fetchedAt,
  };
}

function clampFinite(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeRefSnapshot(options: {
  boardId: string;
  snapshot: unknown;
  fetchedAt?: number;
}): RefSurfacePayload | null {
  const { boardId, snapshot } = options;
  if (!snapshot || typeof snapshot !== "object") return null;
  const obj = snapshot as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return null;
  const sequence = Math.max(
    0,
    Math.trunc(clampFinite(obj.sequence, 0, 0, Number.MAX_SAFE_INTEGER)),
  );

  const items: RefSurfaceItem[] = [];
  for (const raw of obj.items.slice(0, 64)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 128) : "";
    const assetId = typeof item.assetId === "string" ? item.assetId : "";
    if (!id || !isValidSurfaceId(assetId)) continue;
    const linkObj =
      item.link && typeof item.link === "object"
        ? (item.link as Record<string, unknown>)
        : null;
    const safeLinkUrl = linkObj ? safeExternalUrl(linkObj.url) : null;
    items.push({
      id,
      assetId,
      filename: stripHtmlToText(item.filename, 120) || assetId,
      x: clampFinite(item.x, 0, -100_000, 100_000),
      y: clampFinite(item.y, 0, -100_000, 100_000),
      width: clampFinite(item.width, 200, 16, 100_000),
      height: clampFinite(item.height, 200, 16, 100_000),
      rotation: clampFinite(item.rotation, 0, -3600, 3600),
      z: Math.trunc(clampFinite(item.z, 0, -100_000, 100_000)),
      mediaUrl: `/surfaces/ref/media/${encodeURIComponent(boardId)}/${encodeURIComponent(assetId)}`,
      ...(safeLinkUrl
        ? {
            link: {
              url: safeLinkUrl,
              title: stripHtmlToText(linkObj?.title, 120),
              siteName: stripHtmlToText(linkObj?.siteName, 64),
            },
          }
        : {}),
    });
  }

  return {
    ok: true,
    configured: true,
    status: "ok",
    boardId,
    sequence,
    items,
    fetchedAt: options.fetchedAt ?? Date.now(),
  };
}

function parseSlideKind(classAttr: string): SlideKind {
  const tokens = classAttr.split(/\s+/);
  if (tokens.includes("cover") || tokens.includes("poster")) return "poster";
  if (tokens.includes("stretch")) return "stretch";
  if (tokens.includes("image")) return "image";
  if (tokens.includes("video")) return "video";
  if (tokens.includes("windows")) return "windows";
  return "text";
}

function parseMediaIdFromAttr(attr: string | undefined): string | null {
  if (!attr) return null;
  const decoded = decodeHtmlEntities(attr).trim();
  const match = /^\/media\/([^/?#]+)$/.exec(decoded);
  if (!match) return null;
  const id = decodeUriSegment(match[1]!);
  return id && isValidSurfaceMediaId(id) ? id : null;
}

export function parseSlidesDeckHtml(html: string): SlideEntry[] {
  const slides: SlideEntry[] = [];
  const sectionRegex =
    /<section\b([^>]*\bclass=["'][^"']*\bslide\b[^"']*["'][^>]*)>([\s\S]*?)<\/section>/gi;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = sectionRegex.exec(html)) !== null && slides.length < 100) {
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";
    const classMatch = /\bclass=["']([^"']*)["']/i.exec(attrs);
    const idMatch = /\bdata-slide-id=["']([^"']*)["']/i.exec(attrs);
    const kind = parseSlideKind(classMatch?.[1] ?? "");
    const id = (idMatch?.[1]?.trim() || `slide-${index}`).slice(0, 128);
    const headingMatch = /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/i.exec(inner);
    const title = stripHtmlToText(headingMatch?.[1] ?? "", 140);

    const bodyTag =
      kind === "windows"
        ? /<pre\b[^>]*>([\s\S]*?)<\/pre>/i.exec(inner)
        : /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(inner);
    const body = stripHtmlToText(bodyTag?.[1] ?? "", 360);

    const mediaTag = /<(?:img|video)\b([^>]*)>/i.exec(inner);
    const mediaAttrs = mediaTag?.[1] ?? "";
    const srcMatch = /\bsrc=["']([^"']*)["']/i.exec(mediaAttrs);
    const styleMatch = /\bstyle=["']([^"']*)["']/i.exec(mediaAttrs);
    const mediaId = parseMediaIdFromAttr(srcMatch?.[1]);

    let x = 10;
    let y = 18;
    let width = 80;
    if (styleMatch?.[1]) {
      const style = styleMatch[1];
      const leftVal = /left\s*:\s*([0-9.]+)%/i.exec(style)?.[1];
      const topVal = /top\s*:\s*([0-9.]+)%/i.exec(style)?.[1];
      const widthVal = /width\s*:\s*([0-9.]+)%/i.exec(style)?.[1];
      if (leftVal && Number.isFinite(Number(leftVal)))
        x = clampFinite(Number(leftVal), 10, -1000, 1000);
      if (topVal && Number.isFinite(Number(topVal)))
        y = clampFinite(Number(topVal), 18, -1000, 1000);
      if (widthVal && Number.isFinite(Number(widthVal)))
        width = clampFinite(Number(widthVal), 80, 1, 1000);
    }

    slides.push({
      id,
      kind,
      title: title || `Slide ${index + 1}`,
      body,
      mediaUrl: mediaId
        ? `/surfaces/slides/media/${encodeURIComponent(mediaId)}`
        : null,
      x,
      y,
      width,
    });
    index++;
  }
  return slides;
}

function normalizeSlidePosition(raw: unknown): SlidePosition | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.position !== "number" || !Number.isFinite(obj.position))
    return null;
  const rawSlideId =
    typeof obj.slideId === "string" ? obj.slideId.trim().slice(0, 128) : "";
  return {
    scope: stripHtmlToText(obj.scope, 128) || "default",
    cursor: Math.trunc(clampFinite(obj.cursor, 0, 0, Number.MAX_SAFE_INTEGER)),
    position: Math.trunc(clampFinite(obj.position, 0, 0, 10_000)),
    slideId: rawSlideId || null,
    alternate: Boolean(obj.alternate),
    revision: Math.trunc(
      clampFinite(obj.revision, 0, 0, Number.MAX_SAFE_INTEGER),
    ),
  };
}

export function normalizeSlidesPayload(options: {
  position: unknown;
  deckBody: unknown;
  fetchedAt?: number;
}): SlidesSurfacePayload | null {
  const position = normalizeSlidePosition(options.position);
  let slides: SlideEntry[] = [];
  if (typeof options.deckBody === "string") {
    const trimmed = options.deckBody.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as { slides?: unknown[] };
        if (Array.isArray(parsed.slides)) {
          slides = normalizeJsonSlides(parsed.slides);
        }
      } catch {
        slides = parseSlidesDeckHtml(options.deckBody);
      }
    } else {
      slides = parseSlidesDeckHtml(options.deckBody);
    }
  } else if (
    options.deckBody &&
    typeof options.deckBody === "object" &&
    Array.isArray((options.deckBody as { slides?: unknown[] }).slides)
  ) {
    slides = normalizeJsonSlides(
      (options.deckBody as { slides: unknown[] }).slides,
    );
  }
  if (!position && slides.length === 0) return null;
  return {
    ok: true,
    configured: true,
    status: "ok",
    position,
    slides,
    fetchedAt: options.fetchedAt ?? Date.now(),
  };
}

function normalizeJsonSlides(rawSlides: unknown[]): SlideEntry[] {
  const result: SlideEntry[] = [];
  rawSlides.slice(0, 100).forEach((raw, index) => {
    if (!raw || typeof raw !== "object") return;
    const s = raw as Record<string, unknown>;
    const rawKind = typeof s.kind === "string" ? s.kind : "text";
    const kind: SlideKind =
      rawKind === "poster" ||
      rawKind === "stretch" ||
      rawKind === "image" ||
      rawKind === "video" ||
      rawKind === "windows"
        ? rawKind
        : "text";
    const mediaRaw =
      typeof s.media === "string"
        ? s.media
        : typeof s.mediaUrl === "string"
          ? s.mediaUrl
          : undefined;
    const mediaId = mediaRaw
      ? (parseMediaIdFromAttr(mediaRaw) ??
        (isValidSurfaceMediaId(mediaRaw) ? mediaRaw : null))
      : null;
    const rawId = typeof s.id === "string" ? s.id.trim().slice(0, 128) : "";
    result.push({
      id: rawId || `slide-${index}`,
      kind,
      title: stripHtmlToText(s.title, 140) || `Slide ${index + 1}`,
      body: stripHtmlToText(s.body, 360),
      mediaUrl: mediaId
        ? `/surfaces/slides/media/${encodeURIComponent(mediaId)}`
        : null,
      x: clampFinite(s.x, 10, -1000, 1000),
      y: clampFinite(s.y, 18, -1000, 1000),
      width: clampFinite(s.width, 80, 1, 1000),
    });
  });
  return result;
}

function jsonResponse(body: unknown, head: boolean, status = 200): Response {
  return new Response(head ? null : JSON.stringify(body), {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

const textEncoder = new TextEncoder();

function isValidFourmFeedXml(xml: string): boolean {
  const trimmed = xml.trim();
  return (
    (/<rss\b/i.test(trimmed) && /<\/rss>/i.test(trimmed)) ||
    (/<feed\b/i.test(trimmed) && /<\/feed>/i.test(trimmed))
  );
}

function shouldBypassSurfaceCache(request: Request, url: URL): boolean {
  const cacheControl = (
    request.headers.get("Cache-Control") ?? ""
  ).toLowerCase();
  const pragma = (request.headers.get("Pragma") ?? "").toLowerCase();
  return (
    url.searchParams.get("refresh") === "1" ||
    cacheControl.includes("no-cache") ||
    pragma.includes("no-cache")
  );
}

function createBoundedMediaStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let totalBytes = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            reader.releaseLock();
            controller.close();
            return;
          }
          if (!value || value.byteLength === 0) continue;
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
            controller.error(
              new Error("Upstream media payload exceeded size limit"),
            );
            return;
          }
          controller.enqueue(value);
          return;
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // Ignore if already released.
        }
        controller.error(error);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // Ignore if already released.
      }
    },
  });
}

function parseContentLengthHeader(headers: Headers): number | null {
  const rawLength = headers.get("Content-Length");
  if (rawLength === null) return null;
  const trimmed = rawLength.trim();
  if (!/^\d+$/.test(trimmed)) return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

async function readResponseTextBounded(
  response: Response,
  maxBytes: number,
): Promise<string | null> {
  const rawLength = response.headers.get("Content-Length");
  if (rawLength !== null) {
    const declared = Number(rawLength.trim());
    if (Number.isFinite(declared) && declared > maxBytes) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
  }
  if (!response.body) {
    const text = await response.text();
    return textEncoder.encode(text).byteLength <= maxBytes ? text : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

async function fetchJsonSafe(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  try {
    const response = await fetchImpl(url, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, status: response.status, data: null };
    }
    const text = await readResponseTextBounded(
      response,
      MAX_SURFACE_JSON_BYTES,
    );
    if (text === null) {
      return { ok: false, status: response.status, data: null };
    }
    try {
      const data = JSON.parse(text) as unknown;
      return { ok: data !== null, status: response.status, data };
    } catch {
      return { ok: false, status: response.status, data: null };
    }
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

async function fetchTextSafe(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; text: string | null }> {
  try {
    const response = await fetchImpl(url, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return { ok: false, status: response.status, text: null };
    }
    const text = await readResponseTextBounded(
      response,
      MAX_SURFACE_TEXT_BYTES,
    );
    if (text === null) {
      return { ok: false, status: response.status, text: null };
    }
    return { ok: true, status: response.status, text };
  } catch {
    return { ok: false, status: 0, text: null };
  }
}

export async function handleSurfacesRequest(
  request: Request,
  env: SurfacesEnv,
  options?: { fetchImpl?: typeof fetch; now?: () => number },
): Promise<Response> {
  const method = request.method;
  const head = method === "HEAD";
  if (method !== "GET" && !head) {
    return new Response(null, { status: 405, headers: BASE_HEADERS });
  }
  const fetchImpl = options?.fetchImpl ?? fetch;
  const now = options?.now ?? Date.now;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === "/surfaces/4orm") {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_4ORM_ORIGIN);
    if (!origin) {
      if (isDevSurfacesEnabled(env)) {
        return jsonResponse(devFourmPayload(url.origin, now()), head);
      }
      return jsonResponse(
        {
          ok: false,
          configured: false,
          status: "unconfigured",
          origin: null,
          cards: [],
          pages: [],
          threads: [],
          recentPosts: [],
          fetchedAt: now(),
        } satisfies FourmSurfacePayload,
        head,
      );
    }

    const bypassCache = shouldBypassSurfaceCache(request, url);
    if (
      !bypassCache &&
      cachedFourm &&
      cachedFourm.origin === origin &&
      cachedFourm.expiresAt > now()
    ) {
      return jsonResponse(cachedFourm.payload, head);
    }

    const [homeRes, forumRes, feedRes] = await Promise.all([
      fetchJsonSafe(
        fetchImpl,
        `${origin}/`,
        { Accept: "application/json" },
        2500,
      ),
      fetchJsonSafe(
        fetchImpl,
        `${origin}/forum`,
        { Accept: "application/json" },
        2500,
      ),
      fetchTextSafe(
        fetchImpl,
        `${origin}/feed.xml`,
        { Accept: "application/rss+xml, application/xml, text/xml" },
        2500,
      ),
    ]);

    const validFeed =
      feedRes.ok && feedRes.text !== null && isValidFourmFeedXml(feedRes.text);
    if (!homeRes.ok && !forumRes.ok && !validFeed) {
      if (cachedFourm?.origin === origin) cachedFourm = null;
      return jsonResponse(
        {
          ok: false,
          configured: true,
          status: "offline",
          origin,
          cards: [],
          pages: [],
          threads: [],
          recentPosts: [],
          fetchedAt: now(),
        } satisfies FourmSurfacePayload,
        head,
      );
    }

    const payload = normalizeFourmPayload({
      origin,
      homeData: homeRes.data,
      forumData: forumRes.data,
      feedXml: validFeed ? feedRes.text : null,
      fetchedAt: now(),
    });
    cachedFourm = {
      origin,
      expiresAt: now() + CACHE_TTL_MS,
      payload,
    };
    return jsonResponse(payload, head);
  }

  if (pathname === "/surfaces/ref") {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_REF_ORIGIN);
    const boardId = resolveRefBoardId(env.HARRHY_WORLD_REF_BOARD_ID);
    if (!origin) {
      if (isDevSurfacesEnabled(env)) {
        return jsonResponse(devRefPayload(boardId, now()), head);
      }
      return jsonResponse(
        {
          ok: false,
          configured: false,
          status: "unconfigured",
          boardId,
          sequence: 0,
          items: [],
          fetchedAt: now(),
        } satisfies RefSurfacePayload,
        head,
      );
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (env.HARRHY_WORLD_REF_TOKEN) {
      headers.Authorization = `Bearer ${env.HARRHY_WORLD_REF_TOKEN}`;
    }

    const res = await fetchJsonSafe(
      fetchImpl,
      `${origin}/api/boards/${encodeURIComponent(boardId)}/snapshot`,
      headers,
      2500,
    );
    if (res.status === 401 || res.status === 403) {
      return jsonResponse(
        {
          ok: false,
          configured: true,
          status: "unauthorized",
          boardId,
          sequence: 0,
          items: [],
          fetchedAt: now(),
        } satisfies RefSurfacePayload,
        head,
      );
    }
    const normalized = res.ok
      ? normalizeRefSnapshot({
          boardId,
          snapshot: res.data,
          fetchedAt: now(),
        })
      : null;
    if (!normalized) {
      return jsonResponse(
        {
          ok: false,
          configured: true,
          status: "offline",
          boardId,
          sequence: 0,
          items: [],
          fetchedAt: now(),
        } satisfies RefSurfacePayload,
        head,
      );
    }
    return jsonResponse(normalized, head);
  }

  const refMediaMatch = /^\/surfaces\/ref\/media\/([^/]+)\/([^/]+)$/.exec(
    pathname,
  );
  if (refMediaMatch) {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_REF_ORIGIN);
    if (!origin)
      return new Response(null, { status: 404, headers: BASE_HEADERS });
    const boardId = decodeUriSegment(refMediaMatch[1]!);
    const assetId = decodeUriSegment(refMediaMatch[2]!);
    const configuredBoardId = resolveRefBoardId(env.HARRHY_WORLD_REF_BOARD_ID);
    if (
      !boardId ||
      !assetId ||
      !isValidSurfaceId(boardId) ||
      !isValidSurfaceId(assetId) ||
      boardId !== configuredBoardId
    ) {
      return new Response(null, { status: 404, headers: BASE_HEADERS });
    }
    const headers: Record<string, string> = {};
    if (env.HARRHY_WORLD_REF_TOKEN) {
      headers.Authorization = `Bearer ${env.HARRHY_WORLD_REF_TOKEN}`;
    }
    try {
      const upstream = await fetchImpl(
        `${origin}/media/${encodeURIComponent(boardId)}/${encodeURIComponent(assetId)}`,
        {
          method: head ? "HEAD" : "GET",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!upstream.ok) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, {
          status: upstream.status === 404 ? 404 : 502,
          headers: BASE_HEADERS,
        });
      }
      const contentType = (upstream.headers.get("Content-Type") ?? "")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (!ALLOWED_REF_IMAGE_TYPES.has(contentType)) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status: 502, headers: BASE_HEADERS });
      }
      const declaredLength = parseContentLengthHeader(upstream.headers);
      if (
        declaredLength !== null &&
        (!Number.isFinite(declaredLength) ||
          declaredLength > MAX_REF_MEDIA_BYTES)
      ) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status: 502, headers: BASE_HEADERS });
      }
      const outHeaders = new Headers(BASE_HEADERS);
      outHeaders.set("Content-Type", contentType);
      const lengthHeader = upstream.headers.get("Content-Length");
      if (lengthHeader) outHeaders.set("Content-Length", lengthHeader);
      const etag = upstream.headers.get("ETag");
      if (etag) outHeaders.set("ETag", etag);
      if (head) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status: 200, headers: outHeaders });
      }
      return new Response(
        upstream.body
          ? createBoundedMediaStream(upstream.body, MAX_REF_MEDIA_BYTES)
          : null,
        {
          status: 200,
          headers: outHeaders,
        },
      );
    } catch {
      return new Response(null, { status: 502, headers: BASE_HEADERS });
    }
  }

  if (pathname === "/surfaces/slides") {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_SLIDES_ORIGIN);
    if (!origin) {
      if (isDevSurfacesEnabled(env)) {
        return jsonResponse(devSlidesPayload(now()), head);
      }
      return jsonResponse(
        {
          ok: false,
          configured: false,
          status: "unconfigured",
          position: null,
          slides: [],
          fetchedAt: now(),
        } satisfies SlidesSurfacePayload,
        head,
      );
    }

    const [posRes, deckRes] = await Promise.all([
      fetchJsonSafe(
        fetchImpl,
        `${origin}/position`,
        { Accept: "application/json" },
        2500,
      ),
      fetchTextSafe(
        fetchImpl,
        `${origin}/`,
        { Accept: "text/html, application/json" },
        2500,
      ),
    ]);

    const normalized =
      posRes.ok || deckRes.ok
        ? normalizeSlidesPayload({
            position: posRes.data,
            deckBody: deckRes.text ?? "",
            fetchedAt: now(),
          })
        : null;

    if (!normalized) {
      return jsonResponse(
        {
          ok: false,
          configured: true,
          status: "offline",
          position: null,
          slides: [],
          fetchedAt: now(),
        } satisfies SlidesSurfacePayload,
        head,
      );
    }
    return jsonResponse(normalized, head);
  }

  if (pathname === "/surfaces/slides/position") {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_SLIDES_ORIGIN);
    if (!origin) {
      if (isDevSurfacesEnabled(env)) {
        return jsonResponse(
          {
            ok: true,
            configured: true,
            status: "ok",
            position: devSlidesPosition(now()),
          },
          head,
        );
      }
      return jsonResponse(
        {
          ok: false,
          configured: false,
          status: "unconfigured",
          position: null,
        },
        head,
      );
    }
    const posRes = await fetchJsonSafe(
      fetchImpl,
      `${origin}/position`,
      { Accept: "application/json" },
      2000,
    );
    const position = posRes.ok ? normalizeSlidePosition(posRes.data) : null;
    if (!position) {
      return jsonResponse(
        {
          ok: false,
          configured: true,
          status: "offline",
          position: null,
        },
        head,
      );
    }
    return jsonResponse(
      {
        ok: true,
        configured: true,
        status: "ok",
        position,
      },
      head,
    );
  }

  const slidesMediaMatch = /^\/surfaces\/slides\/media\/([^/]+)$/.exec(
    pathname,
  );
  if (slidesMediaMatch) {
    const origin = parseSurfaceOrigin(env.HARRHY_WORLD_SLIDES_ORIGIN);
    if (!origin)
      return new Response(null, { status: 404, headers: BASE_HEADERS });
    const mediaId = decodeUriSegment(slidesMediaMatch[1]!);
    if (!mediaId || !isValidSurfaceMediaId(mediaId)) {
      return new Response(null, { status: 404, headers: BASE_HEADERS });
    }
    const headers: Record<string, string> = {};
    const range = request.headers.get("Range");
    if (range) headers.Range = range;
    try {
      const upstream = await fetchImpl(
        `${origin}/media/${encodeURIComponent(mediaId)}`,
        {
          method: head ? "HEAD" : "GET",
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!upstream.ok) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, {
          status: upstream.status === 404 ? 404 : 502,
          headers: BASE_HEADERS,
        });
      }
      const contentType = (upstream.headers.get("Content-Type") ?? "")
        .split(";")[0]!
        .trim()
        .toLowerCase();
      if (!ALLOWED_SLIDES_MEDIA_TYPES.has(contentType)) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status: 502, headers: BASE_HEADERS });
      }
      const declaredLength = parseContentLengthHeader(upstream.headers);
      if (
        declaredLength !== null &&
        (!Number.isFinite(declaredLength) ||
          declaredLength > MAX_SLIDES_MEDIA_BYTES)
      ) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status: 502, headers: BASE_HEADERS });
      }
      const outHeaders = new Headers(BASE_HEADERS);
      outHeaders.set("Content-Type", contentType);
      for (const name of [
        "Content-Length",
        "Content-Range",
        "Accept-Ranges",
        "ETag",
      ]) {
        const val = upstream.headers.get(name);
        if (val) outHeaders.set(name, val);
      }
      const status = upstream.status === 206 ? 206 : 200;
      if (head) {
        void upstream.body?.cancel().catch(() => {});
        return new Response(null, { status, headers: outHeaders });
      }
      return new Response(
        upstream.body
          ? createBoundedMediaStream(upstream.body, MAX_SLIDES_MEDIA_BYTES)
          : null,
        {
          status,
          headers: outHeaders,
        },
      );
    } catch {
      return new Response(null, { status: 502, headers: BASE_HEADERS });
    }
  }

  return new Response(null, { status: 404, headers: BASE_HEADERS });
}
