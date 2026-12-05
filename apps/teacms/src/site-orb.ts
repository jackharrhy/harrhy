import { asc, eq } from "drizzle-orm";
import * as s from "remix/data-schema";
import {
  createOrbMethod,
  defineOrb,
  hasRole,
  OrbAuthError,
  type OrbContext,
  type OrbMethodsContract,
  type OrbOperationHook,
  type OrbRole,
  type OrbViewsOutput,
} from "@harrhy/orbit";
import { TEACMS_REBAC_MODEL } from "@harrhy/orbit/rebac";
import {
  transitionTeaCMSPage,
  type TeaCMSPageEvent,
  type TeaCMSPageState,
} from "./page-visibility.machine.gen.ts";
import { TEACMS_OPERATIONS } from "./site-ops.gen.ts";
import {
  siteAssets,
  siteMembers,
  sitePages,
  siteSchema,
  siteSettings,
} from "./site-schema.gen.ts";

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

const SITE_OBJECT_ID = "default";
const TEACMS_SYSTEM_ID = "teacms";
type SiteOrbViewName = "pages" | "assets" | "settings" | "members";
const siteMethod = createOrbMethod<
  SiteOrbPrincipal,
  SiteOrbViewName,
  SiteOrbEnv | undefined,
  typeof siteSchema
>();

function syncMemberRebacTuple(
  ctx: OrbContext<
    SiteOrbPrincipal,
    SiteOrbViewName,
    SiteOrbEnv | undefined,
    typeof siteSchema
  >,
  did: string,
  role: OrbRole | null,
  actorDid: string,
): void {
  const rebac = ctx.rebac;
  if (!rebac) return;
  rebac.revoke({
    objectType: "site",
    objectId: SITE_OBJECT_ID,
    relation: "owner",
    subjectType: "did",
    subjectId: did,
  });
  rebac.revoke({
    objectType: "site",
    objectId: SITE_OBJECT_ID,
    relation: "editor",
    subjectType: "did",
    subjectId: did,
  });
  if (role === "owner") {
    rebac.grant(
      {
        objectType: "site",
        objectId: SITE_OBJECT_ID,
        relation: "owner",
        subjectType: "did",
        subjectId: did,
      },
      actorDid,
    );
  } else if (role === "editor") {
    rebac.grant(
      {
        objectType: "site",
        objectId: SITE_OBJECT_ID,
        relation: "editor",
        subjectType: "did",
        subjectId: did,
      },
      actorDid,
    );
  }
}

function prepareSiteOperation(
  ctx: OrbContext<
    SiteOrbPrincipal,
    SiteOrbViewName,
    SiteOrbEnv | undefined,
    typeof siteSchema
  >,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const rebac = ctx.rebac;
  const principal = ctx.principal;
  if (rebac && principal?.did) {
    rebac.grant(
      {
        objectType: "site",
        objectId: SITE_OBJECT_ID,
        relation: "system",
        subjectType: "system",
        subjectId: TEACMS_SYSTEM_ID,
      },
      "system",
    );
    if (principal.isOperator) {
      rebac.grant(
        {
          objectType: "system",
          objectId: TEACMS_SYSTEM_ID,
          relation: "superadmin",
          subjectType: "did",
          subjectId: principal.did,
        },
        "system",
      );
    }
    const members = ctx.db.select().from(siteMembers).all();
    if (members.length === 0 && principal.role === "owner") {
      syncMemberRebacTuple(ctx, principal.did, "owner", "bootstrap");
    } else {
      for (const m of members) {
        if (m.role === "owner" || m.role === "editor") {
          const alreadyHas = rebac.check(
            "did",
            m.did,
            m.role,
            "site",
            SITE_OBJECT_ID,
          );
          if (!alreadyHas) {
            syncMemberRebacTuple(ctx, m.did, m.role, "migration");
          }
        }
      }
    }
  }
  return { ...input, site_id: SITE_OBJECT_ID };
}

function buildSiteAuditHook(
  action: string,
): OrbOperationHook<
  SiteOrbPrincipal,
  SiteOrbViewName,
  SiteOrbEnv | undefined,
  typeof siteSchema
> {
  return {
    prepare: prepareSiteOperation,
    after(ctx, input, result) {
      const principal = ctx.principal;
      if (!ctx.rebac || !principal?.did) return;
      const entityId = String(
        input.rkey ??
          input.fromRkey ??
          input.name ??
          input.fromName ??
          input.key ??
          input.did ??
          SITE_OBJECT_ID,
      );
      ctx.rebac.appendAudit({
        actorDid: principal.did,
        action,
        entityKind: "site",
        entityId,
        scopeType: "site",
        scopeId: SITE_OBJECT_ID,
        afterJson: JSON.stringify(result ?? null),
      });
    },
  };
}

const SITE_OPERATION_HOOKS: Record<
  string,
  OrbOperationHook<
    SiteOrbPrincipal,
    SiteOrbViewName,
    SiteOrbEnv | undefined,
    typeof siteSchema
  >
> = Object.fromEntries(
  Object.keys(TEACMS_OPERATIONS).map((name) => [
    name,
    buildSiteAuditHook(name),
  ]),
);

function requireRole(
  principal: SiteOrbPrincipal | undefined,
  minRole: OrbRole,
): SiteOrbPrincipal {
  if (!principal?.role || !hasRole(principal.role, minRole)) {
    throw new OrbAuthError(`Requires ${minRole} role in this site`);
  }
  return principal;
}

export { siteAssets, siteMembers, sitePages, siteSettings };

export type SitePageRow = typeof sitePages.$inferSelect;
export type SiteAssetRow = typeof siteAssets.$inferSelect;
export type SiteSettingRow = typeof siteSettings.$inferSelect;
export type SiteMemberRow = typeof siteMembers.$inferSelect;

export const SiteOrb = defineOrb({
  id: "harrhy.teacms.site",
  schema: siteSchema,
  rebac: TEACMS_REBAC_MODEL,
  systemId: TEACMS_SYSTEM_ID,
  operations: TEACMS_OPERATIONS,
  hooks: SITE_OPERATION_HOOKS,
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
    savePage: siteMethod(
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
        const env = ctx.env;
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

        const currentState: TeaCMSPageState =
          existing?.visibility === "public"
            ? "published_public"
            : "draft_private";
        const pageEvent: TeaCMSPageEvent =
          currentState === "draft_private"
            ? visibility === "public"
              ? "publish_public"
              : "save_private"
            : visibility === "private"
              ? "unpublish_to_private"
              : "save_public";
        const nextState = transitionTeaCMSPage(currentState, pageEvent);
        if (!nextState) {
          throw new Error(
            `Invalid TeaCMSPage transition: ${currentState} --(${pageEvent})--> forbidden`,
          );
        }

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
            : nextState === "draft_private"
              ? ""
              : (existing?.published_uri ?? "");
        let spaceUri =
          input.spaceUri !== undefined
            ? input.spaceUri
            : nextState === "published_public"
              ? ""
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

    movePage: siteMethod(
      s.object({
        fromRkey: s.string(),
        toPath: s.string(),
        toRkey: s.optional(s.string()),
      }),
      (ctx, input) => {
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

    deletePage: siteMethod(
      s.object({ rkey: s.string() }),
      async (ctx, input) => {
        const env = ctx.env;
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

    clearPages: siteMethod(s.object({}), (ctx) => {
      const all = ctx.db.select({ rkey: sitePages.rkey }).from(sitePages).all();
      ctx.db.delete(sitePages).run();
      ctx.invalidate("pages");
      return { deleted: all.length };
    }),

    listPickerAssets: siteMethod(s.object({}), async (ctx) => {
      requireRole(ctx.principal, "viewer");
      const env = ctx.env;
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

    registerAsset: siteMethod(
      s.object({
        name: s.string(),
        mimeType: s.string(),
        sizeBytes: s.number(),
        r2Key: s.string(),
        uploadedAt: s.string(),
      }),
      (ctx, input) => {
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

    deleteAsset: siteMethod(
      s.object({ name: s.string() }),
      async (ctx, input) => {
        const env = ctx.env;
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

    renameAsset: siteMethod(
      s.object({
        fromName: s.string(),
        toName: s.string(),
        toR2Key: s.optional(s.string()),
        oldUrl: s.optional(s.string()),
        newUrl: s.optional(s.string()),
      }),
      async (ctx, input) => {
        const env = ctx.env;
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

    clearAssets: siteMethod(s.object({}), (ctx) => {
      const all = ctx.db.select().from(siteAssets).all();
      ctx.db.delete(siteAssets).run();
      ctx.invalidate("assets");
      return { r2Keys: all.map((a) => a.r2_key) };
    }),

    setSetting: siteMethod(
      s.object({ key: s.string(), value: s.string() }),
      (ctx, input) => {
        const principal = ctx.principal;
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

    upsertMember: siteMethod(
      s.object({
        did: s.string(),
        handle: s.string(),
        role: s.enum_(["viewer", "editor", "owner"]),
      }),
      (ctx, input) => {
        const principal = ctx.principal;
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
        syncMemberRebacTuple(ctx, input.did, input.role, principal.did);
        ctx.invalidate("members");
        return { ok: true };
      },
    ),

    removeMember: siteMethod(s.object({ did: s.string() }), (ctx, input) => {
      const principal = ctx.principal;
      ctx.db.delete(siteMembers).where(eq(siteMembers.did, input.did)).run();
      syncMemberRebacTuple(ctx, input.did, null, principal.did);
      ctx.invalidate("members");
      return { ok: true };
    }),
  },
});

export type SiteOrbViews = OrbViewsOutput<typeof SiteOrb>;
export type SiteOrbMethods = OrbMethodsContract<typeof SiteOrb>;
