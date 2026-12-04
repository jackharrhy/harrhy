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
      ...CORS_HEADERS,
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
      ...CORS_HEADERS,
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

export function createHarbourHttpHandler(client: HarbourReadClient) {
  const mcpHandler = createHarbourMcpHandler(client);

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;
      const sp = url.searchParams;

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (path === "/mcp") {
        const res = await mcpHandler.fetch(request);
        return withCors(res);
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ error: "Method not allowed" }, 405);
      }

      if (path === "/api/jobs") {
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
      }

      if (path === "/api/organizations" || path === "/api/companies") {
        const items = await client.queryOrganizations({
          kind: sp.get("kind")?.trim() || undefined,
          affiliation: resolveAffiliationParam(sp),
          tag: sp.get("tag")?.trim() || undefined,
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      }

      if (path === "/api/events") {
        const items = await client.queryEvents({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          upcomingOnly: parseBoolParam(sp.get("upcoming")),
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      }

      if (path === "/api/news") {
        const items = await client.queryNews({
          affiliation: resolveAffiliationParam(sp),
          orgSlug: sp.get("org")?.trim() || undefined,
          kind: sp.get("kind")?.trim() || undefined,
          tag: sp.get("tag")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      }

      if (path === "/api/people") {
        const items = await client.queryPeople({
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      }

      if (path === "/api/projects") {
        const items = await client.queryProjects({
          orgSlug: sp.get("org")?.trim() || undefined,
          q: sp.get("q")?.trim() || undefined,
          limit: parseLimit(sp.get("limit")),
        });
        return jsonResponse({ items, count: items.length });
      }

      if (path === "/api/operations") {
        const operations = Object.values(HARBOUR_OPERATIONS);
        return jsonResponse({
          operations,
          count: operations.length,
        });
      }

      if (path === "/rss/jobs.xml") {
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
      }

      if (path === "/rss/events.xml") {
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
      }

      if (path === "/rss/news.xml") {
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
      }

      if (path === "/" || path === "") {
        return jsonResponse({
          service: "siliconharbour",
          endpoints: {
            jobs: "/api/jobs",
            organizations: "/api/organizations",
            events: "/api/events",
            news: "/api/news",
            people: "/api/people",
            projects: "/api/projects",
            operations: "/api/operations",
            rss: ["/rss/jobs.xml", "/rss/events.xml", "/rss/news.xml"],
            mcp: "/mcp",
          },
        });
      }

      return jsonResponse({ error: "Not found" }, 404);
    },
  };
}

export function handleHarbourRequest(
  request: Request,
  env: HubEnv,
): Promise<Response> {
  const stub = getHarbourOrbStub(env);
  return createHarbourHttpHandler(stub).fetch(request);
}
