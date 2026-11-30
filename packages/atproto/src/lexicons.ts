import type { JsonObject } from "@harrhy/orbit";

/**
 * Experimental Atmosphere writing Lexicon: starts with `com.whtwnd.blog.entry`
 * (Markdown-native, 1:1 with Obsidian/Garden notes) while staying easy to swap
 * or extend with `pub.leaflet.*` or `xyz.harrhy.*` if needed.
 */
export const BLOG_ENTRY_COLLECTION = "com.whtwnd.blog.entry";

export interface BlogEntryRecord {
  title: string;
  content: string;
  subtitle?: string;
  path?: string;
  ogImage?: string;
  customLayout?: string;
  createdAt: string;
  visibility: "public" | "private" | "url" | "author";
  theme?: string;
}

export function buildBlogEntryRecord(input: {
  title: string;
  content: string;
  subtitle?: string;
  path?: string;
  ogImage?: string;
  customLayout?: string;
  createdAt?: string;
}): JsonObject {
  const record: JsonObject = {
    $type: BLOG_ENTRY_COLLECTION,
    title: input.title.trim() || "Untitled",
    content: input.content,
    createdAt: input.createdAt ?? new Date().toISOString(),
    visibility: "public",
    theme: "garden",
  };
  if (input.subtitle?.trim()) {
    record.subtitle = input.subtitle.trim();
  }
  if (input.path?.trim()) {
    record.path = input.path.trim();
  }
  if (input.ogImage?.trim()) {
    record.ogImage = input.ogImage.trim();
  }
  if (input.customLayout?.trim()) {
    record.customLayout = input.customLayout.trim();
  }
  return record;
}

export function parseBlogEntry(
  uri: string,
  cid: string,
  value: JsonObject,
): (BlogEntryRecord & { uri: string; cid: string; rkey: string }) | null {
  const title = typeof value.title === "string" ? value.title : "";
  const content = typeof value.content === "string" ? value.content : "";
  if (!title && !content) return null;
  const rkey = uri.split("/").pop() ?? cid;
  return {
    uri,
    cid,
    rkey,
    title: title || "Untitled",
    content,
    subtitle: typeof value.subtitle === "string" ? value.subtitle : undefined,
    path: typeof value.path === "string" ? value.path : undefined,
    ogImage: typeof value.ogImage === "string" ? value.ogImage : undefined,
    customLayout:
      typeof value.customLayout === "string" ? value.customLayout : undefined,
    createdAt:
      typeof value.createdAt === "string"
        ? value.createdAt
        : new Date(0).toISOString(),
    visibility:
      value.visibility === "private" ||
      value.visibility === "url" ||
      value.visibility === "author"
        ? value.visibility
        : "public",
    theme: typeof value.theme === "string" ? value.theme : undefined,
  };
}
