import { decodeHTML, decodeXML } from "entities";
import { htmlToText } from "../text.ts";
import { fetchPublicFeed } from "./feed-fetch.ts";
/**
 * RSS/Atom Feed Importer
 * Fetches and parses RSS/Atom feeds to extract news items
 */

import type {
  NewsImporter,
  FetchedNewsItem,
  NewsImportSourceConfig,
  ExcerptMode,
} from "./types.ts";

interface ExtractedTag {
  text: string;
  isCdata: boolean;
}

/**
 * Pick the excerpt text based on excerptMode.
 * - "description": use <description> field
 * - "content": use <content:encoded> field (full article body, truncated)
 * - "none": no excerpt
 */
function pickExcerpt(
  description: ExtractedTag | null,
  contentEncoded: ExtractedTag | null,
  mode: ExcerptMode,
): string | undefined {
  if (mode === "none") return undefined;

  const chosen =
    mode === "content" ? contentEncoded || description : description;
  if (!chosen || !chosen.text) return undefined;

  // Non-CDATA RSS/Atom fields XML-escape HTML markup (e.g. &lt;p&gt;...&lt;/p&gt;).
  // Decode XML entities first so HTML tags are properly parsed and stripped.
  const html = chosen.isCdata ? chosen.text : decodeXML(chosen.text);
  const plain = htmlToText(html).replace(/\s+/g, " ").trim();
  return plain.slice(0, 500) || undefined;
}

/**
 * Parse RSS/Atom XML into news items.
 * Handles both RSS 2.0 (<item>) and Atom (<entry>) feeds.
 */
export function parseRssItems(
  xml: string,
  excerptMode: ExcerptMode = "description",
): FetchedNewsItem[] {
  const items: FetchedNewsItem[] = [];

  // Try RSS 2.0 format first (<item> elements)
  const rssItemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = rssItemRegex.exec(xml)) !== null) {
    const block = match[1]!;
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    const guid = extractTag(block, "guid");
    const description = extractTag(block, "description");
    const contentEncoded = extractTag(block, "content:encoded");
    const pubDate = extractTag(block, "pubDate");

    if (!title?.text || !link?.text) continue;

    const decodedLink = link.isCdata ? link.text : decodeXML(link.text);
    const decodedGuid = guid
      ? guid.isCdata
        ? guid.text
        : decodeXML(guid.text)
      : null;

    items.push({
      sourceItemId: decodedGuid || decodedLink,
      title: decodeHTML(title.isCdata ? title.text : decodeXML(title.text)),
      url: decodedLink,
      excerpt: pickExcerpt(description, contentEncoded, excerptMode),
      publishedAt: pubDate?.text ? new Date(pubDate.text) : undefined,
    });
  }

  // If no RSS items found, try Atom format (<entry> elements)
  if (items.length === 0) {
    const atomEntryRegex = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
    while ((match = atomEntryRegex.exec(xml)) !== null) {
      const block = match[1]!;
      const title = extractTag(block, "title");
      const link = extractAtomLink(block);
      const id = extractTag(block, "id");
      const summary = extractTag(block, "summary");
      const content = extractTag(block, "content");
      const published =
        extractTag(block, "published") || extractTag(block, "updated");

      if (!title?.text || !link) continue;

      const decodedLink = decodeXML(link);
      const decodedId = id ? (id.isCdata ? id.text : decodeXML(id.text)) : null;

      items.push({
        sourceItemId: decodedId || decodedLink,
        title: decodeHTML(title.isCdata ? title.text : decodeXML(title.text)),
        url: decodedLink,
        excerpt: pickExcerpt(summary, content, excerptMode),
        publishedAt: published?.text ? new Date(published.text) : undefined,
      });
    }
  }

  return items;
}

/** Extract text content from an XML tag */
function extractTag(xml: string, tag: string): ExtractedTag | null {
  // Handle CDATA sections
  const cdataRegex = new RegExp(
    `<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`,
    "i",
  );
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return { text: cdataMatch[1]!.trim(), isCdata: true };

  // Handle regular text content
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i");
  const match = regex.exec(xml);
  return match ? { text: match[1]!.trim(), isCdata: false } : null;
}

/** Extract href from Atom <link> element */
function extractAtomLink(xml: string): string | null {
  // Match <link rel="alternate" href="..."/> or <link href="..."/>
  const altMatch =
    /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(xml);
  if (altMatch) return altMatch[1]!;
  const hrefMatch = /<link[^>]*href=["']([^"']+)["']/i.exec(xml);
  return hrefMatch ? hrefMatch[1]! : null;
}

export const rssImporter: NewsImporter = {
  sourceType: "rss",
  meta: {
    name: "RSS/Atom Feed",
    description: "Import news from RSS or Atom feeds",
  },
  async fetchItems(config: NewsImportSourceConfig): Promise<FetchedNewsItem[]> {
    const xml = await fetchPublicFeed(config.sourceUrl);
    return parseRssItems(xml, config.excerptMode || "description");
  },
};
