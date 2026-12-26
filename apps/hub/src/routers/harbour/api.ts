import { jsonResponse } from "@harrhy/orbit/http";
import { HARBOUR_OPERATIONS } from "../../orbs/harbour-ops.gen.ts";
import type { EnrichedHarbourEntity } from "../../orbs/harbour/store/index.ts";
import {
  capSearchQuery,
  paginateItems,
  parseBoolParam,
  parsePaginationParams,
  resolveAffiliationParam,
} from "./helpers.ts";
import type { HarbourActions, HarbourClient } from "./types.ts";

async function listEntitiesResponse(
  client: HarbourClient,
  url: URL,
  defaultKind?: string,
): Promise<Response> {
  const sp = url.searchParams;
  const page = parsePaginationParams(sp, 20, 100);
  const all = await client.queryEntities({
    kind: sp.get("kind")?.trim() || defaultKind,
    affiliation: resolveAffiliationParam(sp),
    tag: sp.get("tag")?.trim() || undefined,
    q: capSearchQuery(sp.get("q")),
    limit: 2000,
  });
  const paged = paginateItems(all, page);
  return jsonResponse({
    items: paged.items,
    count: paged.items.length,
    total: paged.total,
    limit: paged.limit,
    offset: paged.offset,
    hasMore: paged.hasMore,
    pagination: {
      total: paged.total,
      limit: paged.limit,
      offset: paged.offset,
      hasMore: paged.hasMore,
    },
  });
}

async function entityDetailJsonResponse(
  client: HarbourClient,
  rawSlug: string | undefined,
  expectedKind?: string,
): Promise<Response> {
  const slug = (rawSlug ?? "").trim().toLowerCase();
  const [allEntities, relations] = await Promise.all([
    client.queryEntities({ limit: 2000 }),
    client.queryEntityRelations
      ? client.queryEntityRelations()
      : Promise.resolve([]),
  ]);
  const entity =
    (expectedKind
      ? allEntities.find(
          (e) => e.entity_slug === slug && e.entity_kind === expectedKind,
        )
      : undefined) ?? allEntities.find((e) => e.entity_slug === slug);
  if (!entity) {
    return jsonResponse({ error: "Not found" }, 404);
  }
  const [jobs, events] = await Promise.all([
    client.queryJobs({
      entitySlug: entity.entity_slug,
      status: "published",
      limit: 100,
    }),
    client.queryEvents({
      entitySlug: entity.entity_slug,
      limit: 100,
    }),
  ]);
  const entityById = new Map(allEntities.map((e) => [e.entity_id, e]));
  const companies =
    entity.entity_kind === "technology"
      ? relations
          .filter(
            (r) =>
              r.relation_kind === "uses_technology" &&
              r.related_entity_id === entity.entity_id,
          )
          .map((r) => entityById.get(r.entity_id))
          .filter((e): e is EnrichedHarbourEntity => Boolean(e))
      : undefined;
  return jsonResponse({
    item: entity,
    jobs,
    events,
    ...(companies ? { companies } : {}),
  });
}

export function createApiActions(
  client: HarbourClient,
): Pick<
  HarbourActions,
  | "apiJobs"
  | "apiJobDetail"
  | "apiEntities"
  | "apiEntityDetail"
  | "apiOrganizations"
  | "apiCompanies"
  | "apiCompanyDetail"
  | "apiGroups"
  | "apiGroupDetail"
  | "apiEducation"
  | "apiEducationDetail"
  | "apiEvents"
  | "apiEventDetail"
  | "apiNews"
  | "apiNewsDetail"
  | "apiPeople"
  | "apiPersonDetail"
  | "apiProjects"
  | "apiProjectDetail"
  | "apiProducts"
  | "apiProductDetail"
  | "apiTechnologies"
  | "apiTechnologyDetail"
  | "apiOperations"
> {
  return {
    async apiJobs({ url }) {
      const sp = url.searchParams;
      const page = parsePaginationParams(sp, 20, 100);
      const rawAll = await client.queryJobs({
        affiliation: resolveAffiliationParam(sp),
        entitySlug:
          sp.get("entity")?.trim() ||
          sp.get("company")?.trim() ||
          sp.get("org")?.trim() ||
          undefined,
        entityTag:
          sp.get("entityTag")?.trim() ||
          sp.get("companyTag")?.trim() ||
          undefined,
        tag: sp.get("tag")?.trim() || undefined,
        techBoard: parseBoolParam(sp.get("techBoard")),
        // Public API strictly exposes published jobs so pending/hidden/rejected/blocked never leak.
        status: "published",
        q: capSearchQuery(sp.get("q")),
        limit: 2000,
      });
      const paged = paginateItems(rawAll, page);
      const items = paged.items.map((j) => ({
        ...j,
        hosted_url: `/jobs/${encodeURIComponent(j.job_id)}`,
      }));
      return jsonResponse({
        items,
        count: items.length,
        total: paged.total,
        limit: paged.limit,
        offset: paged.offset,
        hasMore: paged.hasMore,
        pagination: {
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
        },
      });
    },

    async apiJobDetail({ params }) {
      const id = (params.id ?? "").trim();
      const items = await client.queryJobs({
        status: "published",
        limit: 500,
      });
      const item = items.find(
        (j) => j.job_id === id || j.job_id === `job-${id}`,
      );
      if (!item) return jsonResponse({ error: "Not found" }, 404);
      return jsonResponse({ item });
    },

    apiEntities({ url }) {
      return listEntitiesResponse(client, url);
    },

    apiEntityDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug);
    },

    apiOrganizations({ url }) {
      return listEntitiesResponse(client, url);
    },

    apiCompanies({ url }) {
      return listEntitiesResponse(client, url, "company");
    },

    apiCompanyDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "company");
    },

    apiGroups({ url }) {
      return listEntitiesResponse(client, url, "group");
    },

    apiGroupDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "group");
    },

    apiEducation({ url }) {
      return listEntitiesResponse(client, url, "education");
    },

    apiEducationDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "education");
    },

    apiPeople({ url }) {
      return listEntitiesResponse(client, url, "person");
    },

    apiPersonDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "person");
    },

    apiProjects({ url }) {
      return listEntitiesResponse(client, url, "project");
    },

    apiProjectDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "project");
    },

    apiProducts({ url }) {
      return listEntitiesResponse(client, url, "product");
    },

    apiProductDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "product");
    },

    apiTechnologies({ url }) {
      return listEntitiesResponse(client, url, "technology");
    },

    apiTechnologyDetail({ params }) {
      return entityDetailJsonResponse(client, params.slug, "technology");
    },

    async apiEvents({ url }) {
      const sp = url.searchParams;
      const page = parsePaginationParams(sp, 20, 100);
      const q = capSearchQuery(sp.get("q"))?.toLowerCase();
      const rawAll = await client.queryEvents({
        affiliation: resolveAffiliationParam(sp),
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        upcomingOnly: parseBoolParam(sp.get("upcoming")),
        limit: 2000,
      });
      const all = q
        ? rawAll.filter(
            (ev) =>
              ev.event_title.toLowerCase().includes(q) ||
              (ev.organizer_name ?? "").toLowerCase().includes(q) ||
              (ev.event_location ?? "").toLowerCase().includes(q) ||
              (ev.event_description ?? "").toLowerCase().includes(q),
          )
        : rawAll;
      const paged = paginateItems(all, page);
      return jsonResponse({
        items: paged.items,
        count: paged.items.length,
        total: paged.total,
        limit: paged.limit,
        offset: paged.offset,
        hasMore: paged.hasMore,
        pagination: {
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
        },
      });
    },

    async apiEventDetail({ params }) {
      const slug = (params.slug ?? "").trim().toLowerCase();
      const items = await client.queryEvents({ limit: 500 });
      const item = items.find((e) => e.event_slug === slug);
      if (!item) return jsonResponse({ error: "Not found" }, 404);
      return jsonResponse({ item });
    },

    async apiNews({ url }) {
      const sp = url.searchParams;
      const page = parsePaginationParams(sp, 20, 100);
      const q = capSearchQuery(sp.get("q"))?.toLowerCase();
      const rawAll = await client.queryNews({
        affiliation: resolveAffiliationParam(sp),
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        kind: sp.get("kind")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        limit: 2000,
      });
      const all = q
        ? rawAll.filter(
            (n) =>
              n.news_title.toLowerCase().includes(q) ||
              (n.news_excerpt ?? "").toLowerCase().includes(q) ||
              (n.entity_name ?? "").toLowerCase().includes(q),
          )
        : rawAll;
      const paged = paginateItems(all, page);
      return jsonResponse({
        items: paged.items,
        count: paged.items.length,
        total: paged.total,
        limit: paged.limit,
        offset: paged.offset,
        hasMore: paged.hasMore,
        pagination: {
          total: paged.total,
          limit: paged.limit,
          offset: paged.offset,
          hasMore: paged.hasMore,
        },
      });
    },

    async apiNewsDetail({ params }) {
      const slug = (params.slug ?? "").trim().toLowerCase();
      const items = await client.queryNews({ limit: 500 });
      const item = items.find((n) => n.news_slug === slug);
      if (!item) return jsonResponse({ error: "Not found" }, 404);
      return jsonResponse({ item });
    },

    apiOperations() {
      const operations = Object.values(HARBOUR_OPERATIONS);
      return jsonResponse({
        operations,
        count: operations.length,
      });
    },
  };
}
