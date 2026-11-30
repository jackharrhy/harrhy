type SiteEditorMode = "markdown" | "blocks";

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
  editorMode: SiteEditorMode;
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

export interface PageBlock {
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
    editorMode: "markdown",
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
    editorMode: "blocks",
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
    editorMode: "blocks",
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

export function parseBlocksJson(content: string): PageBlock[] {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((b): b is PageBlock =>
        Boolean(b && typeof b === "object" && "type" in b),
      );
    }
  } catch {
    // Fallback to single text block if plain text
  }
  return content.trim()
    ? [{ id: "b-1", type: "text", text: content.trim() }]
    : [];
}
