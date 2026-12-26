import type { Handle } from "remix/component";

export interface SocialMetaProps {
  readonly title: string;
  readonly description?: string;
  readonly image?: string;
  readonly card?: "summary" | "summary_large_image";
  readonly url?: string;
}

/**
 * Shared OpenGraph + Twitter Card metadata tags for every public Hub layout.
 */
export function SocialMeta(handle: Handle<SocialMetaProps>) {
  return () => {
    const {
      title,
      description,
      image = "/og.png",
      card = "summary",
      url,
    } = handle.props;
    return (
      <>
        {description ? <meta name="description" content={description} /> : null}
        <meta property="og:title" content={title} />
        {description ? (
          <meta property="og:description" content={description} />
        ) : null}
        <meta property="og:type" content="website" />
        {url ? <meta property="og:url" content={url} /> : null}
        {image ? <meta property="og:image" content={image} /> : null}
        <meta name="twitter:card" content={card} />
        <meta name="twitter:title" content={title} />
        {description ? (
          <meta name="twitter:description" content={description} />
        ) : null}
        {image ? <meta name="twitter:image" content={image} /> : null}
      </>
    );
  };
}

const MD_IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const HTML_IMAGE_RE = /<img[^>]+src=["']([^"']+)["']/gi;
const ASSET_SRC_RE =
  /\bsrc=["']((?:\/|https:\/\/)[^"']+\.(?:png|jpe?g|webp|avif|gif)(?:\?[^"']*)?)["']/gi;

function findImagesInContent(content: string): string[] {
  const found: string[] = [];
  const trimmed = content.trim();
  // TeaCMS standalone sites store structured PageBlock[] JSON (image / riso blocks).
  if (trimmed.startsWith("[")) {
    try {
      const blocks = JSON.parse(trimmed) as unknown;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (
            block &&
            typeof block === "object" &&
            "src" in block &&
            typeof (block as { src?: unknown }).src === "string"
          ) {
            const src = (block as { src: string }).src.trim();
            if (src.startsWith("/") || src.startsWith("https://")) {
              found.push(src);
            }
          }
        }
      }
    } catch {
      // Not JSON — fall through to markdown/HTML scanning.
    }
  }
  for (const re of [MD_IMAGE_RE, HTML_IMAGE_RE, ASSET_SRC_RE]) {
    re.lastIndex = 0;
    for (const match of content.matchAll(re)) {
      const src = match[1]?.trim();
      if (src && (src.startsWith("/") || src.startsWith("https://"))) {
        found.push(src);
      }
    }
  }
  return found;
}

function pickBestImage(urls: readonly string[]): string | null {
  if (urls.length === 0) return null;
  const nonGif = urls.find((u) => !/\.gif(?:$|\?)/i.test(u));
  return nonGif ?? urls[0] ?? null;
}

/**
 * Extracts a real site-owned image from a TeaCMS page's markdown/HTML content,
 * falling back to the site's home page (`index`) so artist/creator sites like
 * Luke and Andrew always unfurl with their own authentic artwork/photos.
 */
export function extractFirstSiteImage(
  content: string,
  allNotes?: readonly { path?: string; content?: string }[],
): string | null {
  const direct = pickBestImage(findImagesInContent(content));
  if (direct) return direct;
  if (!allNotes) return null;
  const home = allNotes.find(
    (n) => n.path === "index" || n.path === "/index" || n.path === "",
  );
  if (home?.content) {
    const homeImg = pickBestImage(findImagesInContent(home.content));
    if (homeImg) return homeImg;
  }
  for (const note of allNotes) {
    if (!note.content) continue;
    const candidate = pickBestImage(findImagesInContent(note.content));
    if (candidate) return candidate;
  }
  return null;
}
