import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
} from "@harrhy/atproto";
import {
  applySandboxedAssetHeaders,
  jsonResponse,
  redirectToAuthBounce,
} from "@harrhy/orbit/http";
import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import { ContentDisposition } from "remix/headers/content-disposition";
import { HARBOUR_CAPABILITIES } from "../../orbs/harbour/store/index.ts";
import {
  HarbourManageForbidden,
  HarbourManagePage,
  parsePageParam,
  resolveActiveManageTab,
} from "../../views/harbour-manage/index.ts";
import { renderHtml } from "../../views/html.ts";
import {
  buildJobsCsv,
  capSearchQuery,
  collectUsedMediaUrls,
  extForMime,
  filterExportJobs,
  formOptStr,
  formStr,
  harbourMediaUrlForKey,
  InvalidManageInputError,
  isAuthError,
  isBadRequestError,
  isHttpsRequest,
  loadManageSnapshot,
  normalizeHarbourMediaKey,
  parseJobStatusFilter,
  parseTimestampInput,
  withFlashHeaders,
} from "./helpers.ts";
import {
  applyEntityMutationFollowups,
  loadManageActorContext,
  resolvePrimaryPortalRedirect,
  resolveSafeManageReturnPath,
} from "./portal.tsx";
import type { HarbourMediaAsset } from "../../orbs/harbour/store/types.ts";
import {
  ALLOWED_IMAGE_TYPES,
  HARBOUR_MEDIA_PREFIX,
  HARBOUR_PUBLIC_ORIGIN,
  isManageClient,
  MAX_UPLOAD_BYTES,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourManageSessionTools,
  type HarbourRouterOptions,
} from "./types.ts";

const RASTER_MEDIA_KEY_EXT_RE = /\.(?:webp|png|jpe?g|gif|avif)$/i;
const FORBIDDEN_UPLOAD_FILENAME_RE =
  /\.(?:svgz?|x?html?|xml|m?js|cjs|css|php|swf)$/i;

function looksLikeActiveMarkupBytes(buf: ArrayBuffer): boolean {
  const probe = new Uint8Array(buf, 0, Math.min(buf.byteLength, 256));
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(probe)
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith("<svg") ||
    head.startsWith("<?xml") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script") ||
    head.startsWith("<!--")
  );
}

const FRIENDLY_OP_NOTICES: Record<string, string> = {
  moderateJob: "Updated job review status.",
  upsertJob: "Saved job posting.",
  deleteJob: "Deleted job posting.",
  upsertEntity: "Saved directory listing.",
  deleteEntity: "Deleted directory listing.",
  setEntityRelation: "Added member company.",
  removeEntityRelation: "Removed member company.",
  upsertEvent: "Saved event.",
  deleteEvent: "Deleted event.",
  upsertNewsItem: "Saved news item.",
  deleteNewsItem: "Deleted news item.",
  upsertImportSource: "Saved import source.",
  grantRole: "Added team member.",
  revokeRole: "Removed team member.",
  grantCapability: "Enabled site-wide access.",
  revokeCapability: "Disabled site-wide access.",
};

function buildManagePayload(
  op: string,
  form: FormData,
): Record<string, unknown> {
  switch (op) {
    case "moderateJob": {
      const job_id = formStr(form, "job_id");
      const event = formStr(form, "event");
      if (!job_id || !event) {
        throw new InvalidManageInputError(
          "moderateJob requires job_id and event",
        );
      }
      return {
        job_id,
        event,
        reason: formOptStr(form, "reason"),
      };
    }
    case "upsertJob": {
      const entity_id = formStr(form, "entity_id");
      const job_title = formStr(form, "job_title");
      if (!entity_id || !job_title) {
        throw new InvalidManageInputError(
          "upsertJob requires entity_id and job_title",
        );
      }
      const status = formStr(form, "job_status");
      return {
        job_id: formOptStr(form, "job_id") ?? undefined,
        entity_id,
        job_title,
        job_url: formOptStr(form, "job_url"),
        job_description: formOptStr(form, "job_description"),
        job_location: formOptStr(form, "job_location"),
        apply_instructions: formOptStr(form, "apply_instructions"),
        workplace_type: formOptStr(form, "workplace_type"),
        department: formOptStr(form, "department"),
        job_status: status || undefined,
      };
    }
    case "deleteJob": {
      const job_id = formStr(form, "job_id");
      if (!job_id)
        throw new InvalidManageInputError("deleteJob requires job_id");
      return { job_id };
    }
    case "upsertEntity": {
      const entity_slug = formStr(form, "entity_slug");
      const entity_name = formStr(form, "entity_name");
      const entity_kind = formStr(form, "entity_kind") || "company";
      if (!entity_slug || !entity_name) {
        throw new InvalidManageInputError(
          "upsertEntity requires entity_slug and entity_name",
        );
      }
      return {
        entity_id: formOptStr(form, "entity_id") ?? undefined,
        entity_slug,
        entity_name,
        entity_kind,
        entity_website: formOptStr(form, "entity_website"),
        entity_description: formOptStr(form, "entity_description"),
        entity_logo_r2_key: formOptStr(form, "entity_logo_r2_key"),
      };
    }
    case "deleteEntity": {
      const entity_id = formStr(form, "entity_id");
      if (!entity_id) {
        throw new InvalidManageInputError("deleteEntity requires entity_id");
      }
      return { entity_id };
    }
    case "setEntityRelation":
    case "removeEntityRelation": {
      const entity_id = formStr(form, "entity_id");
      const related_entity_id = formStr(form, "related_entity_id");
      const relation_kind = formStr(form, "relation_kind") || "member";
      if (!entity_id || !related_entity_id) {
        throw new InvalidManageInputError(
          `${op} requires entity_id and related_entity_id`,
        );
      }
      return { entity_id, related_entity_id, relation_kind };
    }
    case "upsertEvent": {
      const event_slug = formStr(form, "event_slug");
      const event_title = formStr(form, "event_title");
      const starts_at = parseTimestampInput(
        formStr(form, "starts_at"),
        "starts_at",
      );
      if (!event_slug || !event_title) {
        throw new InvalidManageInputError(
          "upsertEvent requires event_slug and event_title",
        );
      }
      return {
        event_id: formOptStr(form, "event_id") ?? undefined,
        event_slug,
        organizer_entity_id: formOptStr(form, "organizer_entity_id"),
        event_title,
        event_location: formOptStr(form, "event_location"),
        event_url: formOptStr(form, "event_url"),
        cover_r2_key: formOptStr(form, "cover_r2_key"),
        starts_at,
      };
    }
    case "deleteEvent": {
      const event_id = formStr(form, "event_id");
      if (!event_id) {
        throw new InvalidManageInputError("deleteEvent requires event_id");
      }
      return { event_id };
    }
    case "upsertNewsItem": {
      const news_slug = formStr(form, "news_slug");
      const news_title = formStr(form, "news_title");
      if (!news_slug || !news_title) {
        throw new InvalidManageInputError(
          "upsertNewsItem requires news_slug and news_title",
        );
      }
      return {
        news_id: formOptStr(form, "news_id") ?? undefined,
        news_slug,
        entity_id: formOptStr(form, "entity_id"),
        news_title,
        news_url: formOptStr(form, "news_url"),
        cover_r2_key: formOptStr(form, "cover_r2_key"),
        news_kind: formStr(form, "news_kind") || "announcement",
      };
    }
    case "deleteNewsItem": {
      const news_id = formStr(form, "news_id");
      if (!news_id) {
        throw new InvalidManageInputError("deleteNewsItem requires news_id");
      }
      return { news_id };
    }
    case "upsertImportSource": {
      const source_id = formStr(form, "source_id");
      const adapter = formStr(form, "adapter");
      const config_json = formStr(form, "config_json") || "{}";
      if (!source_id || !adapter) {
        throw new InvalidManageInputError(
          "upsertImportSource requires source_id and adapter",
        );
      }
      const enabledRaw = formStr(form, "enabled");
      return {
        source_id,
        adapter,
        entity_id: formOptStr(form, "entity_id"),
        config_json,
        enabled: enabledRaw === "0" ? 0 : 1,
      };
    }
    case "grantRole":
    case "revokeRole": {
      const entity_id = formStr(form, "entity_id");
      const relation = formStr(form, "relation");
      const subject_did = formStr(form, "subject_did");
      if (
        !entity_id ||
        !subject_did ||
        (relation !== "admin" && relation !== "moderator")
      ) {
        throw new InvalidManageInputError(
          `${op} requires entity_id, relation (admin|moderator), and subject_did`,
        );
      }
      return { entity_id, relation, subject_did };
    }
    case "grantCapability":
    case "revokeCapability": {
      const capability = formStr(form, "capability");
      const subject_type = formStr(form, "subject_type") || "entity";
      const subject_id = formStr(form, "subject_id");
      const subject_relation =
        formOptStr(form, "subject_relation") ?? undefined;
      if (
        !(HARBOUR_CAPABILITIES as readonly string[]).includes(capability) ||
        (subject_type !== "did" && subject_type !== "entity") ||
        !subject_id
      ) {
        throw new InvalidManageInputError(
          `${op} requires capability, subject_type (did|entity), and subject_id`,
        );
      }
      return { capability, subject_type, subject_id, subject_relation };
    }
    default:
      throw new InvalidManageInputError(`Unknown HarbourOrb operation: ${op}`);
  }
}

export function createManageActions(
  client: HarbourClient,
  auth: HarbourAuthDeps | undefined,
  sessionTools: HarbourManageSessionTools,
  options?: HarbourRouterOptions,
): Pick<
  HarbourActions,
  | "authCallback"
  | "authLogout"
  | "manage"
  | "manageAction"
  | "manageViewAs"
  | "manageUpload"
  | "manageImageProxy"
  | "manageExportJobsCsv"
  | "manageExportJobsJson"
> {
  return {
    async authCallback({ request }) {
      if (!auth) {
        return new Response("Auth not configured", { status: 404 });
      }
      return handleAuthBounceCallback(request, auth.getSessionSecret());
    },

    async authLogout({ request, url }) {
      const headers = new Headers({
        Location: "/",
        "Cache-Control": "no-store",
      });
      for (const cookie of buildClearSessionCookies(url.origin)) {
        headers.append("Set-Cookie", cookie);
      }
      headers.append(
        "Set-Cookie",
        await sessionTools.serializeViewAsCookie(
          "",
          isHttpsRequest(request, url),
        ),
      );
      return new Response(null, { status: 303, headers });
    },

    async manageUpload({ request }) {
      if (!auth || !isManageClient(client) || !options?.media) {
        return jsonResponse({ error: "Media upload not configured" }, 404);
      }
      const session = await auth.getSession(request);
      if (!session) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const capabilities = await client.getActorCapabilities(session.did);
      const hasAnyAccess =
        capabilities.isSuperadmin ||
        capabilities.systemCapabilities.length > 0 ||
        capabilities.managedEntityIds.length > 0;
      if (!hasAnyAccess) {
        return jsonResponse({ error: "Forbidden" }, 403);
      }
      if (capabilities.isSuperadmin) {
        const activeViewAs = await sessionTools.readViewAsDid(request);
        if (activeViewAs && activeViewAs !== session.did) {
          return jsonResponse(
            { error: "Exit 'View as' preview mode to upload images." },
            403,
          );
        }
      }
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return jsonResponse({ error: "Missing file" }, 400);
      }
      if (FORBIDDEN_UPLOAD_FILENAME_RE.test(file.name ?? "")) {
        return jsonResponse(
          {
            error:
              "Unsupported image format. Use WebP, PNG, JPEG, GIF, or AVIF.",
          },
          400,
        );
      }
      const rawMime = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
      const mime = rawMime || "image/webp";
      if (!ALLOWED_IMAGE_TYPES.has(mime)) {
        return jsonResponse(
          {
            error:
              "Unsupported image format. Use WebP, PNG, JPEG, GIF, or AVIF.",
          },
          400,
        );
      }
      if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
        return jsonResponse(
          { error: "Image must be between 1 byte and 5 MB." },
          400,
        );
      }

      const replaceKeyRaw = formStr(form, "replace_key");
      let targetKey: string | null = null;
      if (replaceKeyRaw) {
        if (!capabilities.canManageEntities && !capabilities.isSuperadmin) {
          return jsonResponse({ error: "Forbidden" }, 403);
        }
        targetKey = normalizeHarbourMediaKey(replaceKeyRaw);
        if (!targetKey || !RASTER_MEDIA_KEY_EXT_RE.test(targetKey)) {
          return jsonResponse({ error: "Invalid replace_key" }, 400);
        }
      }
      if (!targetKey) {
        const folderRaw = formStr(form, "folder") || "uploads";
        const folder =
          folderRaw.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "uploads";
        const slugRaw = formStr(form, "slug") || "image";
        const slug =
          slugRaw
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 48) || "image";
        const suffix = crypto.randomUUID().slice(0, 8);
        targetKey = `${HARBOUR_MEDIA_PREFIX}${folder}/${slug}-${suffix}.${extForMime(mime)}`;
      }
      const bytes = await file.arrayBuffer();
      if (looksLikeActiveMarkupBytes(bytes)) {
        return jsonResponse(
          {
            error:
              "Unsupported image format. Use WebP, PNG, JPEG, GIF, or AVIF.",
          },
          400,
        );
      }
      await options.media.put(targetKey, bytes, mime);
      return jsonResponse({
        key: targetKey,
        url: harbourMediaUrlForKey(targetKey),
      });
    },

    async manageImageProxy({ request, url }) {
      if (!auth || !isManageClient(client)) {
        return new Response("Not found", { status: 404 });
      }
      const session = await auth.getSession(request);
      if (!session) {
        return new Response("Unauthorized", { status: 401 });
      }
      const capabilities = await client.getActorCapabilities(session.did);
      const hasAnyAccess =
        capabilities.isSuperadmin ||
        capabilities.systemCapabilities.length > 0 ||
        capabilities.managedEntityIds.length > 0;
      if (!hasAnyAccess) {
        return new Response("Forbidden", { status: 403 });
      }
      const rawUrl = url.searchParams.get("url")?.trim() ?? "";
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return new Response("Invalid URL", { status: 400 });
      }
      if (
        parsed.origin !== HARBOUR_PUBLIC_ORIGIN ||
        parsed.pathname === "/manage" ||
        parsed.pathname.startsWith("/manage/") ||
        parsed.pathname.startsWith("/_auth/")
      ) {
        return new Response("Forbidden origin", { status: 403 });
      }
      const upstream = await fetch(parsed.toString(), {
        signal: request.signal,
        redirect: "manual",
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        return new Response("Redirects not allowed", { status: 403 });
      }
      if (!upstream.ok) {
        return new Response("Upstream image unavailable", {
          status: upstream.status,
        });
      }
      const rawContentType = upstream.headers.get("Content-Type") ?? "";
      const baseMime = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_IMAGE_TYPES.has(baseMime)) {
        return new Response("Unsupported upstream content type", {
          status: 415,
        });
      }
      return new Response(upstream.body, {
        status: 200,
        headers: applySandboxedAssetHeaders(new Headers(), {
          contentType: baseMime,
          cacheControl: { private: true, maxAge: 300 },
        }),
      });
    },

    async manage({ request, url }) {
      const ctx = await loadManageActorContext(
        client,
        auth,
        sessionTools,
        request,
        url,
      );
      if ("response" in ctx) return ctx.response;

      const { session, effectiveDid, memberDirectory, snapshot, viewAs } = ctx;
      const hasAnyAccess =
        snapshot.capabilities.isSuperadmin ||
        snapshot.capabilities.systemCapabilities.length > 0 ||
        snapshot.capabilities.managedEntityIds.length > 0;
      if (!hasAnyAccess) {
        return renderHtml(
          <HarbourManageForbidden
            actorDid={effectiveDid}
            actorHandle={
              effectiveDid === session.did ? session.handle : undefined
            }
          />,
          403,
        );
      }

      const hasSiteWideAccess =
        snapshot.capabilities.isSuperadmin ||
        snapshot.capabilities.systemCapabilities.length > 0;
      if (!hasSiteWideAccess) {
        const portalRedirect = resolvePrimaryPortalRedirect(snapshot, url);
        if (portalRedirect) return portalRedirect;
      }

      const sp = url.searchParams;
      const flash = await sessionTools.readAndConsumeFlash(request);
      const activeTab = resolveActiveManageTab(
        sp.get("tab"),
        snapshot.capabilities,
      );
      const jobStatusFilter = parseJobStatusFilter(sp.get("status"));
      let analytics: AnalyticsSummaryData | null = null;
      if (
        (activeTab === "overview" || activeTab === "analytics") &&
        snapshot.capabilities.canReadAnalytics &&
        options?.fetchAnalytics
      ) {
        try {
          analytics = await options.fetchAnalytics(14);
        } catch {
          analytics = null;
        }
      }
      let mediaAssets: HarbourMediaAsset[] = [];
      if (
        activeTab === "media" &&
        snapshot.capabilities.canManageEntities &&
        options?.media
      ) {
        try {
          mediaAssets = await options.media.list();
        } catch {
          mediaAssets = [];
        }
      }
      const htmlRes = await renderHtml(
        <HarbourManagePage
          actorDid={effectiveDid}
          actorHandle={
            effectiveDid === session.did ? session.handle : undefined
          }
          activeTab={activeTab}
          jobStatusFilter={jobStatusFilter}
          entityKindFilter={sp.get("kind")?.trim() || undefined}
          mediaFilter={sp.get("filter")?.trim() || undefined}
          searchQuery={capSearchQuery(sp.get("q"))}
          page={parsePageParam(sp.get("page"))}
          editId={sp.get("edit")?.trim() || undefined}
          isNew={sp.get("new") === "1"}
          selectedEntityId={sp.get("entity")?.trim() || undefined}
          notice={flash.notice}
          error={flash.error}
          snapshot={snapshot}
          analytics={analytics}
          mediaAssets={mediaAssets}
          memberDirectory={memberDirectory}
          requestUrl={url}
          viewAs={viewAs}
        />,
      );
      return withFlashHeaders(htmlRes, flash.setCookie);
    },

    async manageViewAs({ request, url }) {
      if (!auth || !isManageClient(client)) {
        return new Response("Manage workbench not configured", {
          status: 404,
        });
      }
      const session = await auth.getSession(request);
      if (!session) {
        return redirectToAuthBounce(
          auth.getAuthOrigin(url),
          new URL("/manage", url.origin).href,
        );
      }
      const realCaps = await client.getActorCapabilities(session.did);
      if (!realCaps.isSuperadmin) {
        return new Response("Forbidden", { status: 403 });
      }
      const form = await request.formData();
      const asDid = formStr(form, "as_did");
      const safeReturnTo = resolveSafeManageReturnPath(
        formStr(form, "return_to"),
      );
      const setCookie = await sessionTools.serializeViewAsCookie(
        asDid,
        isHttpsRequest(request, url),
      );
      const targetLocation = asDid ? "/manage" : safeReturnTo;
      return new Response(null, {
        status: 303,
        headers: {
          Location: targetLocation,
          "Set-Cookie": setCookie,
          "Cache-Control": "no-store",
        },
      });
    },

    async manageExportJobsCsv({ request, url }) {
      if (!auth || !isManageClient(client)) {
        return new Response("Manage workbench not configured", {
          status: 404,
        });
      }
      const session = await auth.getSession(request);
      if (!session) {
        return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
      }
      const snapshot = await loadManageSnapshot(client, session.did);
      const hasAccess =
        snapshot.capabilities.isSuperadmin ||
        snapshot.capabilities.canManageJobs ||
        snapshot.capabilities.managedEntityIds.length > 0;
      if (!hasAccess) {
        return new Response("Forbidden", { status: 403 });
      }
      const filtered = filterExportJobs(snapshot.jobs, url.searchParams);
      const csv = buildJobsCsv(filtered);
      const dateStamp = new Date().toISOString().slice(0, 10);
      return new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": new ContentDisposition({
            type: "attachment",
            filename: `silicon-harbour-jobs-${dateStamp}.csv`,
          }).toString(),
          "Cache-Control": "no-store",
        },
      });
    },

    async manageExportJobsJson({ request, url }) {
      if (!auth || !isManageClient(client)) {
        return new Response("Manage workbench not configured", {
          status: 404,
        });
      }
      const session = await auth.getSession(request);
      if (!session) {
        return redirectToAuthBounce(auth.getAuthOrigin(url), url.toString());
      }
      const snapshot = await loadManageSnapshot(client, session.did);
      const hasAccess =
        snapshot.capabilities.isSuperadmin ||
        snapshot.capabilities.canManageJobs ||
        snapshot.capabilities.managedEntityIds.length > 0;
      if (!hasAccess) {
        return new Response("Forbidden", { status: 403 });
      }
      const filtered = filterExportJobs(snapshot.jobs, url.searchParams);
      return new Response(
        JSON.stringify({ items: filtered, count: filtered.length }, null, 2),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    },

    async manageAction({ request, url }) {
      if (!auth || !isManageClient(client)) {
        return new Response("Manage workbench not configured", {
          status: 404,
        });
      }
      const session = await auth.getSession(request);
      if (!session) {
        return redirectToAuthBounce(
          auth.getAuthOrigin(url),
          new URL("/manage", url.origin).href,
        );
      }
      const form = await request.formData();
      const op = formStr(form, "op");
      const tab = formStr(form, "tab") || "jobs";
      const status = formStr(form, "status");
      const filter = formStr(form, "filter");
      const kind = formStr(form, "kind");
      const q = capSearchQuery(formStr(form, "q")) ?? "";
      const page = parsePageParam(formStr(form, "page"));
      const entity = formStr(form, "entity");
      const returnPath = resolveSafeManageReturnPath(
        formStr(form, "return_to"),
      );
      const isHttps = isHttpsRequest(request, url);
      const activeViewAs = await sessionTools.readViewAsDid(request);
      if (activeViewAs && activeViewAs !== session.did) {
        const realCaps = await client.getActorCapabilities(session.did);
        if (realCaps.isSuperadmin) {
          return sessionTools.redirectWithFlash(
            returnPath,
            {
              error: "Exit 'View as' preview mode to make changes.",
            },
            isHttps,
          );
        }
      }
      if (op === "deleteMediaAsset" || op === "pruneUnusedMedia") {
        const capabilities = await client.getActorCapabilities(session.did);
        if (!capabilities.canManageEntities && !capabilities.isSuperadmin) {
          return new Response("Forbidden", { status: 403 });
        }
        if (!options?.media) {
          return new Response("Media storage not configured", {
            status: 404,
          });
        }
        const snapshot = await loadManageSnapshot(client, session.did);
        const usedUrls = collectUsedMediaUrls(snapshot);
        const redirectUrl = new URL(returnPath, url.origin);
        redirectUrl.searchParams.set("tab", "media");
        if (filter) redirectUrl.searchParams.set("filter", filter);

        if (op === "deleteMediaAsset") {
          const key = normalizeHarbourMediaKey(formStr(form, "key"));
          if (!key) {
            return new Response("Invalid media key", { status: 400 });
          }
          const assetUrl = harbourMediaUrlForKey(key);
          if (usedUrls.has(assetUrl)) {
            return sessionTools.redirectWithFlash(
              redirectUrl.toString(),
              {
                error:
                  "Cannot delete an image while it is still used by a listing, event, or story.",
              },
              isHttps,
            );
          }
          await options.media.delete(key);
          return sessionTools.redirectWithFlash(
            redirectUrl.toString(),
            {
              notice: "Deleted unused image.",
            },
            isHttps,
          );
        }

        const allAssets = await options.media.list();
        const unused = allAssets.filter((a) => !usedUrls.has(a.url));
        for (const asset of unused) {
          await options.media.delete(asset.key);
        }
        return sessionTools.redirectWithFlash(
          redirectUrl.toString(),
          {
            notice:
              unused.length === 0
                ? "No unused images to prune."
                : `Pruned ${unused.length} unused ${unused.length === 1 ? "image" : "images"}.`,
          },
          isHttps,
        );
      }

      let payload: Record<string, unknown>;
      let mutateResult: unknown;
      let redirectKind = kind;
      const addTag = formStr(form, "add_tag").toLowerCase();
      try {
        payload = buildManagePayload(op, form);
        mutateResult = await client.mutate(op, session.did, payload);
        if (op === "moderateJob" && addTag === "non-technical") {
          const jobId = String(payload.job_id);
          const allJobs = await client.queryJobs({
            status: "all",
            limit: 2000,
          });
          const targetJob = allJobs.find((j) => j.job_id === jobId);
          if (targetJob) {
            const nextTags = Array.from(
              new Set([...targetJob.tags, "non-technical"]),
            );
            await client.mutate("setEntityTags", session.did, {
              entityKind: "job",
              entityId: jobId,
              scopeEntityId: targetJob.entity_id,
              tagSlugs: nextTags,
            });
          }
        }
        if (op === "upsertEntity") {
          redirectKind = await applyEntityMutationFollowups(
            client,
            session.did,
            form,
            payload,
            mutateResult,
            kind,
          );
        }
      } catch (err) {
        if (isAuthError(err)) {
          return new Response(err.message, {
            status: 403,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
        if (isBadRequestError(err)) {
          return new Response(err.message, {
            status: 400,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
        throw err;
      }

      const redirectUrl = new URL(returnPath, url.origin);
      redirectUrl.searchParams.set("tab", tab);
      if (tab === "jobs" && status) {
        redirectUrl.searchParams.set("status", status);
      }
      if (filter) redirectUrl.searchParams.set("filter", filter);
      if (redirectKind) redirectUrl.searchParams.set("kind", redirectKind);
      if (q) redirectUrl.searchParams.set("q", q);
      if (page > 1) redirectUrl.searchParams.set("page", String(page));
      if (entity) redirectUrl.searchParams.set("entity", entity);
      return sessionTools.redirectWithFlash(
        redirectUrl.toString(),
        {
          notice: FRIENDLY_OP_NOTICES[op] ?? "Changes saved.",
        },
        isHttps,
      );
    },
  };
}
