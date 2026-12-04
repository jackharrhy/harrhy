import { asc, eq } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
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

export const sitePages = sqliteTable(
  "site_pages",
  {
    rkey: text("rkey").primaryKey(),
    path: text("path").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle").notNull().default(""),
    og_image: text("og_image").notNull().default(""),
    custom_layout: text("custom_layout").notNull().default(""),
    content: text("content").notNull().default(""),
    visibility: text("visibility")
      .$type<"public" | "private">()
      .notNull()
      .default("public"),
    theme: text("theme").notNull().default(""),
    created_at: text("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
    published_uri: text("published_uri").notNull().default(""),
    space_uri: text("space_uri").notNull().default(""),
  },
  (t) => [index("idx_site_pages_path").on(t.path)],
);

export const siteAssets = sqliteTable("site_assets", {
  name: text("name").primaryKey(),
  mime_type: text("mime_type").notNull(),
  size_bytes: integer("size_bytes").notNull(),
  r2_key: text("r2_key").notNull(),
  uploaded_at: text("uploaded_at").notNull(),
});

export const siteSettings = sqliteTable("site_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const siteMembers = sqliteTable("site_members", {
  did: text("did").primaryKey(),
  handle: text("handle").notNull(),
  role: text("role").$type<OrbRole>().notNull(),
  joined_at: integer("joined_at").notNull(),
});

export type SitePageRow = typeof sitePages.$inferSelect;
export type SiteAssetRow = typeof siteAssets.$inferSelect;
export type SiteSettingRow = typeof siteSettings.$inferSelect;
export type SiteMemberRow = typeof siteMembers.$inferSelect;

export const SiteOrb = defineOrb({
  id: "harrhy.teacms.site",
  schema: { sitePages, siteAssets, siteSettings, siteMembers },
  views: {
    pages: (db): SitePageRow[] =>
      db.select().from(sitePages).orderBy(asc(sitePages.path)).all(),
    assets: (db): SiteAssetRow[] =>
      db.select().from(siteAssets).orderBy(asc(siteAssets.name)).all(),
    settings: (db): Record<string, string> => {
      const rows = db.select().from(siteSettings).all();
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    members: (db): SiteMemberRow[] =>
      db.select().from(siteMembers).orderBy(asc(siteMembers.joined_at)).all(),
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
        const visibility: "public" | "private" =
          input.visibility === "private" ? "private" : "public";
        const existing = ctx.db
          .select()
          .from(sitePages)
          .where(eq(sitePages.rkey, rkey))
          .get();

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

        const row: SitePageRow = {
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
        ctx.db
          .insert(sitePages)
          .values(row)
          .onConflictDoUpdate({
            target: sitePages.rkey,
            set: row,
          })
          .run();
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
      (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const existing = ctx.db
          .select()
          .from(sitePages)
          .where(eq(sitePages.rkey, input.fromRkey))
          .get();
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
        ctx.db
          .insert(sitePages)
          .values(nextRow)
          .onConflictDoUpdate({
            target: sitePages.rkey,
            set: nextRow,
          })
          .run();
        if (toRkey !== input.fromRkey) {
          ctx.db
            .delete(sitePages)
            .where(eq(sitePages.rkey, input.fromRkey))
            .run();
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
        const existing = ctx.db
          .select()
          .from(sitePages)
          .where(eq(sitePages.rkey, input.rkey))
          .get();
        ctx.db.delete(sitePages).where(eq(sitePages.rkey, input.rkey)).run();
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

    clearPages: orbMethod(s.object({}), (ctx) => {
      requireRole(ctx.principal, "owner");
      const all = ctx.db.select({ rkey: sitePages.rkey }).from(sitePages).all();
      ctx.db.delete(sitePages).run();
      ctx.invalidate("pages");
      return { deleted: all.length };
    }),

    listPickerAssets: orbMethod(s.object({}), async (ctx) => {
      requireRole(ctx.principal, "viewer");
      const env = ctx.env as SiteOrbEnv | undefined;
      const rows = ctx.db
        .select()
        .from(siteAssets)
        .orderBy(asc(siteAssets.name))
        .all();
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
      (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const row: SiteAssetRow = {
          name: input.name,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          r2_key: input.r2Key,
          uploaded_at: input.uploadedAt,
        };
        ctx.db
          .insert(siteAssets)
          .values(row)
          .onConflictDoUpdate({
            target: siteAssets.name,
            set: row,
          })
          .run();
        ctx.invalidate("assets");
        return { ok: true };
      },
    ),

    deleteAsset: orbMethod(
      s.object({ name: s.string() }),
      async (ctx, input) => {
        requireRole(ctx.principal, "editor");
        const env = ctx.env as SiteOrbEnv | undefined;
        const existing = ctx.db
          .select()
          .from(siteAssets)
          .where(eq(siteAssets.name, input.name))
          .get();
        if (existing) {
          ctx.db
            .delete(siteAssets)
            .where(eq(siteAssets.name, input.name))
            .run();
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
        const existing = ctx.db
          .select()
          .from(siteAssets)
          .where(eq(siteAssets.name, input.fromName))
          .get();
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

        if (cleanTo !== input.fromName) {
          ctx.db.delete(siteAssets).where(eq(siteAssets.name, cleanTo)).run();
        }
        ctx.db
          .delete(siteAssets)
          .where(eq(siteAssets.name, input.fromName))
          .run();
        ctx.db
          .insert(siteAssets)
          .values({
            name: cleanTo,
            mime_type: existing.mime_type,
            size_bytes: existing.size_bytes,
            r2_key: locations.toR2Key,
            uploaded_at: existing.uploaded_at,
          })
          .run();

        let updatedPages = 0;
        const allPages = ctx.db.select().from(sitePages).all();
        for (const p of allPages) {
          const nextContent = p.content.replaceAll(
            locations.oldUrl,
            locations.newUrl,
          );
          const nextOg = p.og_image.replaceAll(
            locations.oldUrl,
            locations.newUrl,
          );
          if (nextContent !== p.content || nextOg !== p.og_image) {
            ctx.db
              .update(sitePages)
              .set({
                content: nextContent,
                og_image: nextOg,
                updated_at: Date.now(),
              })
              .where(eq(sitePages.rkey, p.rkey))
              .run();
            updatedPages++;
          }
        }
        const chromeRow = ctx.db
          .select()
          .from(siteSettings)
          .where(eq(siteSettings.key, "chrome_json"))
          .get();
        if (chromeRow && chromeRow.value.includes(locations.oldUrl)) {
          ctx.db
            .update(siteSettings)
            .set({
              value: chromeRow.value.replaceAll(
                locations.oldUrl,
                locations.newUrl,
              ),
            })
            .where(eq(siteSettings.key, "chrome_json"))
            .run();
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

    clearAssets: orbMethod(s.object({}), (ctx) => {
      requireRole(ctx.principal, "owner");
      const all = ctx.db.select().from(siteAssets).all();
      ctx.db.delete(siteAssets).run();
      ctx.invalidate("assets");
      return { r2Keys: all.map((a) => a.r2_key) };
    }),

    setSetting: orbMethod(
      s.object({ key: s.string(), value: s.string() }),
      (ctx, input) => {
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
        ctx.db
          .insert(siteSettings)
          .values({ key: input.key, value: input.value })
          .onConflictDoUpdate({
            target: siteSettings.key,
            set: { value: input.value },
          })
          .run();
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
      (ctx, input) => {
        requireRole(ctx.principal, "owner");
        ctx.db
          .insert(siteMembers)
          .values({
            did: input.did,
            handle: input.handle,
            role: input.role,
            joined_at: Date.now(),
          })
          .onConflictDoUpdate({
            target: siteMembers.did,
            set: { handle: input.handle, role: input.role },
          })
          .run();
        ctx.invalidate("members");
        return { ok: true };
      },
    ),

    removeMember: orbMethod(s.object({ did: s.string() }), (ctx, input) => {
      requireRole(ctx.principal, "owner");
      ctx.db.delete(siteMembers).where(eq(siteMembers.did, input.did)).run();
      ctx.invalidate("members");
      return { ok: true };
    }),
  },
});

export type SiteOrbViews = OrbViewsOutput<typeof SiteOrb>;
export type SiteOrbMethods = OrbMethodsContract<typeof SiteOrb>;
