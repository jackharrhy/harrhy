import { l } from "@atproto/lex-schema";

export type AtprotoJsonPrimitive = string | number | boolean | null;
export type AtprotoJsonValue =
  | AtprotoJsonPrimitive
  | AtprotoJsonObject
  | AtprotoJsonArray;
export interface AtprotoJsonObject {
  [key: string]: AtprotoJsonValue;
}
export type AtprotoJsonArray = AtprotoJsonValue[];

/**
 * Public Atmosphere writing Lexicon: `com.whtwnd.blog.entry`.
 */
export const BLOG_ENTRY_COLLECTION = "com.whtwnd.blog.entry" as const;

export const blogEntryRecord = l.record(
  "any",
  BLOG_ENTRY_COLLECTION,
  l.object({
    title: l.string(),
    content: l.string(),
    subtitle: l.optional(l.string()),
    path: l.optional(l.string()),
    ogImage: l.optional(l.string()),
    customLayout: l.optional(l.string()),
    createdAt: l.string(),
    visibility: l.optional(l.string()),
    theme: l.optional(l.string()),
  }),
);

/**
 * Private / shared TeaCMS site ATProto Space Lexicon (`xyz.harrhy.teacms.site`).
 * Holds private drafts, pages, and site settings in an account's PDS Space.
 */
export const SITE_SPACE_TYPE = "xyz.harrhy.teacms.site" as const;
export const SITE_PAGE_COLLECTION = "xyz.harrhy.teacms.page" as const;
export const SITE_SETTING_COLLECTION = "xyz.harrhy.teacms.setting" as const;

export const sitePageRecord = l.record(
  "any",
  SITE_PAGE_COLLECTION,
  l.object({
    path: l.string(),
    title: l.string(),
    content: l.string(),
    subtitle: l.optional(l.string()),
    ogImage: l.optional(l.string()),
    customLayout: l.optional(l.string()),
    visibility: l.optional(l.string()),
    theme: l.optional(l.string()),
    createdAt: l.string(),
    updatedAt: l.optional(l.string()),
  }),
);

export const siteSettingRecord = l.record(
  "any",
  SITE_SETTING_COLLECTION,
  l.object({
    value: l.string(),
    updatedAt: l.optional(l.string()),
  }),
);

export const teacmsSiteSpace = l.space("any", SITE_SPACE_TYPE, [
  sitePageRecord,
  siteSettingRecord,
]);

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
  collection?: string;
  title: string;
  content: string;
  subtitle?: string;
  path?: string;
  ogImage?: string;
  customLayout?: string;
  createdAt?: string;
}): AtprotoJsonObject {
  const record: AtprotoJsonObject = {
    $type: input.collection ?? BLOG_ENTRY_COLLECTION,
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
  value: AtprotoJsonObject,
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

export function buildSitePageSpaceRecord(input: {
  path: string;
  title: string;
  content: string;
  subtitle?: string;
  ogImage?: string;
  customLayout?: string;
  visibility?: "public" | "private";
  theme?: string;
  createdAt?: string;
  updatedAt?: string;
}) {
  return sitePageRecord.$build({
    path: input.path,
    title: input.title.trim() || "Untitled",
    content: input.content,
    subtitle: input.subtitle?.trim() || undefined,
    ogImage: input.ogImage?.trim() || undefined,
    customLayout: input.customLayout?.trim() || undefined,
    visibility: input.visibility ?? "private",
    theme: input.theme?.trim() || undefined,
    createdAt: input.createdAt ?? new Date().toISOString(),
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  });
}
