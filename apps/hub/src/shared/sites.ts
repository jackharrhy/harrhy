export interface SiteFeatures {
  adornments: boolean;
  riso: boolean;
  sidebarNav: boolean;
  obsidianSync: boolean;
}

export interface SiteKit {
  id: "jack" | "andrew" | "luke";
  name: string;
  domain: string;
  collection: string;
  defaultQuotaBytes: number;
  background: string;
  ink: string;
  accent: string;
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
    domain: "jackharrhy.com",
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
    domain: "andrewgossecomposer.com",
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
    domain: "luke.jackharrhy.dev",
    collection: "site.luke.page",
    defaultQuotaBytes: 250 * 1024 * 1024, // 250 MB
    background: "#0b080f",
    ink: "#f3eff7",
    accent: "#b794f4",
    features: {
      adornments: false,
      riso: false,
      sidebarNav: false,
      obsidianSync: false,
    },
  },
};

const SITE_KIT_LIST: SiteKit[] = [
  SITE_KITS.jack,
  SITE_KITS.andrew,
  SITE_KITS.luke,
];

export function getSiteKit(id: string | undefined): SiteKit {
  if (id === "andrew") return SITE_KITS.andrew;
  if (id === "luke") return SITE_KITS.luke;
  return SITE_KITS.jack;
}

export function getSitesForUser(handle: string): SiteKit[] {
  const short = handle.toLowerCase().split(".")[0] ?? "";
  if (short === "andrew") return [SITE_KITS.andrew];
  if (short === "luke") return [SITE_KITS.luke];
  return SITE_KIT_LIST;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
        if (b.riso || b.type === "riso") lines.push("riso: true");
        lines.push("```");
        parts.push(lines.join("\n"));
      } else if (b.type === "embed") {
        const lines = ["```component", "AudioEmbed"];
        if (b.title) lines.push(`title: ${b.title}`);
        if (b.url) lines.push(`url: ${b.url}`);
        if (b.credit) lines.push(`credit: ${b.credit}`);
        lines.push("```");
        parts.push(lines.join("\n"));
      }
    }
    return parts.join("\n\n");
  } catch {
    return content;
  }
}
