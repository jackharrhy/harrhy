import {
  applySandboxedAssetHeaders,
  escapeXml,
  jsonResponse,
  renderRssXml,
  rssResponse,
  toRssDate,
} from "@harrhy/orbit/http";
import { ContentDisposition } from "remix/headers/content-disposition";
import {
  parseTechEvidence,
  type HarbourTechEvidence,
} from "../../lib/harbour-tech-icons.ts";
import { parseUserAgent } from "../../telemetry-enrichment.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
} from "../../orbs/harbour/store/index.ts";
import {
  DIRECTORY_CATEGORIES,
  DIRECTORY_CATEGORY_TO_KIND,
  entityDetailHref,
  eventOccursOnDateKey,
  findPeopleReferencingEntity,
  isEventPast,
  isEventUpcoming,
  HarbourAboutPage,
  HarbourApiPage,
  HarbourDirectoryPage,
  HarbourEntityDetailPage,
  HarbourEventDetailPage,
  HarbourEventsPage,
  HarbourHomePage,
  HarbourJobDetailPage,
  HarbourJobsPage,
  HarbourJobSubmitPage,
  HarbourNewsDetailPage,
  HarbourNewsPage,
  HarbourSitemapPage,
  HarbourStayConnectedPage,
  type HarbourEventsFilterMode,
} from "../../views/harbour.tsx";
import { normalizeExternalHref } from "../../views/harbour/helpers.ts";
import { renderHtml } from "../../views/html.ts";
import {
  capSearchQuery,
  formatIcsDate,
  formOptStr,
  formStr,
  normalizeHarbourMediaKey,
  paginateItems,
  parseBoolParam,
  parseLimit,
  parsePaginationParams,
  resolveAffiliationParam,
  selectHomeSpotlights,
} from "./helpers.ts";
import { HARBOUR_MCP_AUTH_TOOL_NAMES, HARBOUR_MCP_TOOLS } from "./mcp.ts";
import {
  harbourRoutes,
  type HarbourActions,
  type HarbourAuthDeps,
  type HarbourClient,
  type HarbourRouterOptions,
} from "./types.ts";

async function serveStaticHarbourAsset(
  request: Request,
  url: URL,
  options?: HarbourRouterOptions,
): Promise<Response> {
  if (!options?.fetchStaticAsset) {
    return new Response("Not found", { status: 404 });
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return new Response("Bad path", { status: 400 });
  }
  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.split("/").some((seg) => seg === "..")
  ) {
    return new Response("Bad path", { status: 400 });
  }
  const scopedUrl = new URL(url.toString());
  scopedUrl.pathname = `/harbour${decoded}`;
  return options.fetchStaticAsset(new Request(scopedUrl, request));
}

function sanitizeIcsLineValue(raw: string): string {
  let out = "";
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (!prevSpace) {
        out += " ";
        prevSpace = true;
      }
    } else {
      out += raw[i]!;
      prevSpace = false;
    }
  }
  return out.trim();
}

async function renderDirectoryForKind(
  client: HarbourClient,
  url: URL,
  defaultKind = "company",
): Promise<Response> {
  const sp = url.searchParams;
  const kind = sp.get("kind")?.trim().toLowerCase() || defaultKind;
  const affiliation = resolveAffiliationParam(sp);
  const q = capSearchQuery(sp.get("q"));

  const [entities, allEntities, techRelations] = await Promise.all([
    client.queryEntities({
      kind,
      affiliation,
      q,
      limit: 2000,
    }),
    client.queryEntities({ limit: 2000 }),
    kind === "technology" && client.queryEntityRelations
      ? client.queryEntityRelations()
      : Promise.resolve([]),
  ]);

  const techCompanies: Record<string, EnrichedHarbourEntity[]> = {};
  if (kind === "technology" && techRelations.length > 0) {
    const companyById = new Map(
      allEntities
        .filter((c) => c.entity_kind === "company")
        .map((c) => [c.entity_id, c]),
    );
    for (const rel of techRelations) {
      if (rel.relation_kind !== "uses_technology") continue;
      const company = companyById.get(rel.entity_id);
      if (!company) continue;
      (techCompanies[rel.related_entity_id] ??= []).push(company);
    }
  }

  const dirBasePath =
    kind === "company"
      ? "/directory/companies"
      : kind === "group"
        ? "/directory/groups"
        : kind === "education"
          ? "/directory/education"
          : kind === "person"
            ? "/directory/people"
            : kind === "product"
              ? "/directory/products"
              : kind === "project"
                ? "/directory/projects"
                : "/directory/technologies";
  const paged =
    kind === "technology"
      ? null
      : paginateItems(entities, parsePaginationParams(sp, 24, 100));

  return renderHtml(
    <HarbourDirectoryPage
      entities={paged ? paged.items : entities}
      allEntities={allEntities}
      techCompanies={techCompanies}
      pagination={
        paged
          ? {
              total: paged.total,
              limit: paged.limit,
              offset: paged.offset,
              basePath: dirBasePath,
              query: {
                q,
                affiliation,
              },
            }
          : undefined
      }
      filters={{ kind, affiliation, q }}
    />,
  );
}

async function renderEntityDetailForSlug(
  client: HarbourClient,
  rawSlug: string,
  preferredKind?: string,
): Promise<Response> {
  const slug = rawSlug.trim().toLowerCase();
  const [allEntities, relations, directJobs, allEvents] = await Promise.all([
    client.queryEntities({ limit: 2000 }),
    client.queryEntityRelations
      ? client.queryEntityRelations()
      : Promise.resolve([]),
    client.queryJobs({
      entitySlug: slug,
      status: "published",
      limit: 200,
    }),
    client.queryEvents({ limit: 500 }),
  ]);

  const entity =
    (preferredKind
      ? allEntities.find(
          (e) => e.entity_slug === slug && e.entity_kind === preferredKind,
        )
      : undefined) ?? allEntities.find((e) => e.entity_slug === slug);
  if (!entity) {
    return new Response("Entity not found", { status: 404 });
  }

  const entityById = new Map(allEntities.map((e) => [e.entity_id, e]));

  const techEvidenceById: Record<
    string,
    { verified_at: number | null; evidence: HarbourTechEvidence | null }
  > = {};

  const companyTechnologies =
    entity.entity_kind === "company"
      ? relations
          .filter(
            (r) =>
              r.relation_kind === "uses_technology" &&
              r.entity_id === entity.entity_id,
          )
          .map((r) => {
            const target = entityById.get(r.related_entity_id);
            if (target) {
              techEvidenceById[target.entity_id] = {
                verified_at: r.verified_at ?? null,
                evidence: parseTechEvidence(r.evidence_json),
              };
            }
            return target;
          })
          .filter((e): e is EnrichedHarbourEntity => Boolean(e))
      : [];

  const relatedCompanies =
    entity.entity_kind === "technology"
      ? relations
          .filter(
            (r) =>
              r.relation_kind === "uses_technology" &&
              r.related_entity_id === entity.entity_id,
          )
          .map((r) => {
            const target = entityById.get(r.entity_id);
            if (target && target.entity_kind === "company") {
              techEvidenceById[target.entity_id] = {
                verified_at: r.verified_at ?? null,
                evidence: parseTechEvidence(r.evidence_json),
              };
            }
            return target;
          })
          .filter(
            (e): e is EnrichedHarbourEntity =>
              e !== undefined && e.entity_kind === "company",
          )
          .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name))
      : [];

  const relatedProjects =
    entity.entity_kind === "technology"
      ? relations
          .filter(
            (r) =>
              r.relation_kind === "uses_technology" &&
              r.related_entity_id === entity.entity_id,
          )
          .map((r) => entityById.get(r.entity_id))
          .filter(
            (e): e is EnrichedHarbourEntity =>
              e !== undefined && e.entity_kind === "project",
          )
          .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name))
      : relations
          .filter(
            (r) =>
              r.relation_kind === "built_by" &&
              r.related_entity_id === entity.entity_id,
          )
          .map((r) => entityById.get(r.entity_id))
          .filter((e): e is EnrichedHarbourEntity => Boolean(e))
          .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));

  const targetNameLower = entity.entity_name.toLowerCase();
  const relatedEvents = allEvents.filter((ev) => {
    if (ev.organizer_slug === entity.entity_slug) return true;
    const orgTokens = (ev.organizer_name ?? "")
      .split(",")
      .map((t) => t.trim().toLowerCase());
    return orgTokens.includes(targetNameLower);
  });

  const wikiPeople = findPeopleReferencingEntity(allEntities, entity.entity_id);
  const wikiPersonIds = new Set(wikiPeople.map((p) => p.person.entity_id));
  const relationPeople = relations
    .filter(
      (r) =>
        r.related_entity_id === entity.entity_id &&
        !wikiPersonIds.has(r.entity_id),
    )
    .map((r) => entityById.get(r.entity_id))
    .filter(
      (e): e is EnrichedHarbourEntity =>
        e !== undefined && e.entity_kind === "person",
    )
    .map((person) => ({ person, role: null }));

  const relatedPeople = [...wikiPeople, ...relationPeople].toSorted((a, b) =>
    a.person.entity_name.localeCompare(b.person.entity_name),
  );

  const jobs =
    entity.entity_slug === slug
      ? directJobs
      : await client.queryJobs({
          entitySlug: entity.entity_slug,
          status: "published",
          limit: 200,
        });

  return renderHtml(
    <HarbourEntityDetailPage
      entity={entity}
      allEntities={allEntities}
      jobs={jobs}
      events={relatedEvents}
      relatedCompanies={relatedCompanies}
      relatedProjects={relatedProjects}
      companyTechnologies={companyTechnologies}
      techEvidenceById={techEvidenceById}
      relatedPeople={relatedPeople}
    />,
  );
}

async function renderNewsListing(
  client: HarbourClient,
  url: URL,
  tab: "all" | "links" | "articles",
): Promise<Response> {
  const sp = url.searchParams;
  const kind =
    tab === "links"
      ? "link"
      : tab === "articles"
        ? "article"
        : sp.get("kind")?.trim() || undefined;
  const affiliation = resolveAffiliationParam(sp);
  const tag = sp.get("tag")?.trim() || undefined;
  const q = capSearchQuery(sp.get("q"));

  const [queriedItems, allNews, allEntities] = await Promise.all([
    client.queryNews({
      affiliation,
      kind,
      tag,
      limit: 500,
    }),
    client.queryNews({ limit: 500 }),
    client.queryEntities({ limit: 2000 }),
  ]);

  const needle = q?.toLowerCase();
  const items = needle
    ? queriedItems.filter(
        (n) =>
          n.news_title.toLowerCase().includes(needle) ||
          (n.news_excerpt ?? "").toLowerCase().includes(needle) ||
          (n.entity_name ?? "").toLowerCase().includes(needle),
      )
    : queriedItems;

  const availableKinds = Array.from(
    new Set(allNews.map((n) => n.news_kind).filter(Boolean)),
  ).toSorted();
  const newsBasePath =
    tab === "links"
      ? "/news/links"
      : tab === "articles"
        ? "/news/articles"
        : "/news";
  const paged = paginateItems(items, parsePaginationParams(sp, 15, 60));
  return renderHtml(
    <HarbourNewsPage
      items={paged.items}
      allEntities={allEntities}
      availableKinds={availableKinds}
      activeTab={tab}
      pagination={{
        total: paged.total,
        limit: paged.limit,
        offset: paged.offset,
        basePath: newsBasePath,
        query: { q, affiliation, tag },
      }}
      filters={{ kind, affiliation, tag, q }}
    />,
  );
}

async function buildAllRssResponse(
  client: HarbourClient,
  url: URL,
): Promise<Response> {
  const sp = url.searchParams;
  const affiliation = resolveAffiliationParam(sp);
  const limit = parseLimit(sp.get("limit")) ?? 100;
  const [jobs, events, news] = await Promise.all([
    client.queryJobs({ affiliation, status: "published", limit }),
    client.queryEvents({ affiliation, limit }),
    client.queryNews({ affiliation, limit }),
  ]);
  const combined = [
    ...events.map((ev) => ({
      sortAt: ev.starts_at,
      item: {
        title: `[Event] ${ev.event_title}`,
        link:
          normalizeExternalHref(ev.event_url) ??
          `${url.origin}/events/${ev.event_slug}`,
        guid: `harbour:event:${ev.event_id}`,
        description: [ev.organizer_name, ev.event_location]
          .filter(Boolean)
          .join(" · "),
        pubDate: toRssDate(ev.starts_at),
        categories: ["event", ...ev.tags],
      },
    })),
    ...news.map((n) => ({
      sortAt: n.published_at,
      item: {
        title: n.news_title,
        link:
          normalizeExternalHref(n.news_url) ??
          `${url.origin}/news/${n.news_slug}`,
        guid: `harbour:news:${n.news_id}`,
        description: n.news_excerpt ?? n.news_kind,
        pubDate: toRssDate(n.published_at),
        categories: ["news", n.news_kind, ...n.tags],
      },
    })),
    ...jobs.map((job) => ({
      sortAt: job.posted_at,
      item: {
        title: `[Job] ${job.job_title} - ${job.entity_name}`,
        link:
          normalizeExternalHref(job.job_url) ??
          `${url.origin}/jobs/${encodeURIComponent(job.job_id)}`,
        guid: `harbour:job:${job.job_id}`,
        description: [job.entity_name, job.department, job.workplace_type]
          .filter(Boolean)
          .join(" · "),
        pubDate: toRssDate(job.posted_at),
        categories: ["job", ...job.affiliations, ...job.tags],
      },
    })),
  ]
    .toSorted((a, b) => b.sortAt - a.sortAt)
    .slice(0, limit)
    .map((x) => x.item);

  return rssResponse(
    renderRssXml(
      {
        title: "Silicon Harbour All Updates",
        link: url.origin,
        description:
          "Events, news, and tech jobs in St. John's & Newfoundland and Labrador.",
        selfUrl: url.href,
      },
      combined,
    ),
  );
}

async function buildSitemapSections(client: HarbourClient) {
  const [allEntities, allEvents, allNews] = await Promise.all([
    client.queryEntities({ limit: 2000 }),
    client.queryEvents({ limit: 500 }),
    client.queryNews({ limit: 500 }),
  ]);
  const staticPages = [
    { path: "/" },
    { path: "/events" },
    { path: "/directory" },
    ...DIRECTORY_CATEGORIES.map((c) => ({ path: `/directory/${c.slug}` })),
    { path: "/news" },
    { path: "/news/links" },
    { path: "/news/articles" },
    { path: "/jobs" },
    { path: "/stay-connected" },
    { path: "/about" },
    { path: "/api" },
  ];
  return [
    { title: "Pages", entries: staticPages },
    {
      title: "Events",
      entries: allEvents.map((ev) => ({ path: `/events/${ev.event_slug}` })),
    },
    ...DIRECTORY_CATEGORIES.map((cat) => ({
      title: cat.label,
      entries: allEntities
        .filter((e) => e.entity_kind === cat.kind)
        .map((e) => ({ path: entityDetailHref(e) })),
    })),
    {
      title: "News",
      entries: allNews.map((n) => ({ path: `/news/${n.news_slug}` })),
    },
  ];
}

export function createPublicActions(
  client: HarbourClient,
  auth?: HarbourAuthDeps,
  options?: HarbourRouterOptions,
): Pick<
  HarbourActions,
  | "brandSvg"
  | "newsIcon"
  | "techIcon"
  | "mediaAsset"
  | "home"
  | "jobs"
  | "jobSubmit"
  | "jobSubmitPost"
  | "jobDetail"
  | "events"
  | "eventDetail"
  | "directory"
  | "directorySlot"
  | "entityCategoryDetail"
  | "news"
  | "newsLinks"
  | "newsArticles"
  | "newsDetail"
  | "about"
  | "stayConnected"
  | "sitemap"
  | "sitemapXml"
  | "calendarIcs"
  | "llmsTxt"
  | "apiIndex"
  | "rssAll"
  | "rssJobs"
  | "rssEvents"
  | "rssNews"
  | "feedRss"
  | "jobsRss"
  | "eventsRss"
  | "newsRss"
> {
  return {
    brandSvg({ request, url }) {
      return serveStaticHarbourAsset(request, url, options);
    },

    newsIcon({ request, url }) {
      return serveStaticHarbourAsset(request, url, options);
    },

    techIcon({ request, url }) {
      return serveStaticHarbourAsset(request, url, options);
    },

    async mediaAsset({ url }) {
      if (!options?.media) {
        return new Response("Not found", { status: 404 });
      }
      let rawPath: string;
      try {
        rawPath = decodeURIComponent(url.pathname.replace(/^\/media\//, ""));
      } catch {
        return new Response("Bad path", { status: 400 });
      }
      const key = normalizeHarbourMediaKey(rawPath);
      if (!key) {
        return new Response("Not found", { status: 404 });
      }
      const obj = await options.media.get(key);
      if (!obj) {
        return new Response("Not found", { status: 404 });
      }
      const headers = applySandboxedAssetHeaders(new Headers(), {
        filename: key,
        contentType: obj.contentType,
        cacheControl: { public: true, maxAge: 60, staleWhileRevalidate: 300 },
      });
      return new Response(obj.body as BodyInit, {
        status: 200,
        headers,
      });
    },

    async home({ url }) {
      const [allJobs, allEntities, upcomingEvents, allEvents, recentNews] =
        await Promise.all([
          client.queryJobs({ status: "published", limit: 500 }),
          client.queryEntities({ limit: 2000 }),
          client.queryEvents({ upcomingOnly: true, limit: 100 }),
          client.queryEvents({ limit: 500 }),
          client.queryNews({ limit: 100 }),
        ]);
      const { featuredCompanies, featuredProjects, spotlightJobs } =
        selectHomeSpotlights(allEntities, allJobs);

      return renderHtml(
        <HarbourHomePage
          counts={{
            jobs: allJobs.length,
            entities: allEntities.length,
            upcomingEvents: upcomingEvents.length,
            news: recentNews.length,
          }}
          latestJobs={spotlightJobs}
          upcomingEvents={upcomingEvents.slice(0, 30)}
          calendarEvents={allEvents}
          recentNews={recentNews.slice(0, 5)}
          allEntities={allEntities}
          featuredCompanies={featuredCompanies}
          featuredProjects={featuredProjects}
          monthParam={url.searchParams.get("month") ?? undefined}
        />,
      );
    },

    async jobs({ request, url }) {
      const sp = url.searchParams;
      // Short-circuit crawlers trapped in combinatorial multi-select filter URLs
      // (e.g. GPTBot crawling 2^N company/workplace subsets) before any Orb RPC or SSR.
      const rawUa = request.headers.get("User-Agent");
      if (sp.size > 0 && rawUa && parseUserAgent(rawUa).isBot) {
        return new Response(null, {
          status: 301,
          headers: {
            Location: "/jobs",
            "X-Robots-Tag": "noindex, nofollow",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
      const q = capSearchQuery(sp.get("q"));
      const affiliation = resolveAffiliationParam(sp);
      const rawCompany =
        sp.get("company")?.trim() ||
        sp.get("entity")?.trim() ||
        sp.get("org")?.trim() ||
        "";
      const companySlugs = rawCompany
        ? rawCompany
            .split("|")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        : [];
      const tag = sp.get("tag")?.trim() || undefined;
      const sort = sp.get("sort")?.trim() === "newest" ? "newest" : "grouped";
      const showNonTechnical = sp.get("technical") === "false";
      const ALL_WORKPLACES = ["remote", "hybrid", "onsite", "unknown"];
      const rawWorkplace = sp.get("workplace")?.trim().toLowerCase() ?? "";
      const parsedWorkplaces = rawWorkplace
        ? rawWorkplace
            .split("|")
            .map((w) => (w === "unspecified" ? "unknown" : w.trim()))
            .filter((w) => ALL_WORKPLACES.includes(w))
        : [];
      const selectedWorkplaces =
        parsedWorkplaces.length > 0 ? parsedWorkplaces : ALL_WORKPLACES;

      const [allPublishedJobs, jobsQueried, allEntities] = await Promise.all([
        client.queryJobs({ status: "published", limit: 2000 }),
        client.queryJobs({
          affiliation,
          tag,
          status: "published",
          q,
          limit: 2000,
        }),
        client.queryEntities({ limit: 2000 }),
      ]);

      const isNonTechnical = (job: (typeof allPublishedJobs)[number]) =>
        job.tags.includes("non-technical");

      const visiblePool = showNonTechnical
        ? allPublishedJobs
        : allPublishedJobs.filter((j) => !isNonTechnical(j));

      const companyIdsWithJobs = new Set(visiblePool.map((j) => j.entity_id));
      const companiesWithJobs = allEntities
        .filter((e) => companyIdsWithJobs.has(e.entity_id))
        .toSorted((a, b) => a.entity_name.localeCompare(b.entity_name));

      const companySet = new Set(companySlugs);
      const workplaceSet = new Set(selectedWorkplaces);

      const jobs = jobsQueried.filter((job) => {
        if (!showNonTechnical && isNonTechnical(job)) return false;
        if (
          companySet.size > 0 &&
          !companySet.has((job.entity_slug ?? "").toLowerCase())
        ) {
          return false;
        }
        const wt = (job.workplace_type ?? "").trim().toLowerCase();
        const normWt =
          wt === "remote" || wt === "hybrid" || wt === "onsite"
            ? wt
            : "unknown";
        return workplaceSet.has(normWt);
      });

      const res = await renderHtml(
        <HarbourJobsPage
          jobs={jobs}
          entities={allEntities}
          companiesWithJobs={companiesWithJobs}
          filters={{
            q,
            affiliation,
            entity: companySlugs[0],
            companySlugs,
            tag,
            sort,
            showNonTechnical,
            selectedWorkplaces,
          }}
        />,
      );
      if (sp.size > 0) {
        res.headers.set("X-Robots-Tag", "noindex, follow");
        res.headers.set("Link", `<${url.origin}/jobs>; rel="canonical"`);
      }
      return res;
    },

    async jobSubmit({ url }) {
      const companies = await client.queryEntities({
        kind: "company",
        limit: 2000,
      });
      const via = url.searchParams.get("via")?.trim() || undefined;
      return renderHtml(
        <HarbourJobSubmitPage companies={companies} via={via} />,
      );
    },

    async jobSubmitPost({ request }) {
      const form = await request.formData();
      const companies = await client.queryEntities({
        kind: "company",
        limit: 2000,
      });
      const via = formOptStr(form, "via") ?? undefined;
      // Honeypot check: pretend success without storing spam
      if (formStr(form, "website_confirm")) {
        return renderHtml(
          <HarbourJobSubmitPage companies={companies} via={via} submitted />,
        );
      }

      const values: Record<string, string> = {
        entity_id: formStr(form, "entity_id"),
        company_name: formStr(form, "company_name"),
        company_website: formStr(form, "company_website"),
        job_title: formStr(form, "job_title"),
        job_location: formStr(form, "job_location"),
        workplace_type: formStr(form, "workplace_type"),
        department: formStr(form, "department"),
        is_non_technical: formStr(form, "is_non_technical"),
        job_url: formStr(form, "job_url"),
        apply_instructions: formStr(form, "apply_instructions"),
        job_description: formStr(form, "job_description"),
        submitter_contact: formStr(form, "submitter_contact"),
      };

      if (!client.submitPublicJob) {
        return renderHtml(
          <HarbourJobSubmitPage
            companies={companies}
            via={via}
            values={values}
            error="Job submissions are not enabled on this instance."
          />,
          503,
        );
      }

      const session = auth ? await auth.getSession(request) : null;
      try {
        const { job } = await client.submitPublicJob({
          entity_id: values.entity_id || null,
          company_name: values.company_name || null,
          company_website: values.company_website || null,
          job_title: values.job_title,
          job_url: values.job_url || null,
          job_description: values.job_description || null,
          job_location: values.job_location || null,
          apply_instructions: values.apply_instructions || null,
          workplace_type: values.workplace_type || null,
          department: values.department || null,
          is_non_technical: values.is_non_technical === "1",
          submitter_contact: values.submitter_contact || null,
          via: via ?? null,
          actor_did: session?.did ?? null,
        });
        return renderHtml(
          <HarbourJobSubmitPage
            companies={companies}
            via={via}
            submitted
            submittedTitle={job.job_title}
          />,
        );
      } catch (err) {
        return renderHtml(
          <HarbourJobSubmitPage
            companies={companies}
            via={via}
            values={values}
            error={
              err instanceof Error
                ? err.message
                : "Could not submit job posting."
            }
          />,
          400,
        );
      }
    },

    async jobDetail({ params }) {
      const id = (params.id ?? "").trim();
      const [jobs, entities] = await Promise.all([
        client.queryJobs({ status: "published", limit: 1000 }),
        client.queryEntities({ limit: 2000 }),
      ]);
      const job = jobs.find((j) => j.job_id === id || j.job_id === `job-${id}`);
      if (!job) {
        return new Response("Job not found", { status: 404 });
      }
      const company =
        entities.find((e) => e.entity_id === job.entity_id) ?? null;
      return renderHtml(<HarbourJobDetailPage job={job} company={company} />);
    },

    async events({ url }) {
      const sp = url.searchParams;
      const rawFilter = sp.get("filter")?.trim().toLowerCase();
      const upcomingBool = parseBoolParam(sp.get("upcoming"));
      const rawDate = sp.get("date")?.trim();
      const date =
        rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
      const q = capSearchQuery(sp.get("q"));
      const monthParam = sp.get("month")?.trim() || undefined;
      const affiliation = resolveAffiliationParam(sp);
      const tag = sp.get("tag")?.trim() || undefined;

      const filterMode: HarbourEventsFilterMode =
        rawFilter === "past"
          ? "past"
          : rawFilter === "all"
            ? "all"
            : "upcoming";

      const allEvents = await client.queryEvents({
        affiliation,
        tag,
        limit: 500,
      });

      const nowMs = Date.now();
      let filteredEvents: EnrichedHarbourEvent[];
      if (date) {
        filteredEvents = allEvents.filter((ev) =>
          eventOccursOnDateKey(ev, date),
        );
      } else if (filterMode === "past") {
        filteredEvents = allEvents
          .filter((ev) => isEventPast(ev, nowMs))
          .toSorted((a, b) => b.starts_at - a.starts_at);
      } else if (filterMode === "all") {
        filteredEvents = allEvents;
      } else {
        filteredEvents = allEvents
          .filter((ev) => isEventUpcoming(ev, nowMs))
          .toSorted((a, b) => {
            const ar = a.recurrence_rule ? 1 : 0;
            const br = b.recurrence_rule ? 1 : 0;
            if (ar !== br) return ar - br;
            return a.starts_at - b.starts_at;
          });
      }

      if (q) {
        const needle = q.toLowerCase();
        filteredEvents = filteredEvents.filter(
          (ev) =>
            ev.event_title.toLowerCase().includes(needle) ||
            (ev.organizer_name ?? "").toLowerCase().includes(needle) ||
            (ev.event_location ?? "").toLowerCase().includes(needle) ||
            (ev.event_description ?? "").toLowerCase().includes(needle),
        );
      }

      const pagedEvents = paginateItems(
        filteredEvents,
        parsePaginationParams(sp, 12, 60),
      );
      return renderHtml(
        <HarbourEventsPage
          events={pagedEvents.items}
          calendarEvents={allEvents}
          monthParam={monthParam}
          pagination={{
            total: pagedEvents.total,
            limit: pagedEvents.limit,
            offset: pagedEvents.offset,
            basePath: "/events",
            query: {
              filter: filterMode !== "upcoming" ? filterMode : undefined,
              date,
              month: monthParam,
              q,
              affiliation,
              tag,
            },
          }}
          filters={{
            filter: filterMode,
            upcoming: upcomingBool || filterMode === "upcoming",
            date,
            q,
            affiliation,
            tag,
          }}
        />,
      );
    },

    async eventDetail({ params }) {
      const slug = (params.slug ?? "").toLowerCase();
      const [events, allEntities] = await Promise.all([
        client.queryEvents({ limit: 500 }),
        client.queryEntities({ limit: 2000 }),
      ]);
      const event = events.find((e) => e.event_slug === slug);
      if (!event) {
        return new Response("Event not found", { status: 404 });
      }
      return renderHtml(
        <HarbourEventDetailPage event={event} allEntities={allEntities} />,
      );
    },

    directory({ url }) {
      return renderDirectoryForKind(client, url, "company");
    },

    directorySlot({ url, params }) {
      const slot = (params.slot ?? "").trim().toLowerCase();
      const categoryKind = DIRECTORY_CATEGORY_TO_KIND[slot];
      if (categoryKind) {
        return renderDirectoryForKind(client, url, categoryKind);
      }
      return renderEntityDetailForSlug(client, slot);
    },

    entityCategoryDetail({ params }) {
      const category = (params.category ?? "").trim().toLowerCase();
      const preferredKind = DIRECTORY_CATEGORY_TO_KIND[category];
      return renderEntityDetailForSlug(
        client,
        params.slug ?? "",
        preferredKind,
      );
    },

    about() {
      return renderHtml(<HarbourAboutPage />);
    },

    stayConnected() {
      return renderHtml(<HarbourStayConnectedPage />);
    },

    async sitemap() {
      const sections = await buildSitemapSections(client);
      return renderHtml(<HarbourSitemapPage sections={sections} />);
    },

    async sitemapXml({ url }) {
      const sections = await buildSitemapSections(client);
      const origin = url.origin;
      const urls = sections.flatMap((sec) =>
        sec.entries.map(
          (entry) =>
            `  <url><loc>${escapeXml(`${origin}${entry.path}`)}</loc></url>`,
        ),
      );
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls,
        "</urlset>",
      ].join("\n");
      return new Response(xml, {
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
        },
      });
    },

    async calendarIcs() {
      const events = await client.queryEvents({ limit: 200 });
      const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Silicon Harbour//siliconharbour.dev//EN",
        "X-WR-CALNAME:Silicon Harbour Events",
        ...events.flatMap((ev) => {
          const safeEventUrl = normalizeExternalHref(ev.event_url);
          return [
            "BEGIN:VEVENT",
            `UID:${sanitizeIcsLineValue(ev.event_id)}@siliconharbour.dev`,
            `DTSTART:${formatIcsDate(ev.starts_at)}`,
            `DTEND:${formatIcsDate(ev.ends_at ?? ev.starts_at + 3_600_000)}`,
            ...(ev.recurrence_rule
              ? [`RRULE:${sanitizeIcsLineValue(ev.recurrence_rule)}`]
              : []),
            `SUMMARY:${sanitizeIcsLineValue(ev.event_title)}`,
            ...(ev.event_location
              ? [`LOCATION:${sanitizeIcsLineValue(ev.event_location)}`]
              : []),
            ...(safeEventUrl
              ? [`URL:${sanitizeIcsLineValue(safeEventUrl)}`]
              : []),
            "END:VEVENT",
          ];
        }),
        "END:VCALENDAR",
      ];
      return new Response(lines.join("\r\n"), {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": new ContentDisposition({
            type: "inline",
            filename: "siliconharbour.ics",
          }).toString(),
        },
      });
    },

    llmsTxt() {
      return new Response(
        [
          "# Silicon Harbour (siliconharbour.dev)",
          "",
          "St. John's & Newfoundland and Labrador tech community directory.",
          "",
          "## Endpoints",
          "- JSON API: /api, /api/entities, /api/companies, /api/groups, /api/people, /api/projects, /api/products, /api/education, /api/technologies, /api/jobs, /api/events, /api/news",
          "- RSS 2.0: /feed.rss, /rss/jobs.xml, /rss/events.xml, /rss/news.xml",
          "- Calendar: /calendar.ics",
          "- Sitemap: /sitemap, /sitemap.xml",
          "- MCP Server: /mcp",
        ].join("\n"),
        { headers: { "Content-Type": "text/plain; charset=utf-8" } },
      );
    },

    news({ url }) {
      return renderNewsListing(client, url, "all");
    },

    newsLinks({ url }) {
      return renderNewsListing(client, url, "links");
    },

    newsArticles({ url }) {
      return renderNewsListing(client, url, "articles");
    },

    async newsDetail({ params }) {
      const slug = (params.slug ?? "").trim().toLowerCase();
      const [allNews, allEntities] = await Promise.all([
        client.queryNews({ limit: 500 }),
        client.queryEntities({ limit: 2000 }),
      ]);
      const item = allNews.find((n) => n.news_slug === slug);
      if (!item) {
        return new Response("News item not found", { status: 404 });
      }
      return renderHtml(
        <HarbourNewsDetailPage item={item} allEntities={allEntities} />,
      );
    },

    apiIndex({ request }) {
      const accept = request.headers.get("Accept") ?? "";
      if (accept.includes("text/html")) {
        return renderHtml(
          <HarbourApiPage
            mcpTools={HARBOUR_MCP_TOOLS.map((t) => ({
              name: t.name,
              description: t.description ?? "",
              access: HARBOUR_MCP_AUTH_TOOL_NAMES.has(t.name)
                ? ("authenticated" as const)
                : ("public" as const),
            }))}
          />,
        );
      }
      return jsonResponse({
        service: "siliconharbour",
        endpoints: {
          entities: harbourRoutes.apiEntities.href(),
          companies: harbourRoutes.apiCompanies.href(),
          groups: harbourRoutes.apiGroups.href(),
          education: harbourRoutes.apiEducation.href(),
          people: harbourRoutes.apiPeople.href(),
          projects: harbourRoutes.apiProjects.href(),
          products: harbourRoutes.apiProducts.href(),
          technologies: harbourRoutes.apiTechnologies.href(),
          jobs: harbourRoutes.apiJobs.href(),
          events: harbourRoutes.apiEvents.href(),
          news: harbourRoutes.apiNews.href(),
          operations: harbourRoutes.apiOperations.href(),
          rss: [
            harbourRoutes.feedRss.href(),
            harbourRoutes.rssJobs.href(),
            harbourRoutes.rssEvents.href(),
            harbourRoutes.rssNews.href(),
          ],
          mcp: harbourRoutes.mcp.href(),
        },
      });
    },

    rssAll({ url }) {
      return buildAllRssResponse(client, url);
    },

    feedRss({ url }) {
      return buildAllRssResponse(client, url);
    },

    async rssJobs({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryJobs({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        status: "published",
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      const suffix = affiliation ? ` (${affiliation})` : "";
      return rssResponse(
        renderRssXml(
          {
            title: `Silicon Harbour Jobs${suffix}`,
            link: `${url.origin}/jobs`,
            description: `Active tech jobs in Newfoundland & Labrador${suffix}.`,
            selfUrl: url.href,
          },
          items.map((job) => ({
            title: `${job.job_title} - ${job.entity_name}`,
            link:
              normalizeExternalHref(job.job_url) ??
              `${url.origin}/jobs/${encodeURIComponent(job.job_id)}`,
            guid: `harbour:job:${job.job_id}`,
            description: [job.entity_name, job.department, job.workplace_type]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(job.posted_at),
            categories: [...job.affiliations, ...job.tags],
          })),
        ),
      );
    },

    async rssEvents({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryEvents({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        upcomingOnly: parseBoolParam(sp.get("upcoming")),
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      return rssResponse(
        renderRssXml(
          {
            title: "Silicon Harbour Events",
            link: `${url.origin}/events`,
            description: "Tech community events in Newfoundland & Labrador.",
            selfUrl: url.href,
          },
          items.map((ev) => ({
            title: ev.event_title,
            link:
              normalizeExternalHref(ev.event_url) ??
              `${url.origin}/events/${ev.event_slug}`,
            guid: `harbour:event:${ev.event_id}`,
            description: [ev.organizer_name, ev.event_location]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(ev.starts_at),
            categories: ev.tags,
          })),
        ),
      );
    },

    async rssNews({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryNews({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        kind: sp.get("kind")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      return rssResponse(
        renderRssXml(
          {
            title: "Silicon Harbour News",
            link: `${url.origin}/news`,
            description: "Tech community news in Newfoundland & Labrador.",
            selfUrl: url.href,
          },
          items.map((n) => ({
            title: n.news_title,
            link:
              normalizeExternalHref(n.news_url) ??
              `${url.origin}/news/${n.news_slug}`,
            guid: `harbour:news:${n.news_id}`,
            description: [n.entity_name, n.news_kind]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(n.published_at),
            categories: [n.news_kind, ...n.tags],
          })),
        ),
      );
    },

    async jobsRss({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryJobs({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        status: "published",
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      return rssResponse(
        renderRssXml(
          {
            title: "Silicon Harbour Jobs",
            link: `${url.origin}/jobs`,
            description: "Active tech jobs in Newfoundland & Labrador.",
            selfUrl: url.href,
          },
          items.map((job) => ({
            title: `${job.job_title} - ${job.entity_name}`,
            link:
              normalizeExternalHref(job.job_url) ??
              `${url.origin}/jobs/${encodeURIComponent(job.job_id)}`,
            guid: `harbour:job:${job.job_id}`,
            description: [job.entity_name, job.department, job.workplace_type]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(job.posted_at),
            categories: [...job.affiliations, ...job.tags],
          })),
        ),
      );
    },

    async eventsRss({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryEvents({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        upcomingOnly: parseBoolParam(sp.get("upcoming")),
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      return rssResponse(
        renderRssXml(
          {
            title: "Silicon Harbour Events",
            link: `${url.origin}/events`,
            description: "Tech community events in Newfoundland & Labrador.",
            selfUrl: url.href,
          },
          items.map((ev) => ({
            title: ev.event_title,
            link:
              normalizeExternalHref(ev.event_url) ??
              `${url.origin}/events/${ev.event_slug}`,
            guid: `harbour:event:${ev.event_id}`,
            description: [ev.organizer_name, ev.event_location]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(ev.starts_at),
            categories: ev.tags,
          })),
        ),
      );
    },

    async newsRss({ url }) {
      const sp = url.searchParams;
      const affiliation = resolveAffiliationParam(sp);
      const items = await client.queryNews({
        affiliation,
        entitySlug:
          sp.get("entity")?.trim() || sp.get("org")?.trim() || undefined,
        kind: sp.get("kind")?.trim() || undefined,
        tag: sp.get("tag")?.trim() || undefined,
        limit: parseLimit(sp.get("limit")) ?? 100,
      });
      return rssResponse(
        renderRssXml(
          {
            title: "Silicon Harbour News",
            link: `${url.origin}/news`,
            description: "Tech community news in Newfoundland & Labrador.",
            selfUrl: url.href,
          },
          items.map((n) => ({
            title: n.news_title,
            link:
              normalizeExternalHref(n.news_url) ??
              `${url.origin}/news/${n.news_slug}`,
            guid: `harbour:news:${n.news_id}`,
            description: [n.entity_name, n.news_kind]
              .filter(Boolean)
              .join(" · "),
            pubDate: toRssDate(n.published_at),
            categories: [n.news_kind, ...n.tags],
          })),
        ),
      );
    },
  };
}
