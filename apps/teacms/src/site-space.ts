import { table, column } from "remix/data-table";
import * as s from "remix/data-schema";
import { defineSpace, spaceMethod } from "@harrhy/orbit";
import { BLOG_ENTRY_COLLECTION, buildBlogEntryRecord } from "@harrhy/atproto";

export const sitePages = table({
  name: "site_pages",
  primaryKey: "rkey",
  columns: {
    rkey: column.text().primaryKey(),
    path: column.text(),
    title: column.text(),
    subtitle: column.text(),
    og_image: column.text(),
    custom_layout: column.text(),
    content: column.text(),
    visibility: column.text(),
    theme: column.text(),
    created_at: column.text(),
    updated_at: column.integer(),
    published_uri: column.text(),
  },
});

export const siteAssets = table({
  name: "site_assets",
  primaryKey: "name",
  columns: {
    name: column.text().primaryKey(),
    mime_type: column.text(),
    size_bytes: column.integer(),
    r2_key: column.text(),
    uploaded_at: column.text(),
  },
});

export const siteSettings = table({
  name: "site_settings",
  primaryKey: "key",
  columns: {
    key: column.text().primaryKey(),
    value: column.text(),
  },
});

export interface SitePageRow {
  rkey: string;
  path: string;
  title: string;
  subtitle: string;
  og_image: string;
  custom_layout: string;
  content: string;
  visibility: "public" | "private";
  theme: string;
  created_at: string;
  updated_at: number;
  published_uri: string;
}

export interface SiteAssetRow {
  name: string;
  mime_type: string;
  size_bytes: number;
  r2_key: string;
  uploaded_at: string;
}

export interface SiteSettingRow {
  key: string;
  value: string;
}

export const SiteSpace = defineSpace({
  id: "harrhy.teacms.site",
  migrations: [
    {
      id: "0001",
      name: "create_site_tables",
      up: `
        CREATE TABLE IF NOT EXISTS site_pages (
          rkey TEXT PRIMARY KEY,
          path TEXT NOT NULL,
          title TEXT NOT NULL,
          subtitle TEXT NOT NULL DEFAULT '',
          og_image TEXT NOT NULL DEFAULT '',
          custom_layout TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL DEFAULT '',
          visibility TEXT NOT NULL DEFAULT 'public',
          theme TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          published_uri TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_site_pages_path ON site_pages(path);
        CREATE TABLE IF NOT EXISTS site_assets (
          name TEXT PRIMARY KEY,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          r2_key TEXT NOT NULL,
          uploaded_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS site_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
      `,
    },
  ],
  views: {
    pages: async (db): Promise<SitePageRow[]> =>
      (await db.findMany(sitePages, {
        orderBy: ["path", "asc"],
      })) as unknown as SitePageRow[],
    assets: async (db): Promise<SiteAssetRow[]> =>
      (await db.findMany(siteAssets, {
        orderBy: ["name", "asc"],
      })) as unknown as SiteAssetRow[],
    settings: async (db): Promise<Record<string, string>> => {
      const rows = (await db.findMany(
        siteSettings,
      )) as unknown as SiteSettingRow[];
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
  },
  methods: {
    savePage: spaceMethod(
      s.object({
        rkey: s.string(),
        path: s.string(),
        title: s.string(),
        subtitle: s.optional(s.string()),
        ogImage: s.optional(s.string()),
        customLayout: s.optional(s.string()),
        content: s.string(),
        visibility: s.optional(s.string()),
        theme: s.optional(s.string()),
        createdAt: s.optional(s.string()),
        collection: s.optional(s.string()),
        syncPds: s.optional(s.boolean()),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const now = Date.now();
        const visibility =
          input.visibility === "private" ? "private" : "public";
        const existing = (await ctx.db.find(
          sitePages,
          input.rkey,
        )) as unknown as SitePageRow | null;
        let publishedUri = existing?.published_uri ?? "";

        // Public pages optionally sync to the owner's ATProto PDS; private pages never leave SQLite
        if (visibility === "public" && input.syncPds && ctx.pds) {
          const collection = input.collection || BLOG_ENTRY_COLLECTION;
          const record = buildBlogEntryRecord({
            title: input.title,
            subtitle: input.subtitle || undefined,
            path: input.path,
            ogImage: input.ogImage || undefined,
            customLayout: input.customLayout || undefined,
            content: input.content,
            createdAt:
              input.createdAt ??
              existing?.created_at ??
              new Date().toISOString(),
          });
          const res = await ctx.pds.putRecord(collection, record, input.rkey);
          publishedUri = res.uri;
        }

        const row = {
          rkey: input.rkey,
          path: input.path,
          title: input.title,
          subtitle: input.subtitle ?? existing?.subtitle ?? "",
          og_image: input.ogImage ?? existing?.og_image ?? "",
          custom_layout: input.customLayout ?? existing?.custom_layout ?? "",
          content: input.content,
          visibility,
          theme: input.theme ?? existing?.theme ?? "",
          created_at:
            input.createdAt ?? existing?.created_at ?? new Date().toISOString(),
          updated_at: now,
          published_uri: publishedUri,
        };
        if (existing) {
          await ctx.db.update(sitePages, input.rkey, row);
        } else {
          await ctx.db.create(sitePages, row);
        }
        ctx.invalidate("pages");
        return { rkey: input.rkey, path: input.path, visibility, publishedUri };
      },
    ),

    movePage: spaceMethod(
      s.object({
        fromRkey: s.string(),
        toRkey: s.string(),
        toPath: s.string(),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = (await ctx.db.find(
          sitePages,
          input.fromRkey,
        )) as unknown as SitePageRow | null;
        if (!existing) throw new Error("Source page not found");
        const nextRow: SitePageRow = {
          ...existing,
          rkey: input.toRkey,
          path: input.toPath,
          updated_at: Date.now(),
        };
        const targetExists = await ctx.db.find(sitePages, input.toRkey);
        if (targetExists) {
          await ctx.db.update(sitePages, input.toRkey, nextRow);
        } else {
          await ctx.db.create(sitePages, nextRow);
        }
        if (input.toRkey !== input.fromRkey) {
          await ctx.db.delete(sitePages, input.fromRkey);
        }
        ctx.invalidate("pages");
        return { rkey: input.toRkey, path: input.toPath };
      },
    ),

    deletePage: spaceMethod(
      s.object({ rkey: s.string() }),
      async (ctx, input) => {
        ctx.require("editor");
        await ctx.db.delete(sitePages, input.rkey);
        ctx.invalidate("pages");
        return { ok: true };
      },
    ),

    clearPages: spaceMethod(s.object({}), async (ctx) => {
      ctx.require("owner");
      const all = (await ctx.db.findMany(
        sitePages,
      )) as unknown as SitePageRow[];
      for (const p of all) {
        await ctx.db.delete(sitePages, p.rkey);
      }
      ctx.invalidate("pages");
      return { deleted: all.length };
    }),

    registerAsset: spaceMethod(
      s.object({
        name: s.string(),
        mimeType: s.string(),
        sizeBytes: s.number(),
        r2Key: s.string(),
        uploadedAt: s.string(),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = await ctx.db.find(siteAssets, input.name);
        const row = {
          name: input.name,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          r2_key: input.r2Key,
          uploaded_at: input.uploadedAt,
        };
        if (existing) {
          await ctx.db.update(siteAssets, input.name, row);
        } else {
          await ctx.db.create(siteAssets, row);
        }
        ctx.invalidate("assets");
        return { ok: true };
      },
    ),

    deleteAsset: spaceMethod(
      s.object({ name: s.string() }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = (await ctx.db.find(
          siteAssets,
          input.name,
        )) as unknown as SiteAssetRow | null;
        if (existing) {
          await ctx.db.delete(siteAssets, input.name);
        }
        ctx.invalidate("assets");
        return { r2Key: existing?.r2_key ?? null };
      },
    ),

    renameAsset: spaceMethod(
      s.object({
        fromName: s.string(),
        toName: s.string(),
        toR2Key: s.string(),
        oldUrl: s.string(),
        newUrl: s.string(),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = (await ctx.db.find(
          siteAssets,
          input.fromName,
        )) as unknown as SiteAssetRow | null;
        if (!existing) {
          return { ok: false, oldR2Key: null };
        }
        const conflict = await ctx.db.find(siteAssets, input.toName);
        if (conflict && input.toName !== input.fromName) {
          await ctx.db.delete(siteAssets, input.toName);
        }
        await ctx.db.delete(siteAssets, input.fromName);
        await ctx.db.create(siteAssets, {
          name: input.toName,
          mime_type: existing.mime_type,
          size_bytes: existing.size_bytes,
          r2_key: input.toR2Key,
          uploaded_at: existing.uploaded_at,
        });

        // Rewrite all references in pages and chrome_json so renaming never breaks links
        let updatedPages = 0;
        const allPages = (await ctx.db.findMany(
          sitePages,
        )) as unknown as SitePageRow[];
        for (const p of allPages) {
          const nextContent = p.content.replaceAll(input.oldUrl, input.newUrl);
          const nextOg = (p.og_image ?? "").replaceAll(
            input.oldUrl,
            input.newUrl,
          );
          if (nextContent !== p.content || nextOg !== (p.og_image ?? "")) {
            await ctx.db.update(sitePages, p.rkey, {
              content: nextContent,
              og_image: nextOg,
              updated_at: Date.now(),
            });
            updatedPages++;
          }
        }
        const chromeRow = (await ctx.db.find(
          siteSettings,
          "chrome_json",
        )) as unknown as { key: string; value: string } | null;
        if (chromeRow && chromeRow.value.includes(input.oldUrl)) {
          await ctx.db.update(siteSettings, "chrome_json", {
            value: chromeRow.value.replaceAll(input.oldUrl, input.newUrl),
          });
          ctx.invalidate("settings");
        }
        ctx.invalidate("assets");
        if (updatedPages > 0) ctx.invalidate("pages");
        return {
          ok: true,
          oldR2Key: existing.r2_key,
          mimeType: existing.mime_type,
          updatedPages,
        };
      },
    ),

    clearAssets: spaceMethod(s.object({}), async (ctx) => {
      ctx.require("owner");
      const all = (await ctx.db.findMany(
        siteAssets,
      )) as unknown as SiteAssetRow[];
      const r2Keys: string[] = [];
      for (const a of all) {
        r2Keys.push(a.r2_key);
        await ctx.db.delete(siteAssets, a.name);
      }
      ctx.invalidate("assets");
      return { r2Keys };
    }),

    setSetting: spaceMethod(
      s.object({ key: s.string(), value: s.string() }),
      async (ctx, input) => {
        ctx.require("owner");
        const existing = await ctx.db.find(siteSettings, input.key);
        if (existing) {
          await ctx.db.update(siteSettings, input.key, { value: input.value });
        } else {
          await ctx.db.create(siteSettings, {
            key: input.key,
            value: input.value,
          });
        }
        ctx.invalidate("settings");
        return { ok: true };
      },
    ),
  },
});
