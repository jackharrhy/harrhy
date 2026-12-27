import { parseHttpUrl } from "@harrhy/orbit/std";
import { BASE_DOMAIN, SITE_BRANDS, type SiteBrandId } from "@harrhy/spec/brand";

function canonicalSiteDomain(brandId: SiteBrandId): string {
  const brand = SITE_BRANDS[brandId];
  if (brand.customDomain) return brand.customDomain;
  return brand.subdomain ? `${brand.subdomain}.${BASE_DOMAIN}` : BASE_DOMAIN;
}

export interface SiteFeatures {
  adornments: boolean;
  riso: boolean;
  sidebarNav: boolean;
  obsidianSync: boolean;
}

export const KNOWN_SITE_IDS = [
  "jack",
  "andrew",
  "luke",
  "steve",
  "rotund",
  "camera",
] as const;
export type HubSiteId = (typeof KNOWN_SITE_IDS)[number];

export function parseHubSiteId(raw: string | undefined): HubSiteId | null {
  if (
    raw === "jack" ||
    raw === "andrew" ||
    raw === "luke" ||
    raw === "steve" ||
    raw === "rotund" ||
    raw === "camera"
  ) {
    return raw;
  }
  return null;
}

export interface SiteKit {
  id: HubSiteId;
  name: string;
  domain: string;
  collection: string;
  defaultQuotaBytes: number;
  background: string;
  ink: string;
  accent: string;
  fontStylesheets?: readonly string[];
  features: SiteFeatures;
}

interface ImageAdornmentLayer {
  src: string;
  style?: string;
}

interface PageBlock {
  id: string;
  type: "heading" | "text" | "html" | "image" | "embed" | "riso" | "divider";
  text?: string;
  html?: string;
  level?: number;
  src?: string;
  alt?: string;
  caption?: string;
  width?: number;
  style?: string;
  imgStyle?: string;
  adornment?: "" | "tape" | "frame" | "stamp" | "polaroid";
  adornments?: ImageAdornmentLayer[];
  riso?: boolean;
  url?: string;
  title?: string;
  credit?: string;
  height?: number;
}

export interface SiteChrome {
  siteTitle?: string;
  portraitUrl?: string;
  homeBackgroundUrl?: string;
  categories?: Array<{
    title: string;
    backgroundImageUrl?: string;
    items: Array<{ text: string; slug: string }>;
  }>;
  socialLinks?: Array<{ service: string; url: string; iconUrl?: string }>;
  footerEmail?: string;
}

const SITE_KITS: Record<SiteKit["id"], SiteKit> = {
  jack: {
    id: "jack",
    name: "Jack Harrhy",
    domain: canonicalSiteDomain("hub:jack"),
    collection: "com.whtwnd.blog.entry",
    defaultQuotaBytes: 500 * 1024 * 1024, // 500 MB
    background: "#fffcf0",
    ink: "#100f0f",
    accent: "#ea580c",
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: true,
    },
  },
  andrew: {
    id: "andrew",
    name: "Andrew Gosse Composer",
    domain: canonicalSiteDomain("hub:andrew"),
    collection: "site.andrew.page",
    defaultQuotaBytes: 250 * 1024 * 1024, // 250 MB
    background: "#f2f2f2",
    ink: "#232329",
    accent: "#494566",
    features: {
      adornments: true,
      riso: true,
      sidebarNav: true,
      obsidianSync: false,
    },
  },
  luke: {
    id: "luke",
    name: "Luke Blackmore",
    domain: canonicalSiteDomain("hub:luke"),
    collection: "site.luke.page",
    defaultQuotaBytes: 250 * 1024 * 1024, // 250 MB
    background: "#0b080f",
    ink: "#f3eff7",
    accent: "#b794f4",
    fontStylesheets: [
      "https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400..600;1,400..600&display=swap",
    ],
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: false,
    },
  },
  steve: {
    id: "steve",
    name: "letters to steve",
    domain: canonicalSiteDomain("hub:steve"),
    collection: "site.steve.page",
    defaultQuotaBytes: 250 * 1024 * 1024, // 250 MB
    background: "#f7f7f5",
    ink: "#252525",
    accent: "#2563c7",
    fontStylesheets: [
      "https://fonts.googleapis.com/css2?family=Literata:ital,opsz,wght@0,7..72,400..700;1,7..72,400..700&family=Shantell+Sans:ital,wght@0,400..700;1,400..700&display=swap",
    ],
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: false,
    },
  },
  rotund: {
    id: "rotund",
    name: "rotund.org",
    domain: canonicalSiteDomain("hub:rotund"),
    collection: "site.rotund.page",
    defaultQuotaBytes: 100 * 1024 * 1024, // 100 MB
    background: "#ffffff",
    ink: "#171717",
    accent: "#171717",
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: false,
    },
  },
  camera: {
    id: "camera",
    name: "jack.camera",
    domain: canonicalSiteDomain("hub:camera"),
    collection: "site.camera.page",
    defaultQuotaBytes: 2 * 1024 * 1024 * 1024, // 2 GB
    background: "#ffffff",
    ink: "#111111",
    accent: "#111111",
    fontStylesheets: [
      "https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap",
    ],
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: false,
    },
  },
};

export function getSiteKit(id: string | undefined): SiteKit {
  if (id === "andrew") return SITE_KITS.andrew;
  if (id === "luke") return SITE_KITS.luke;
  if (id === "steve") return SITE_KITS.steve;
  if (id === "rotund") return SITE_KITS.rotund;
  if (id === "camera") return SITE_KITS.camera;
  return SITE_KITS.jack;
}

export interface ParsedYouTube {
  id: string;
  start?: number;
  embedUrl: string;
  watchUrl: string;
  thumbnailUrl: string;
}

const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function parseYouTubeStart(raw: string | null): number | undefined {
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n > 0 ? n : undefined;
  }
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(raw.trim());
  if (!m) return undefined;
  const total =
    Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return total > 0 ? total : undefined;
}

export function parseYouTubeInput(raw?: string): ParsedYouTube | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  let id: string | null = null;
  let start: number | undefined;
  if (YT_ID_RE.test(trimmed)) {
    id = trimmed;
  } else {
    const u = parseHttpUrl(trimmed, { defaultHttps: true });
    if (!u) return null;
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      if (seg && YT_ID_RE.test(seg)) id = seg;
    } else if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const v = u.searchParams.get("v");
      if (v && YT_ID_RE.test(v)) {
        id = v;
      } else {
        const segs = u.pathname.split("/").filter(Boolean);
        if (
          segs.length >= 2 &&
          (segs[0] === "embed" ||
            segs[0] === "shorts" ||
            segs[0] === "live" ||
            segs[0] === "v") &&
          YT_ID_RE.test(segs[1])
        ) {
          id = segs[1];
        }
      }
    }
    start =
      parseYouTubeStart(u.searchParams.get("start")) ??
      parseYouTubeStart(u.searchParams.get("t"));
  }
  if (!id) return null;
  const embedParams = start ? `?start=${start}` : "";
  const watchParams = start ? `&t=${start}s` : "";
  return {
    id,
    start,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}${embedParams}`,
    watchUrl: `https://www.youtube.com/watch?v=${id}${watchParams}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

function extractLegacyImageProps(
  style?: string,
  imgStyle?: string,
): {
  rotate?: string;
  borderStyle?: string;
  borderColor?: string;
  borderWidth?: string;
  align?: string;
} {
  const out: {
    rotate?: string;
    borderStyle?: string;
    borderColor?: string;
    borderWidth?: string;
    align?: string;
  } = {};
  const combined = [style ?? "", imgStyle ?? ""].filter(Boolean).join(";");
  const rotMatch = /transform\s*:\s*rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/i.exec(
    combined,
  );
  if (rotMatch) {
    const n = Number(rotMatch[1]);
    if (Number.isFinite(n) && n !== 0) out.rotate = String(n);
  }
  // Prefer imgStyle border over wrapper style border if both exist
  const borderSource = /border\s*:/i.test(imgStyle ?? "")
    ? (imgStyle ?? "")
    : (style ?? "");
  const borderMatch =
    /border\s*:\s*([\d.]+(?:px|rem|em))\s+(solid|dashed|dotted|ridge)\s+([^;]+)/i.exec(
      borderSource,
    );
  if (borderMatch) {
    out.borderWidth = borderMatch[1].trim();
    out.borderStyle = borderMatch[2].toLowerCase();
    out.borderColor = borderMatch[3].trim();
  }
  if (/margin\s*:\s*0\s+auto/i.test(style ?? "")) {
    out.align = "center";
  }
  return out;
}

/**
 * Seamlessly converts legacy JSON PageBlock[] pages into Markdown + ```component
 * fences so all sites edit cleanly in @harrhy/prose without losing existing data.
 */
export function ensureMarkdownContent(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith("[")) return content;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return content;
    const blocks = parsed.filter((b): b is PageBlock =>
      Boolean(b && typeof b === "object" && "type" in b),
    );
    if (blocks.length === 0) return "";
    const parts: string[] = [];
    for (const b of blocks) {
      if (b.type === "heading") {
        const lvl = Math.min(4, Math.max(1, b.level ?? 2));
        parts.push(`${"#".repeat(lvl)} ${b.text ?? ""}`);
      } else if (b.type === "text") {
        if (b.text) parts.push(b.text);
      } else if (b.type === "html") {
        if (b.html) {
          const compact = b.html.trim().replace(/\r?\n\s*/g, " ");
          const pMatch = /^<p(?:\s[^>]*)?>([\s\S]*)<\/p>$/i.exec(compact);
          const hMatch = /^<h([1-4])(?:\s[^>]*)?>([\s\S]*)<\/h\1>$/i.exec(
            compact,
          );
          if (pMatch) {
            parts.push((pMatch[1] ?? "").trim());
          } else if (hMatch) {
            const lvl = Number(hMatch[1] ?? 2);
            parts.push(`${"#".repeat(lvl)} ${(hMatch[2] ?? "").trim()}`);
          } else {
            parts.push(compact);
          }
        }
      } else if (b.type === "divider") {
        parts.push("---");
      } else if (b.type === "image" || b.type === "riso") {
        const lines = ["```component", "RisoImage"];
        if (b.src) lines.push(`src: ${b.src}`);
        if (b.alt) lines.push(`alt: ${b.alt}`);
        if (b.caption) lines.push(`caption: ${b.caption}`);
        if (b.width) lines.push(`width: ${b.width}`);
        if (b.adornment) lines.push(`adornment: ${b.adornment}`);
        if (b.adornments && b.adornments.length > 0) {
          lines.push(`adornments: ${JSON.stringify(b.adornments)}`);
        }
        const legacy = extractLegacyImageProps(b.style, b.imgStyle);
        if (legacy.rotate) lines.push(`rotate: ${legacy.rotate}`);
        if (legacy.borderStyle) {
          lines.push(`borderStyle: ${legacy.borderStyle}`);
        }
        if (legacy.borderColor) {
          lines.push(`borderColor: ${legacy.borderColor}`);
        }
        if (legacy.borderWidth) {
          lines.push(`borderWidth: ${legacy.borderWidth}`);
        }
        if (legacy.align) lines.push(`align: ${legacy.align}`);
        if (b.riso || b.type === "riso") lines.push("riso: true");
        lines.push("```");
        parts.push(lines.join("\n"));
      } else if (b.type === "embed") {
        const yt = parseYouTubeInput(b.url);
        if (yt) {
          const lines = ["```component", "YouTube", `id: ${yt.id}`];
          if (yt.start) lines.push(`start: ${yt.start}`);
          if (
            b.title &&
            b.title.trim().toLowerCase() !== "youtube video player"
          ) {
            lines.push(`title: ${b.title}`);
          }
          if (b.credit) lines.push(`credit: ${b.credit}`);
          lines.push("```");
          parts.push(lines.join("\n"));
        } else {
          const lines = ["```component", "AudioEmbed"];
          if (b.title) lines.push(`title: ${b.title}`);
          if (b.url) lines.push(`url: ${b.url}`);
          if (b.credit) lines.push(`credit: ${b.credit}`);
          lines.push("```");
          parts.push(lines.join("\n"));
        }
      }
    }
    return parts.join("\n\n");
  } catch {
    return content;
  }
}
