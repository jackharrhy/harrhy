import { createRouter } from "remix/router";
import { get, route } from "remix/routes";
import { createNativeHandler, Server, type Tool } from "@harrhy/mcp";
import { getHarbourOrbStub, type HubEnv } from "../env.ts";
import { HARBOUR_OPERATIONS } from "../orbs/harbour-ops.gen.ts";
import type {
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  EnrichedHarbourOrg,
  HarbourEventQuery,
  HarbourJobQuery,
  HarbourNewsQuery,
  HarbourOrgQuery,
  HarbourPersonRow,
  HarbourProjectRow,
} from "../orbs/harbour-store.ts";
import {
  renderHarbourDirectoryPage,
  renderHarbourEventsPage,
  renderHarbourHomePage,
  renderHarbourJobsPage,
  renderHarbourNewsPage,
} from "../views/harbour.tsx";
import { renderHtml } from "../views/html.ts";

export interface HarbourReadClient {
  queryOrganizations(
    filters?: HarbourOrgQuery,
  ): Promise<EnrichedHarbourOrg[]> | EnrichedHarbourOrg[];
  queryJobs(
    filters?: HarbourJobQuery,
  ): Promise<EnrichedHarbourJob[]> | EnrichedHarbourJob[];
  queryEvents(
    filters?: HarbourEventQuery,
  ): Promise<EnrichedHarbourEvent[]> | EnrichedHarbourEvent[];
  queryNews(
    filters?: HarbourNewsQuery,
  ): Promise<EnrichedHarbourNews[]> | EnrichedHarbourNews[];
  queryPeople(filters?: {
    q?: string;
    limit?: number;
  }): Promise<HarbourPersonRow[]> | HarbourPersonRow[];
  queryProjects(filters?: {
    orgSlug?: string;
    q?: string;
    limit?: number;
  }): Promise<HarbourProjectRow[]> | HarbourProjectRow[];
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60",
    },
  });
}

function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

function parseBoolParam(raw: string | null): boolean {
  if (!raw) return false;
  const lower = raw.trim().toLowerCase();
  return lower === "1" || lower === "true" || lower === "yes";
}

/**
 * Resolves `?affiliation=<slug>` uniformly for any organization (TechNL, Genesis, etc.).
 * Keeps `?technl=true` purely as an HTTP-edge alias so the store has zero partner special-casing.
 */
function resolveAffiliationParam(sp: URLSearchParams): string | undefined {
  const explicit = sp.get("affiliation")?.trim();
  if (explicit) return explicit;
  if (parseBoolParam(sp.get("technl"))) return "technl";
  return undefined;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function toRssDate(epochMs: number | null | undefined): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs)) {
    return new Date().toUTCString();
  }
  return new Date(epochMs).toUTCString();
}

interface RssItem {
  title: string;
  link: string;
  guid: string;
  description: string;
  pubDate: string;
  categories?: string[];
}

function renderRssXml(channel: {
  title: string;
  link: string;
  description: string;
  selfUrl: string;
  items: RssItem[];
}): string {
  const itemXml = channel.items
    .map((item) => {
      const cats = (item.categories ?? [])
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
        `      <description>${escapeXml(item.description)}</description>`,
        `      <pubDate>${escapeXml(item.pubDate)}</pubDate>`,
        cats,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(channel.title)}</title>`,
    `    <link>${escapeXml(channel.link)}</link>`,
    `    <description>${escapeXml(channel.description)}</description>`,
    `    <atom:link href="${escapeXml(channel.selfUrl)}" rel="self" type="application/rss+xml" />`,
    itemXml,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

function rssResponse(xml: string): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=120",
    },
  });
}

const HARBOUR_MCP_TOOLS: Tool[] = [
  {
    name: "list_jobs",
    description:
      "List active tech jobs in Newfoundland & Labrador from Silicon Harbour. Filter by partner affiliation slug (e.g. 'technl', 'genesis'), organization slug, tag, or search query.",
    inputSchema: {
      type: "object",
      properties: {
        affiliation: {
          type: "string",
          description: "Parent organization slug (e.g. 'technl', 'genesis')",
        },
        org: { type: "string", description: "Hiring organization slug" },
        tag: { type: "string", description: "Tag slug" },
        q: { type: "string", description: "Substring search query" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
  {
    name: "list_organizations",
    description:
      "List organizations (companies, groups, education, partners) in the Silicon Harbour directory.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["company", "group", "education", "partner"],
        },
        affiliation: {
          type: "string",
          description: "Parent organization slug (e.g. 'technl', 'genesis')",
        },
        tag: { type: "string" },
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
  {
    name: "list_events",
    description: "List tech events in Newfoundland & Labrador.",
    inputSchema: {
      type: "object",
      properties: {
        affiliation: { type: "string" },
        org: { type: "string" },
        tag: { type: "string" },
        upcoming: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
  {
    name: "list_news",
    description: "List community news and announcements from Silicon Harbour.",
    inputSchema: {
      type: "object",
      properties: {
        affiliation: { type: "string" },
        org: { type: "string" },
        kind: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
  {
    name: "list_people",
    description: "List community members in the Silicon Harbour directory.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
  {
    name: "list_projects",
    description: "List community and company projects in Silicon Harbour.",
    inputSchema: {
      type: "object",
      properties: {
        org: { type: "string" },
        q: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
    },
  },
];

function optString(
  args: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const val = args?.[key];
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function optNumber(
  args: Record<string, unknown> | undefined,
  key: string,
): number | undefined {
  const val = args?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function optBoolean(
  args: Record<string, unknown> | undefined,
  key: string,
): boolean | undefined {
  const val = args?.[key];
  return typeof val === "boolean" ? val : undefined;
}

function createHarbourMcpHandler(client: HarbourReadClient) {
  return createNativeHandler(
    () => {
      const server = new Server(
        { name: "siliconharbour", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: HARBOUR_MCP_TOOLS,
      }));
      server.setRequestHandler("tools/call", async (message) => {
        const name = message.params.name;
        const args = message.params.arguments as
          | Record<string, unknown>
          | undefined;
        let items: unknown[];
        switch (name) {
          case "list_jobs":
            items = await client.queryJobs({
              affiliation: optString(args, "affiliation"),
              orgSlug: optString(args, "org"),
              tag: optString(args, "tag"),
              status: "published",
              q: optString(args, "q"),
              limit: optNumber(args, "limit"),
            });
            break;
          case "list_organizations":
            items = await client.queryOrganizations({
              kind: optString(args, "kind"),
              affiliation: optString(args, "affiliation"),
              tag: optString(args, "tag"),
              q: optString(args, "q"),
              limit: optNumber(args, "limit"),
            });
            break;
          case "list_events":
            items = await client.queryEvents({
              affiliation: optString(args, "affiliation"),
              orgSlug: optString(args, "org"),
              tag: optString(args, "tag"),
              upcomingOnly: optBoolean(args, "upcoming"),
              limit: optNumber(args, "limit"),
            });
            break;
          case "list_news":
            items = await client.queryNews({
              affiliation: optString(args, "affiliation"),
              orgSlug: optString(args, "org"),
              kind: optString(args, "kind"),
              tag: optString(args, "tag"),
              limit: optNumber(args, "limit"),
            });
            break;
          case "list_people":
            items = await client.queryPeople({
              q: optString(args, "q"),
              limit: optNumber(args, "limit"),
            });
            break;
          case "list_projects":
            items = await client.queryProjects({
              orgSlug: optString(args, "org"),
              q: optString(args, "q"),
              limit: optNumber(args, "limit"),
            });
            break;
          default:
            return {
              isError: true,
              content: [{ type: "text", text: `Unknown tool: ${name}` }],
            };
        }
        return {
          content: [{ type: "text", text: JSON.stringify(items, null, 2) }],
          structuredContent: { items, count: items.length },
        };
      });
      return server;
    },
    { maxRequestBytes: 256 * 1024 },
  );
}

const harbourRoutes = route({
  home: get("/"),
  jobs: get("/jobs"),
  events: get("/events"),
  directory: get("/directory"),
  news: get("/news"),
  apiIndex: get("/api"),
  mcp: "/mcp",
  apiJobs: get("/api/jobs"),
  apiOrganizations: get("/api/organizations"),
  apiCompanies: get("/api/companies"),
  apiEvents: get("/api/events"),
  apiNews: get("/api/news"),
  apiPeople: get("/api/people"),
  apiProjects: get("/api/projects"),
  apiOperations: get("/api/operations"),
  rssJobs: get("/rss/jobs.xml"),
  rssEvents: get("/rss/events.xml"),
  rssNews: get("/rss/news.xml"),
});

function isCorsRoute(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rss/") ||
    pathname === "/mcp"
  );
}

export function createHarbourRouter(client: HarbourReadClient) {
  const mcpHandler = createHarbourMcpHandler(client);
  const router = createRouter({
    middleware: [
      async (ctx, next) => {
        if (ctx.request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: CORS_HEADERS });
        }
        const response = await next();
        return isCorsRoute(ctx.url.pathname) ? withCors(response) : response;
      },
    ],
    defaultHandler: () => jsonResponse({ error: "Not found" }, 404),
  });

  async function listOrganizations(url: URL): Promise<Response> {
    const sp = url.searchParams;
    const items = await client.queryOrganizations({
      kind: sp.get("kind")?.trim() || undefined,
      affiliation: resolveAffiliationParam(sp),
      tag: sp.get("tag")?.trim() || undefined,
      q: sp.get("q")?.trim() || undefined,
      limit: parseLimit(sp.get("limit")),
    });
    return jsonResponse({ items, count: items.length });
  }

  router.map(harbourRoutes, {
    actions: {
      async home() {
        const [allJobs, allOrgs, upcomingEvents, recentNews] =
          await Promise.all([
            client.queryJobs({ status: "published", limit: 500 }),
            client.queryOrganizations({ limit: 500 }),
            client.queryEvents({ upcomingOnly: true, limit: 100 }),
            client.queryNews({ limit: 100 }),
          ]);
        const partners = allOrgs.filter((org) => org.org_kind === "partner");
        return renderHtml(
          renderHarbourHomePage({
            counts: {
              jobs: allJobs.length,
              organizations: allOrgs.length,
              upcomingEvents: upcomingEvents.length,
              news: recentNews.length,
            },
            latestJobs: allJobs.slice(0, 8),
            upcomingEvents: upcomingEvents.slice(0, 5),
            recentNews: recentNews.slice(0, 5),
            partners,
          }),
        );
      },

      async jobs({ url }) {
        const sp = url.searchParams;
        const q = sp.get("q")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const org = sp.get("org")?.trim() || undefined;
        const tag = sp.get("tag")?.trim() || undefined;

        const [jobs, allOrgs] = await Promise.all([
          client.queryJobs({
            affiliation,
            orgSlug: org,
            tag,
            status: "published",
            q,
            limit: 500,
          }),
          client.queryOrganizations({ limit: 500 }),
        ]);
        const partners = allOrgs.filter((item) => item.org_kind === "partner");
        return renderHtml(
          renderHarbourJobsPage({
            jobs,
            partners,
            organizations: allOrgs,
            filters: { q, affiliation, org, tag },
          }),
        );
      },

      async events({ url }) {
        const sp = url.searchParams;
        const upcoming = parseBoolParam(sp.get("upcoming"));
        const affiliation = resolveAffiliationParam(sp);
        const tag = sp.get("tag")?.trim() || undefined;

        const [events, partners] = await Promise.all([
          client.queryEvents({
            affiliation,
            tag,
            upcomingOnly: upcoming,
            limit: 500,
          }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
        ]);
        return renderHtml(
          renderHarbourEventsPage({
            events,
            partners,
            filters: { upcoming, affiliation, tag },
          }),
        );
      },

      async directory({ url }) {
        const sp = url.searchParams;
        const kind = sp.get("kind")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const q = sp.get("q")?.trim() || undefined;

        const [organizations, partners, people, projects] = await Promise.all([
          client.queryOrganizations({
            kind,
            affiliation,
            q,
            limit: 500,
          }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
          client.queryPeople({ q, limit: 500 }),
          client.queryProjects({ q, limit: 500 }),
        ]);
        return renderHtml(
          renderHarbourDirectoryPage({
            organizations,
            partners,
            people,
            projects,
            filters: { kind, affiliation, q },
          }),
        );
      },

      async news({ url }) {
        const sp = url.searchParams;
        const kind = sp.get("kind")?.trim() || undefined;
        const affiliation = resolveAffiliationParam(sp);
        const tag = sp.get("tag")?.trim() || undefined;

        const [items, allNews, partners] = await Promise.all([
          client.queryNews({
            affiliation,
            kind,
            tag,
            limit: 500,
          }),
          client.queryNews({ limit: 500 }),
          client.queryOrganizations({ kind: "partner", limit: 100 }),
        ]);
        const availableKinds = Array.from(
          new Set(allNews.map((n) => n.news_kind).filter(Boolean)),
        ).toSorted();
        return renderHtml(
          renderHarbourNewsPage({
            items,
            partners,
            availableKinds,
            filters: { kind, affiliation, tag },
          }),
        );
      },

      apiIndex() {
        return jsonResponse({
          service: "siliconharbour",
          endpoints: {
            jobs: harbourRoutes.apiJobs.href(),
            organizations: harbourRoutes.apiOrganizations.href(),
            events: harbourRoutes.apiEvents.href(),
            news: harbourRoutes.apiNews.href(),
            people: harbourRoutes.apiPeople.href(),
            projects: harbourRoutes.apiProjects.href(),
            operations: harbourRoutes.apiOperations.href(),
            rss: [
              harbourRoutes.rssJobs.href(),
              harbourRoutes.rssEvents.href(),
              harbourRoutes.rssNews.href(),
            ],
            mcp: harbourRoutes.mcp.href(),
          },
        });
      },

      mcp({ request }) {
        return mcpHandler.fetch(request);
      },

      async apiJobs({ url }) {
        const sp = url.searchParams;
        const items = await client.queryJobs({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          // Public API strictly exposes published jobs so pending/hidden/rejected/blocked never leak.
          status: "published",
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      apiOrganizations({ url }) {
        return listOrganizations(url);
      },

      apiCompanies({ url }) {
        return listOrganizations(url);
      },

      async apiEvents({ url }) {
        const sp = url.searchParams;
        const items = await client.queryEvents({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiNews({ url }) {
        const sp = url.searchParams;
        const items = await client.queryNews({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiPeople({ url }) {
        const sp = url.searchParams;
        const items = await client.queryPeople({
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      async apiProjects({ url }) {
        const sp = url.searchParams;
        const items = await client.queryProjects({
          orgSlug: sp.get("org")?.trim() || undefined,
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      },

      apiOperations() {
        const operations = Object.values(HARBOUR_OPERATIONS);
        return jsonResponse({
          operations,
          count: operations.length,
        });
      },

      async rssJobs({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryJobs({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          status: "published",
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        const suffix = affiliation ? ` (${affiliation})` : "";
        return rssResponse(
          renderRssXml({
            title: `Silicon Harbour Jobs${suffix}`,
            link: `${url.origin}/jobs`,
            description: `Active tech jobs in Newfoundland & Labrador${suffix}.`,
            selfUrl: url.href,
            items: items.map((job) => ({
              title: `${job.job_title} — ${job.org_name}`,
              link: job.job_url ?? `${url.origin}/jobs/${job.job_id}`,
              guid: `harbour:job:${job.job_id}`,
              description: [job.org_name, job.department, job.workplace_type]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(job.posted_at),
              categories: [...job.affiliations, ...job.tags],
            })),
          }),
        );
      },

      async rssEvents({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryEvents({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml({
            title: "Silicon Harbour Events",
            link: `${url.origin}/events`,
            description: "Tech community events in Newfoundland & Labrador.",
            selfUrl: url.href,
            items: items.map((ev) => ({
              title: ev.event_title,
              link: ev.event_url ?? `${url.origin}/events/${ev.event_slug}`,
              guid: `harbour:event:${ev.event_id}`,
              description: [ev.organizer_name, ev.event_location]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(ev.starts_at),
              categories: ev.tags,
            })),
          }),
        );
      },

      async rssNews({ url }) {
        const sp = url.searchParams;
        const affiliation = resolveAffiliationParam(sp);
        const items = await client.queryNews({
          affiliation,
          orgSlug: sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")) ?? 100,
        });
        return rssResponse(
          renderRssXml({
            title: "Silicon Harbour News",
            link: `${url.origin}/news`,
            description: "Tech community news in Newfoundland & Labrador.",
            selfUrl: url.href,
            items: items.map((n) => ({
              title: n.news_title,
              link: n.news_url ?? `${url.origin}/news/${n.news_slug}`,
              guid: `harbour:news:${n.news_id}`,
              description: [n.org_name, n.news_kind]
                .filter(Boolean)
                .join(" · "),
              pubDate: toRssDate(n.published_at),
              categories: [n.news_kind, ...n.tags],
            })),
          }),
        );
      },
    },
  });

  return router;
}

export function handleHarbourRequest(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  return createHarbourRouter(getHarbourOrbStub(env)).fetch(request);
}
