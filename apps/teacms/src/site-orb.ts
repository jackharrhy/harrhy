import { table, column } from "remix/data-table";
import * as s from "remix/data-schema";
import {
  defineOrb,
  hasRole,
  orbMethod,
  OrbAuthError,
  type OrbMethodsContract,
  type OrbRole,
  type OrbViewsOutput,
} from "@harrhy/orbit";

export interface SiteOrbPrincipal {
  readonly did: string;
  readonly handle: string;
  readonly role: OrbRole;
  readonly isOperator?: boolean;
}

export interface SitePickerAssetItem {
  name: string;
  kind: "image" | "video" | "audio" | "file";
  size: number;
  url: string;
  source: "vault" | "uploaded";
  uploadedAt?: string;
}

export interface SiteOrbSyncAdapter {
  mirrorPageSave?(input: {
    siteId: string;
    rkey: string;
    path: string;
    title: string;
    subtitle: string;
    content: string;
    visibility: "public" | "private";
    theme: string;
    createdAt: string;
  }): Promise<{
    publishedUri?: string;
    spaceUri?: string;
    warning?: string;
  }>;
  mirrorPageDelete?(input: {
    siteId: string;
    rkey: string;
    visibility: "public" | "private";
    spaceUri?: string;
  }): Promise<{ warning?: string } | void>;
}

export interface SiteOrbAssetsAdapter {
  buildLocations(
    fromName: string,
    toName: string,
  ): { toR2Key: string; oldUrl: string; newUrl: string };
  copyObject(
    fromR2Key: string,
    toR2Key: string,
    mimeTypeHint: string,
  ): Promise<boolean>;
  deleteObject(r2Key: string): Promise<void>;
  listPickerAssets(
    uploadedRows: SiteAssetRow[],
  ): Promise<SitePickerAssetItem[]>;
}

export interface SiteOrbEnv {
  readonly siteId: string;
  readonly sync?: SiteOrbSyncAdapter;
  readonly assets?: SiteOrbAssetsAdapter;
}

function slugifySegment(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-+/g, "-");
}

export function canonicalRouteId(vaultRelativePath: string): string {
  const normalized = vaultRelativePath
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/^Garden\//i, "")
    .replace(/\.(md|mdx)$/i, "");
  return normalized.split("/").map(slugifySegment).filter(Boolean).join("/");
}

export function sanitizeAssetPath(raw: string): string {
  const parts = raw
    .replaceAll("\\", "/")
    .split("/")
    .map((seg) =>
      seg
        .trim()
        .replace(/[^a-zA-Z0-9._ -]+/g, "-")
        .replace(/\s+/g, "_"),
    )
    .filter((seg) => seg && seg !== "." && seg !== "..");
  return parts.join("/").slice(0, 180);
}

function requireRole(principal: unknown, minRole: OrbRole): SiteOrbPrincipal {
  const p = principal as SiteOrbPrincipal | undefined;
  if (!p?.role || !hasRole(p.role, minRole)) {
    throw new OrbAuthError(`Requires ${minRole} role in this site`);
  }
  return p;
}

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
    space_uri: column.text(),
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

export const siteMembers = table({
  name: "site_members",
  primaryKey: "did",
  columns: {
    did: column.text().primaryKey(),
    handle: column.text(),
    role: column.text(),
    joined_at: column.integer(),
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
  space_uri: string;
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

export interface SiteMemberRow {
  did: string;
  handle: string;
  role: OrbRole;
  joined_at: number;
}

export const SiteOrb = defineOrb({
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
    {
      id: "0002",
      name: "add_site_members_and_space_uri",
      up: `
        ALTER TABLE site_pages ADD COLUMN space_uri TEXT NOT NULL DEFAULT '';
        CREATE TABLE IF NOT EXISTS site_members (
          did TEXT PRIMARY KEY,
          handle TEXT NOT NULL,
          role TEXT NOT NULL,
          joined_at INTEGER NOT NULL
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
    members: async (db): Promise<SiteMemberRow[]> =>
      (await db.findMany(siteMembers, {
        orderBy: ["joined_at", "asc"],
      })) as unknown as SiteMemberRow[],
  },
  methods: {
    savePage: orbMethod(
      s.object({
        rkey: s.optional(s.string()),
        path: s.string(),
        title: s.string(),
        subtitle: s.optional(s.string()),
        ogImage: s.optional(s.string()),
        customLayout: s.optional(s.string()),
        content: s.string(),
        visibility: s.optional(s.string()),
        theme: s.optional(s.string()),
        createdAt: s.optional(s.string()),
        publishedUri: s.optional(s.string()),
        spaceUri: s.optional(s.string()),
      }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const env = ctx.env as SiteOrbEnv | undefined;
        const now = Date.now();
        const routeId = canonicalRouteId(input.path) || "home";
        const rkey = (input.rkey?.trim() || routeId.replace(/\//g, "-")).slice(
          0,
          64,
        );
        const visibility =
          input.visibility === "private" ? "private" : "public";
        const existing = (await ctx.db.find(
          sitePages,
          rkey,
        )) as unknown as SitePageRow | null;

        const title = input.title.trim() || routeId;
        const subtitle =
          input.subtitle !== undefined
            ? input.subtitle.trim()
            : (existing?.subtitle ?? "");
        const theme = input.theme ?? env?.siteId ?? existing?.theme ?? "";
        const createdAt =
          input.createdAt ?? existing?.created_at ?? new Date().toISOString();

        let publishedUri =
          input.publishedUri !== undefined
            ? input.publishedUri
            : (existing?.published_uri ?? "");
        let spaceUri =
          input.spaceUri !== undefined
            ? input.spaceUri
            : (existing?.space_uri ?? "");
        let atprotoWarning: string | undefined;

        if (
          env?.sync?.mirrorPageSave &&
          input.publishedUri === undefined &&
          input.spaceUri === undefined
        ) {
          const mirrored = await env.sync.mirrorPageSave({
            siteId: env.siteId,
            rkey,
            path: routeId,
            title,
            subtitle,
            content: input.content,
            visibility,
            theme,
            createdAt,
          });
          if (mirrored.publishedUri !== undefined) {
            publishedUri = mirrored.publishedUri;
          }
          if (mirrored.spaceUri !== undefined) {
            spaceUri = mirrored.spaceUri;
          }
          atprotoWarning = mirrored.warning;
        }

        const row = {
          rkey,
          path: routeId,
          title,
          subtitle,
          og_image: input.ogImage ?? existing?.og_image ?? "",
          custom_layout: input.customLayout ?? existing?.custom_layout ?? "",
          content: input.content,
          visibility,
          theme,
          created_at: createdAt,
          updated_at: now,
          published_uri: publishedUri,
          space_uri: spaceUri,
        };
        if (existing) {
          await ctx.db.update(sitePages, rkey, row);
        } else {
          await ctx.db.create(sitePages, row);
        }
        ctx.invalidate("pages");
        return {
          rkey,
          path: routeId,
          visibility,
          publishedUri,
          spaceUri,
          atprotoWarning,
        };
      },
    ),

    movePage: orbMethod(
      s.object({
        fromRkey: s.string(),
        toPath: s.string(),
        toRkey: s.optional(s.string()),
      }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const existing = (await ctx.db.find(
          sitePages,
          input.fromRkey,
        )) as unknown as SitePageRow | null;
        if (!existing) throw new Error("Source page not found");
        const toPath = canonicalRouteId(input.toPath);
        if (!toPath) throw new Error("Destination path is required");
        const toRkey = (
          input.toRkey?.trim() || toPath.replace(/\//g, "-")
        ).slice(0, 64);
        const nextRow: SitePageRow = {
          ...existing,
          rkey: toRkey,
          path: toPath,
          updated_at: Date.now(),
        };
        const targetExists = await ctx.db.find(sitePages, toRkey);
        if (targetExists) {
          await ctx.db.update(sitePages, toRkey, nextRow);
        } else {
          await ctx.db.create(sitePages, nextRow);
        }
        if (toRkey !== input.fromRkey) {
          await ctx.db.delete(sitePages, input.fromRkey);
        }
        ctx.invalidate("pages");
        return { rkey: toRkey, path: toPath };
      },
    ),

    deletePage: orbMethod(
      s.object({ rkey: s.string() }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const env = ctx.env as SiteOrbEnv | undefined;
        const existing = (await ctx.db.find(
          sitePages,
          input.rkey,
        )) as unknown as SitePageRow | null;
        await ctx.db.delete(sitePages, input.rkey);
        ctx.invalidate("pages");
        let atprotoWarning: string | undefined;
        if (
          existing &&
          existing.visibility === "private" &&
          env?.sync?.mirrorPageDelete
        ) {
          const res = await env.sync.mirrorPageDelete({
            siteId: env.siteId,
            rkey: input.rkey,
            visibility: "private",
            spaceUri: existing.space_uri || undefined,
          });
          atprotoWarning = res?.warning;
        }
        return { ok: true, atprotoWarning };
      },
    ),

    clearPages: orbMethod(s.object({}), async (ctx) => {
      requireRole(ctx.principal, "owner");
      const all = (await ctx.db.findMany(
        sitePages,
      )) as unknown as SitePageRow[];
      for (const p of all) {
        await ctx.db.delete(sitePages, p.rkey);
      }
      ctx.invalidate("pages");
      return { deleted: all.length };
    }),

    listPickerAssets: orbMethod(s.object({}), async (ctx) => {
      requireRole(ctx.principal, "viewer");
      const env = ctx.env as SiteOrbEnv | undefined;
      const rows = (await ctx.db.findMany(siteAssets, {
        orderBy: ["name", "asc"],
      })) as unknown as SiteAssetRow[];
      if (env?.assets) {
        return { assets: await env.assets.listPickerAssets(rows) };
      }
      return {
        assets: rows.map((row) => ({
          name: row.name,
          kind: "file" as const,
          size: row.size_bytes,
          url: row.r2_key,
          source: "uploaded" as const,
          uploadedAt: row.uploaded_at,
        })),
      };
    }),

    registerAsset: orbMethod(
      s.object({
        name: s.string(),
        mimeType: s.string(),
        sizeBytes: s.number(),
        r2Key: s.string(),
        uploadedAt: s.string(),
      }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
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

    deleteAsset: orbMethod(
      s.object({ name: s.string() }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const env = ctx.env as SiteOrbEnv | undefined;
        const existing = (await ctx.db.find(
          siteAssets,
          input.name,
        )) as unknown as SiteAssetRow | null;
        if (existing) {
          await ctx.db.delete(siteAssets, input.name);
        }
        ctx.invalidate("assets");
        if (existing?.r2_key && env?.assets) {
          await env.assets.deleteObject(existing.r2_key);
        }
        return { ok: Boolean(existing), r2Key: existing?.r2_key ?? null };
      },
    ),

    renameAsset: orbMethod(
      s.object({
        fromName: s.string(),
        toName: s.string(),
        toR2Key: s.optional(s.string()),
        oldUrl: s.optional(s.string()),
        newUrl: s.optional(s.string()),
      }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const env = ctx.env as SiteOrbEnv | undefined;
        const cleanTo = sanitizeAssetPath(input.toName);
        if (!cleanTo) {
          throw new Error("Invalid asset path");
        }
        const existing = (await ctx.db.find(
          siteAssets,
          input.fromName,
        )) as unknown as SiteAssetRow | null;
        if (!existing) {
          return {
            ok: false,
            name: cleanTo,
            url: "",
            oldR2Key: null,
            mimeType: "",
            updatedPages: 0,
          };
        }

        const locations = env?.assets
          ? env.assets.buildLocations(input.fromName, cleanTo)
          : {
              toR2Key: input.toR2Key ?? cleanTo,
              oldUrl: input.oldUrl ?? input.fromName,
              newUrl: input.newUrl ?? cleanTo,
            };

        if (env?.assets && existing.r2_key !== locations.toR2Key) {
          const copied = await env.assets.copyObject(
            existing.r2_key,
            locations.toR2Key,
            existing.mime_type,
          );
          if (!copied) {
            throw new Error("Asset object missing in storage");
          }
        }

        const conflict = await ctx.db.find(siteAssets, cleanTo);
        if (conflict && cleanTo !== input.fromName) {
          await ctx.db.delete(siteAssets, cleanTo);
        }
        await ctx.db.delete(siteAssets, input.fromName);
        await ctx.db.create(siteAssets, {
          name: cleanTo,
          mime_type: existing.mime_type,
          size_bytes: existing.size_bytes,
          r2_key: locations.toR2Key,
          uploaded_at: existing.uploaded_at,
        });

        let updatedPages = 0;
        const allPages = (await ctx.db.findMany(
          sitePages,
        )) as unknown as SitePageRow[];
        for (const p of allPages) {
          const nextContent = p.content.replaceAll(
            locations.oldUrl,
            locations.newUrl,
          );
          const nextOg = (p.og_image ?? "").replaceAll(
            locations.oldUrl,
            locations.newUrl,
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
        if (chromeRow && chromeRow.value.includes(locations.oldUrl)) {
          await ctx.db.update(siteSettings, "chrome_json", {
            value: chromeRow.value.replaceAll(
              locations.oldUrl,
              locations.newUrl,
            ),
          });
          ctx.invalidate("settings");
        }
        ctx.invalidate("assets");
        if (updatedPages > 0) ctx.invalidate("pages");

        if (env?.assets && existing.r2_key !== locations.toR2Key) {
          await env.assets.deleteObject(existing.r2_key);
        }

        return {
          ok: true,
          name: cleanTo,
          url: locations.newUrl,
          oldR2Key: existing.r2_key,
          mimeType: existing.mime_type,
          updatedPages,
        };
      },
    ),

    clearAssets: orbMethod(s.object({}), async (ctx) => {
      requireRole(ctx.principal, "owner");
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

    setSetting: orbMethod(
      s.object({ key: s.string(), value: s.string() }),
      async (ctx, input) => {
        const principal = requireRole(ctx.principal, "owner");
        if (input.key === "quota_bytes") {
          if (!principal.isOperator) {
            throw new OrbAuthError("Only operator can adjust site quotas");
          }
          const bytes = Number(input.value);
          if (
            !Number.isFinite(bytes) ||
            bytes < 1024 * 1024 ||
            bytes > 10240 * 1024 * 1024
          ) {
            throw new Error("Quota must be between 1 and 10240 MB");
          }
        }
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

    upsertMember: orbMethod(
      s.object({
        did: s.string(),
        handle: s.string(),
        role: s.enum_(["viewer", "editor", "owner"]),
      }),
      async (ctx, input) => {
        requireRole(ctx.principal, "owner");
        const existing = await ctx.db.find(siteMembers, input.did);
        if (existing) {
          await ctx.db.update(siteMembers, input.did, {
            handle: input.handle,
            role: input.role,
          });
        } else {
          await ctx.db.create(siteMembers, {
            did: input.did,
            handle: input.handle,
            role: input.role,
            joined_at: Date.now(),
          });
        }
        ctx.invalidate("members");
        return { ok: true };
      },
    ),

    removeMember: orbMethod(
      s.object({ did: s.string() }),
      async (ctx, input) => {
        requireRole(ctx.principal, "owner");
        await ctx.db.delete(siteMembers, input.did);
        ctx.invalidate("members");
        return { ok: true };
      },
    ),
  },
});

export type SiteOrbViews = OrbViewsOutput<typeof SiteOrb>;
export type SiteOrbMethods = OrbMethodsContract<typeof SiteOrb>;
