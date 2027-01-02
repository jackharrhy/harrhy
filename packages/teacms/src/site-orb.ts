import { asc, eq } from "drizzle-orm";
import {
  createOrbMethod,
  defineOrb,
  hasRole,
  OrbAuthError,
  OrbValidationError,
  z,
  type OrbContext,
  type OrbDatabase,
  type OrbMethodsContract,
  type OrbOperationHook,
  type OrbRole,
  type OrbViewsOutput,
} from "@harrhy/orbit";
import {
  ACTIVE_ASSET_EXTENSIONS,
  ACTIVE_ASSET_MIME_TYPES,
  extractAssetExtension,
  isActiveAssetType,
} from "@harrhy/orbit/http";
import { TEACMS_REBAC_MODEL } from "@harrhy/spec/rebac";
import { ContentType } from "remix/headers/content-type";
import {
  TEACMSPAGE_INITIAL_STATE,
  transitionTeaCMSPage,
  type TeaCMSPageEvent,
  type TeaCMSPageState,
} from "./page-visibility.machine.gen.ts";
import { TEACMS_OPERATIONS, TEACMS_VIEW_POLICIES } from "./site-ops.gen.ts";
import { unsafeStorageDbValue, type StorageDbValue } from "@harrhy/orbit/storage";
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
  readonly defaultQuotaBytes?: number;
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
  readonly defaultQuotaBytes?: number;
  readonly sync?: SiteOrbSyncAdapter;
  readonly assets?: SiteOrbAssetsAdapter;
}

export const MAX_TEACMS_PAGE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_SITE_QUOTA_BYTES = 250 * 1024 * 1024;
export const JACK_DEFAULT_SITE_QUOTA_BYTES = 500 * 1024 * 1024;

const utf8Encoder = new TextEncoder();

export function computeTeaCmsPageBytes(page: {
  readonly title: string;
  readonly subtitle: string;
  readonly content: string;
  readonly og_image?: string;
  readonly custom_layout?: string;
}): number {
  const baseBytes = utf8Encoder.encode(
    `${page.title}\n${page.subtitle}\n${page.content}`,
  ).byteLength;
  const metaBytes =
    (page.og_image ? utf8Encoder.encode(page.og_image).byteLength : 0) +
    (page.custom_layout
      ? utf8Encoder.encode(page.custom_layout).byteLength
      : 0);
  return baseBytes + metaBytes;
}

function resolveSiteQuotaBytes(
  db: OrbDatabase<typeof siteSchema>,
  env: SiteOrbEnv | undefined,
): number {
  const row = db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, "quota_bytes"))
    .get();
  const configured = row ? Number(row.value) : NaN;
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  if (
    env?.defaultQuotaBytes !== undefined &&
    Number.isFinite(env.defaultQuotaBytes) &&
    env.defaultQuotaBytes > 0
  ) {
    return env.defaultQuotaBytes;
  }
  if (
    env?.assets?.defaultQuotaBytes !== undefined &&
    Number.isFinite(env.assets.defaultQuotaBytes) &&
    env.assets.defaultQuotaBytes > 0
  ) {
    return env.assets.defaultQuotaBytes;
  }
  return env?.siteId === "jack"
    ? JACK_DEFAULT_SITE_QUOTA_BYTES
    : DEFAULT_SITE_QUOTA_BYTES;
}

function assertSiteStorageWithinQuota(
  db: OrbDatabase<typeof siteSchema>,
  env: SiteOrbEnv | undefined,
  change:
    | { readonly kind: "page"; readonly rkey: string; readonly bytes: number }
    | { readonly kind: "asset"; readonly name: string; readonly bytes: number },
): void {
  const quotaBytes = resolveSiteQuotaBytes(db, env);
  const pages = db.select().from(sitePages).all();
  const assets = db
    .select({ name: siteAssets.name, size_bytes: siteAssets.size_bytes })
    .from(siteAssets)
    .all();
  let pageBytes = 0;
  for (const p of pages) {
    if (change.kind === "page" && p.rkey === change.rkey) continue;
    pageBytes += computeTeaCmsPageBytes(p);
  }
  let assetBytes = 0;
  for (const a of assets) {
    if (change.kind === "asset" && a.name === change.name) continue;
    assetBytes += a.size_bytes;
  }
  if (pageBytes + assetBytes + change.bytes > quotaBytes) {
    const limitLabel =
      quotaBytes >= 1024 * 1024
        ? `${Math.round(quotaBytes / (1024 * 1024))} MB`
        : `${quotaBytes} B`;
    throw new OrbValidationError([
      { message: `Site storage quota (${limitLabel}) exceeded` },
    ]);
  }
}

export function slugifySegment(value: string): string {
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

export const BLOCKED_ASSET_MIME_TYPES = ACTIVE_ASSET_MIME_TYPES;
export const BLOCKED_ASSET_EXTENSIONS = ACTIVE_ASSET_EXTENSIONS;

export function hasBlockedAssetExtension(filename: string): boolean {
  if (isActiveAssetType({ filename })) return true;
  const sanitized = sanitizeAssetPath(filename);
  return Boolean(sanitized && isActiveAssetType({ filename: sanitized }));
}

export function validateTeaCmsAssetUpload(
  filename: string,
  mimeType?: string,
): { ok: true } | { ok: false; status: number; error: string } {
  if (mimeType && isActiveAssetType({ contentType: mimeType })) {
    const baseMime = (
      ContentType.from(mimeType).mediaType ?? mimeType
    ).toLowerCase();
    return {
      ok: false,
      status: 415,
      error: `Unsupported or unsafe asset media type: ${baseMime}`,
    };
  }
  const sanitized = sanitizeAssetPath(filename);
  if (!sanitized) {
    return {
      ok: false,
      status: 400,
      error: "Invalid asset filename",
    };
  }
  for (const candidate of [filename, sanitized]) {
    if (isActiveAssetType({ filename: candidate })) {
      return {
        ok: false,
        status: 415,
        error: `Unsupported or unsafe asset file extension: ${extractAssetExtension(candidate)}`,
      };
    }
  }
  return { ok: true };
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
    if (
      principal.isOperator &&
      !rebac.check("did", principal.did, "owner", "site", SITE_OBJECT_ID)
    ) {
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
      if (!rebac.check("did", principal.did, "owner", "site", SITE_OBJECT_ID)) {
        syncMemberRebacTuple(ctx, principal.did, "owner", "bootstrap");
      }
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

export {
  siteAssets,
  siteMembers,
  sitePages,
  siteSettings,
  TEACMS_OPERATIONS,
  TEACMSPAGE_INITIAL_STATE,
  transitionTeaCMSPage,
  type TeaCMSPageEvent,
  type TeaCMSPageState,
};

export type SitePageRow = typeof sitePages.$inferSelect;
export type SiteAssetRow = typeof siteAssets.$inferSelect;
export type SiteSettingRow = typeof siteSettings.$inferSelect;
export type SiteMemberRow = typeof siteMembers.$inferSelect;

export const SiteOrb = defineOrb({
  id: "harrhy.teacms.site",
  schema: siteSchema,
  rebac: TEACMS_REBAC_MODEL,
  systemId: TEACMS_SYSTEM_ID,
  viewPolicies: TEACMS_VIEW_POLICIES,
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
      z.object({
        rkey: z.string().optional(),
        path: z.string(),
        title: z.string(),
        subtitle: z.string().optional(),
        ogImage: z.string().optional(),
        customLayout: z.string().optional(),
        content: z.string(),
        visibility: z.string().optional(),
        theme: z.string().optional(),
        createdAt: z.string().optional(),
        publishedUri: z.string().optional(),
        spaceUri: z.string().optional(),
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
        const ogImage = input.ogImage ?? existing?.og_image ?? "";
        const customLayout =
          input.customLayout ?? existing?.custom_layout ?? "";
        const nextPageBytes = computeTeaCmsPageBytes({
          title,
          subtitle,
          content: input.content,
          og_image: ogImage,
          custom_layout: customLayout,
        });
        if (nextPageBytes > MAX_TEACMS_PAGE_BYTES) {
          throw new OrbValidationError([
            { message: "Page exceeds 2 MiB size limit" },
          ]);
        }
        assertSiteStorageWithinQuota(ctx.db, env, {
          kind: "page",
          rkey,
          bytes: nextPageBytes,
        });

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

        // Re-check quota synchronously after any async mirrorPageSave before SQLite write.
        assertSiteStorageWithinQuota(ctx.db, env, {
          kind: "page",
          rkey,
          bytes: nextPageBytes,
        });

        const row: SitePageRow = {
          rkey,
          path: routeId,
          title,
          subtitle,
          og_image: ogImage,
          custom_layout: customLayout,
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
      z.object({
        fromRkey: z.string(),
        toPath: z.string(),
        toRkey: z.string().optional(),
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
      z.object({ rkey: z.string() }),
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

    clearPages: siteMethod(z.object({}), (ctx) => {
      const all = ctx.db.select({ rkey: sitePages.rkey }).from(sitePages).all();
      ctx.db.delete(sitePages).run();
      ctx.invalidate("pages");
      return { deleted: all.length };
    }),

    listPickerAssets: siteMethod(z.object({}), async (ctx) => {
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
      z.object({
        name: z.string(),
        mimeType: z.string(),
        sizeBytes: z.number().int().nonnegative(),
        r2Key: z.string(),
        uploadedAt: z.string(),
      }),
      (ctx, input) => {
        const cleanName = sanitizeAssetPath(input.name);
        if (!cleanName) {
          throw new Error("Invalid asset path");
        }
        const check = validateTeaCmsAssetUpload(cleanName, input.mimeType);
        if (!check.ok) {
          throw new Error(check.error);
        }
        let resolvedR2Key = input.r2Key.trim();
        if (ctx.env?.assets) {
          const canonicalKey = ctx.env.assets.buildLocations(
            cleanName,
            cleanName,
          ).toR2Key;
          if (resolvedR2Key && resolvedR2Key !== canonicalKey) {
            throw new Error("Asset storage key mismatch");
          }
          resolvedR2Key = canonicalKey;
        } else if (
          !resolvedR2Key ||
          resolvedR2Key.includes("\0") ||
          resolvedR2Key.startsWith("/") ||
          resolvedR2Key.startsWith("_runtime/") ||
          resolvedR2Key
            .replaceAll("\\", "/")
            .split("/")
            .some((seg) => seg === "." || seg === "..")
        ) {
          throw new Error("Invalid asset storage key");
        }
        assertSiteStorageWithinQuota(ctx.db, ctx.env, {
          kind: "asset",
          name: cleanName,
          bytes: input.sizeBytes,
        });
        const row: SiteAssetRow = {
          name: cleanName,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
          r2_key: unsafeStorageDbValue(resolvedR2Key),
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
      z.object({ name: z.string() }),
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
      z.object({
        fromName: z.string(),
        toName: z.string(),
        toR2Key: z.string().optional(),
        oldUrl: z.string().optional(),
        newUrl: z.string().optional(),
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

        const check = validateTeaCmsAssetUpload(cleanTo, existing.mime_type);
        if (!check.ok) {
          throw new Error(check.error);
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
            r2_key: unsafeStorageDbValue(locations.toR2Key),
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

    clearAssets: siteMethod(z.object({}), (ctx) => {
      const all = ctx.db.select().from(siteAssets).all();
      ctx.db.delete(siteAssets).run();
      ctx.invalidate("assets");
      return { r2Keys: all.map((a) => a.r2_key) };
    }),

    setSetting: siteMethod(
      z.object({ key: z.string(), value: z.string() }),
      (ctx, input) => {
        const principal = ctx.principal;
        const isQuotaKey = input.key.trim().toLowerCase() === "quota_bytes";
        const settingKey = isQuotaKey ? "quota_bytes" : input.key;
        if (isQuotaKey) {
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
          .values({ key: settingKey, value: input.value })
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
      z.object({
        did: z.string(),
        handle: z.string(),
        role: z.enum(["viewer", "editor", "owner"]),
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

    removeMember: siteMethod(z.object({ did: z.string() }), (ctx, input) => {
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
