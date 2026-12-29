import { isSafeRelativeRedirectPath, type PdsSession } from "@harrhy/atproto";
import { redirectToAuthBounce } from "@harrhy/orbit/http";
import type {
  EnrichedHarbourEntity,
  HarbourManageSnapshot,
} from "../../orbs/harbour/store/index.ts";
import {
  HarbourManageForbidden,
  HarbourManagePage,
  parsePageParam,
  resolveActivePortalTab,
} from "../../views/harbour-manage/index.ts";
import { renderHtml } from "../../views/html.ts";
import {
  buildMemberDirectory,
  buildViewAsState,
  capSearchQuery,
  formStr,
  loadManageSnapshot,
  loadViewAsAccountsForSuperadmin,
  parseJobStatusFilter,
  parseMemberFilter,
  withFlashHeaders,
} from "./helpers.ts";
import {
  HARBOUR_PUBLIC_ORIGIN,
  isManageClient,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourManageClient,
  type HarbourManageSessionTools,
  type HarbourMemberDirectory,
  type HarbourViewAsState,
} from "./types.ts";

export function resolveSafeManageReturnPath(rawReturnTo: string): string {
  const trimmed = rawReturnTo.trim();
  if (!isSafeRelativeRedirectPath(trimmed)) return "/manage";
  try {
    const parsed = new URL(trimmed, HARBOUR_PUBLIC_ORIGIN);
    if (
      parsed.origin === HARBOUR_PUBLIC_ORIGIN &&
      (parsed.pathname === "/manage" || parsed.pathname.startsWith("/manage/"))
    ) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Fall back to /manage
  }
  return "/manage";
}

/**
 * When an entity-only moderator/admin (without site-wide access) visits `/manage`,
 * resolves their primary root entity and redirects to `/manage/:slug`.
 */
export function resolvePrimaryPortalRedirect(
  snapshot: HarbourManageSnapshot,
  url: URL,
): Response | null {
  const managedSet = new Set(snapshot.capabilities.managedEntityIds);
  const childEntityIds = new Set(
    snapshot.relations
      .filter((r) => managedSet.has(r.related_entity_id))
      .map((r) => r.entity_id),
  );
  const rootCandidates = [
    ...snapshot.capabilities.adminEntityIds,
    ...snapshot.capabilities.moderatorEntityIds,
    ...snapshot.capabilities.managedEntityIds,
  ];
  const primaryId =
    rootCandidates.find((id) => !childEntityIds.has(id)) ?? rootCandidates[0];
  const primaryEntity = snapshot.entities.find(
    (e) => e.entity_id === primaryId,
  );
  if (!primaryEntity) return null;

  const portalUrl = new URL(`/manage/${primaryEntity.entity_slug}`, url.origin);
  const sp = url.searchParams;
  for (const key of ["tab", "status", "q", "edit"]) {
    const val = sp.get(key);
    if (val) portalUrl.searchParams.set(key, val);
  }
  return Response.redirect(portalUrl.toString(), 302);
}

function resolvePortalEntityForActor(
  snapshot: HarbourManageSnapshot,
  rawSlug: string | undefined,
): EnrichedHarbourEntity | null {
  const slug = (rawSlug ?? "").trim().toLowerCase();
  const portalEntity = snapshot.entities.find((e) => e.entity_slug === slug);
  if (!portalEntity) return null;
  const canAccessPortal =
    snapshot.capabilities.isSuperadmin ||
    snapshot.capabilities.managedEntityIds.includes(portalEntity.entity_id);
  return canAccessPortal ? portalEntity : null;
}

/**
 * Applies entity-scoped follow-up mutations (tags, tech category, and `built_by`
 * relations) submitted alongside an `upsertEntity` form from either an entity
 * portal (`/manage/:slug`) or the admin workbench (`/manage`).
 */
export async function applyEntityMutationFollowups(
  client: HarbourManageClient,
  actorDid: string,
  form: FormData,
  payload: Record<string, unknown>,
  mutateResult: unknown,
  fallbackKind: string,
): Promise<string> {
  const savedKind = String(payload.entity_kind || fallbackKind || "company");
  const savedId =
    (mutateResult &&
    typeof mutateResult === "object" &&
    "entity_id" in mutateResult
      ? String((mutateResult as { entity_id: unknown }).entity_id)
      : null) ??
    (payload.entity_id ? String(payload.entity_id) : null) ??
    `${savedKind}-${String(payload.entity_slug)}`;

  if (formStr(form, "entity_tags_submitted") === "1") {
    const rawCsv = formStr(form, "entity_tags_csv");
    const tagSlugs = rawCsv
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (
      savedKind === "company" &&
      formStr(form, "is_tech_company") === "1" &&
      !tagSlugs.includes("tech-company")
    ) {
      tagSlugs.push("tech-company");
    }
    const techCat = formStr(form, "tech_category").toLowerCase();
    if (savedKind === "technology" && techCat && !tagSlugs.includes(techCat)) {
      tagSlugs.push(techCat);
    }
    await client.mutate("setEntityTags", actorDid, {
      entityKind: "entity",
      entityId: savedId,
      scopeEntityId: savedId,
      tagSlugs,
    });
  }

  const builtBy = formStr(form, "built_by_entity_id");
  if ((savedKind === "project" || savedKind === "product") && builtBy) {
    await client.mutate("setEntityRelation", actorDid, {
      entity_id: savedId,
      related_entity_id: builtBy,
      relation_kind: "built_by",
    });
  }

  return savedKind;
}

export async function loadManageActorContext(
  client: HarbourClient,
  auth: HarbourAuthDeps | undefined,
  sessionTools: HarbourManageSessionTools,
  request: Request,
  url: URL,
): Promise<
  | { response: Response }
  | {
      manageClient: HarbourManageClient;
      session: PdsSession;
      effectiveDid: string;
      memberDirectory: HarbourMemberDirectory;
      snapshot: HarbourManageSnapshot;
      viewAs: HarbourViewAsState | undefined;
    }
> {
  if (!auth || !isManageClient(client)) {
    return {
      response: new Response("Manage workbench not configured", {
        status: 404,
      }),
    };
  }
  const session = await auth.getSession(request);
  if (!session) {
    return {
      response: redirectToAuthBounce(auth.getAuthOrigin(url), url.toString()),
    };
  }
  const realCaps = await client.getActorCapabilities(session.did);
  const requestedAsDid = realCaps.isSuperadmin
    ? await sessionTools.readViewAsDid(request)
    : null;
  const effectiveDid =
    requestedAsDid && requestedAsDid !== session.did
      ? requestedAsDid
      : session.did;
  const memberDirectory = buildMemberDirectory(session);
  const [snapshot, viewAsAccounts] = await Promise.all([
    loadManageSnapshot(client, effectiveDid),
    realCaps.isSuperadmin
      ? loadViewAsAccountsForSuperadmin(client, session.did)
      : Promise.resolve(null),
  ]);
  const viewAs = viewAsAccounts
    ? buildViewAsState(
        viewAsAccounts,
        session.did,
        requestedAsDid,
        `${url.pathname}${url.search}`,
        memberDirectory,
      )
    : undefined;
  return {
    manageClient: client,
    session,
    effectiveDid,
    memberDirectory,
    snapshot,
    viewAs,
  };
}

export function createPortalActions(
  client: HarbourClient,
  auth: HarbourAuthDeps | undefined,
  sessionTools: HarbourManageSessionTools,
): Pick<HarbourActions, "managePortal"> {
  return {
    async managePortal({ request, url, params }) {
      const ctx = await loadManageActorContext(
        client,
        auth,
        sessionTools,
        request,
        url,
      );
      if ("response" in ctx) return ctx.response;

      const { session, effectiveDid, memberDirectory, snapshot, viewAs } = ctx;
      const portalEntity = resolvePortalEntityForActor(snapshot, params.slug);
      if (!portalEntity) {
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

      const flash = await sessionTools.readAndConsumeFlash(request);
      const sp = url.searchParams;
      const activeTab = resolveActivePortalTab(
        sp.get("tab"),
        portalEntity,
        snapshot,
      );
      const jobStatusFilter = parseJobStatusFilter(sp.get("status"));
      const htmlRes = await renderHtml(
        <HarbourManagePage
          actorDid={effectiveDid}
          actorHandle={
            effectiveDid === session.did ? session.handle : undefined
          }
          activeTab={activeTab}
          portalEntity={portalEntity}
          jobStatusFilter={jobStatusFilter}
          memberFilter={parseMemberFilter(sp.get("filter"))}
          searchQuery={capSearchQuery(sp.get("q"))}
          page={parsePageParam(sp.get("page"))}
          editId={sp.get("edit")?.trim() || undefined}
          isNew={sp.get("new") === "1"}
          notice={flash.notice}
          error={flash.error}
          snapshot={snapshot}
          memberDirectory={memberDirectory}
          requestUrl={url}
          viewAs={viewAs}
        />,
      );
      return withFlashHeaders(htmlRes, flash.setCookie);
    },
  };
}
