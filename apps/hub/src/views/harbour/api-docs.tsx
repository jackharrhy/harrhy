import { CodeBlock, type CodeToken } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { PUBLIC_API_RESPONSE_TYPES } from "../../api/response-types.gen.ts";
import { HarbourShell } from "./shell.tsx";
import { footerLinkStyles } from "./styles.ts";

const REPO_URL = "https://github.com/jackharrhy/harrhy";
const REPO_BLOB_BASE = `${REPO_URL}/blob/main/`;
const HARBOUR_ORIGIN = "https://siliconharbour.dev";

type SnippetLang = "curl" | "javascript" | "python";

const SNIPPET_LANGUAGES: readonly {
  id: SnippetLang;
  label: string;
  highlight: string;
}[] = [
  { id: "curl", label: "cURL", highlight: "bash" },
  { id: "javascript", label: "JavaScript", highlight: "javascript" },
  { id: "python", label: "Python", highlight: "python" },
];

interface HarbourApiParam {
  readonly name: string;
  readonly type: string;
  readonly required?: boolean;
  readonly description: string;
}

interface HarbourApiEndpointDoc {
  readonly id: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  readonly params?: readonly HarbourApiParam[];
  readonly returns: string;
  readonly exampleQuery?: Readonly<Record<string, string>>;
  readonly examplePath?: string;
  readonly exampleName?: string;
  readonly kind?: "json" | "text";
  readonly snippets?: Readonly<Record<SnippetLang, string>>;
  readonly response?: unknown;
  readonly responseText?: {
    readonly language: string;
    readonly highlight: string;
    readonly body: string;
  };
  readonly responseType: string;
}

interface HarbourApiSectionDoc {
  readonly id: string;
  readonly title: string;
  readonly prefix: string;
  readonly description: string;
  readonly sourcePath: string;
  readonly endpoints: readonly HarbourApiEndpointDoc[];
}

const MCP_EXECUTE_CALL = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "execute",
    arguments: {
      code: "const [jobs, events] = await Promise.all([orbs.harbour.listJobs({ limit: 5 }), orbs.harbour.listEvents({ upcoming: true, limit: 5 })]); return { jobs: jobs.length, nextEvent: events[0]?.event_title ?? null };",
    },
  },
};

const PAGINATION_PARAMS: readonly HarbourApiParam[] = [
  {
    name: "limit",
    type: "integer",
    description: "Max items per page (default 20, max 100).",
  },
  {
    name: "offset",
    type: "integer",
    description: "Zero-based offset (or use 1-based page).",
  },
];

const HARBOUR_API_SECTIONS: readonly HarbourApiSectionDoc[] = [
  {
    id: "mcp",
    title: "Code Mode MCP",
    prefix: "/mcp",
    description:
      "Streamable HTTP MCP server with two tools: search (inspect live orbs.harbour.* TypeScript signatures) and execute (run sandboxed JS/TS in one round-trip). Public by default; optional OAuth Bearer auth unlocks scoped moderator and admin writes.",
    sourcePath: "apps/hub/src/routers/harbour/mcp.ts",
    endpoints: [
      {
        id: "harbour-mcp",
        method: "POST",
        path: "/mcp",
        title: "MCP server (search + execute)",
        summary:
          "Connect any MCP client directly to https://siliconharbour.dev/mcp, or POST JSON-RPC 2.0. Call search first to inspect orbs.harbour.* signatures, then run a script with execute. Read-only by default (allowWrite: false); signed-in moderators can pass allowWrite: true for scoped writes. OAuth discovery lives at /.well-known/oauth-protected-resource.",
        returns: "JSON-RPC 2.0 server-sent event with structuredContent.",
        snippets: {
          curl: [
            "curl -sS -X POST \\",
            '  -H "Content-Type: application/json" \\',
            '  -H "Accept: application/json, text/event-stream" \\',
            `  -d '${JSON.stringify(MCP_EXECUTE_CALL)}' \\`,
            `  "${HARBOUR_ORIGIN}/mcp"`,
          ].join("\n"),
          javascript: [
            `const res = await fetch("${HARBOUR_ORIGIN}/mcp", {`,
            '  method: "POST",',
            "  headers: {",
            '    "Content-Type": "application/json",',
            '    Accept: "application/json, text/event-stream",',
            "  },",
            `  body: JSON.stringify(${JSON.stringify(MCP_EXECUTE_CALL, null, 2).replaceAll("\n", "\n  ")}),`,
            "});",
            "const text = await res.text();",
            'const reply = JSON.parse(text.slice(text.indexOf("{")));',
            "console.log(reply.result.structuredContent);",
          ].join("\n"),
          python: [
            "import json",
            "import requests",
            "",
            "res = requests.post(",
            `    "${HARBOUR_ORIGIN}/mcp",`,
            '    headers={"Accept": "application/json, text/event-stream"},',
            `    json=${JSON.stringify(MCP_EXECUTE_CALL, null, 4).replaceAll("\n", "\n    ")},`,
            ")",
            'reply = json.loads(res.text[res.text.index("{"):])',
            'print(reply["result"]["structuredContent"])',
          ].join("\n"),
        },
        response: {
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [
              {
                type: "text",
                text: '{"ok":true,"value":{"jobs":5,"nextEvent":"CTS-NL Weekly Meetup"}}',
              },
            ],
            structuredContent: {
              ok: true,
              value: { jobs: 5, nextEvent: "CTS-NL Weekly Meetup" },
              logs: [],
              stats: {
                durationMs: 6,
                orbCalls: 2,
                apiCalls: 0,
                authMode: "public",
                writeEnabled: false,
              },
            },
          },
        },
        responseType: PUBLIC_API_RESPONSE_TYPES.mcp,
      },
    ],
  },
  {
    id: "jobs",
    title: "Jobs",
    prefix: "/api/jobs",
    description:
      "Published tech jobs in Newfoundland & Labrador, filterable by company, affiliation, tag, or search query.",
    sourcePath: "apps/hub/src/routers/harbour/api.ts",
    endpoints: [
      {
        id: "list-jobs",
        method: "GET",
        path: "/api/jobs",
        title: "List published jobs",
        summary:
          "Paginated list of active published job postings across NL tech companies.",
        params: [
          { name: "q", type: "string", description: "Substring search query." },
          {
            name: "entity",
            type: "string",
            description: "Filter by hiring company slug.",
          },
          {
            name: "affiliation",
            type: "string",
            description: "Filter by affiliation slug.",
          },
          {
            name: "tag",
            type: "string",
            description: "Filter by tag slug.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated list of published job objects.",
        exampleQuery: { limit: "20" },
        exampleName: "jobs",
        response: {
          items: [
            {
              job_id: "job_123",
              job_title: "Senior Software Engineer",
              entity_name: "CoLab Software",
              entity_slug: "colab",
              workplace_type: "hybrid",
              job_location: "St. John's, NL",
            },
          ],
          count: 1,
          total: 42,
          limit: 20,
          offset: 0,
          hasMore: true,
        },
        responseType: PUBLIC_API_RESPONSE_TYPES.harbourJobs,
      },
      {
        id: "get-job",
        method: "GET",
        path: "/api/jobs/:id",
        title: "Get a single job",
        summary: "Full details for one published job posting by job_id.",
        params: [
          {
            name: "id",
            type: "string",
            required: true,
            description: "Published job_id.",
          },
        ],
        returns: "Job object with hiring company details.",
        examplePath: "/api/jobs/job_123",
        exampleName: "job",
        response: {
          item: {
            job_id: "job_123",
            job_title: "Senior Software Engineer",
            entity_name: "CoLab Software",
            entity_slug: "colab",
            workplace_type: "hybrid",
          },
        },
        responseType: `interface HarbourJobDetailResponse {
  item: {
    job_id: string;
    job_title: string;
    entity_name: string | null;
    entity_slug: string | null;
    workplace_type: string | null;
    job_location: string | null;
    job_url: string | null;
    job_description: string | null;
  };
}`,
      },
    ],
  },
  {
    id: "directory",
    title: "Directory",
    prefix: "/api/entities",
    description:
      "Companies, groups, education institutions, people, products, projects, and technologies in the NL tech ecosystem.",
    sourcePath: "apps/hub/src/routers/harbour/api.ts",
    endpoints: [
      {
        id: "list-entities",
        method: "GET",
        path: "/api/entities",
        title: "List directory entities",
        summary:
          "Filter by kind or use shorthand category routes (/api/companies, /api/groups, /api/education, /api/people, /api/projects, /api/products, /api/technologies).",
        params: [
          {
            name: "kind",
            type: "string",
            description:
              "Entity kind (company, group, education, person, product, project, technology).",
          },
          { name: "q", type: "string", description: "Substring search query." },
          {
            name: "affiliation",
            type: "string",
            description: "Filter by affiliation slug.",
          },
          { name: "tag", type: "string", description: "Filter by tag slug." },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated list of directory entities.",
        exampleQuery: { kind: "company", limit: "20" },
        exampleName: "entities",
        response: {
          items: [
            {
              entity_id: "ent_123",
              entity_slug: "colab",
              entity_name: "CoLab Software",
              entity_kind: "company",
              entity_website: "https://colabsoftware.com",
            },
          ],
          count: 1,
          total: 120,
          limit: 20,
          offset: 0,
          hasMore: true,
        },
        responseType: PUBLIC_API_RESPONSE_TYPES.harbourEntities,
      },
      {
        id: "get-entity",
        method: "GET",
        path: "/api/entities/:slug",
        title: "Get entity profile",
        summary:
          "Full profile for one entity along with its active jobs and upcoming events.",
        params: [
          {
            name: "slug",
            type: "string",
            required: true,
            description: "Entity slug (e.g. colab, spellbook, cts-nl).",
          },
        ],
        returns: "Entity profile with jobs and events arrays.",
        examplePath: "/api/entities/colab",
        exampleName: "entity",
        response: {
          item: {
            entity_id: "ent_123",
            entity_slug: "colab",
            entity_name: "CoLab Software",
            entity_kind: "company",
          },
          jobs: [],
          events: [],
        },
        responseType: `interface HarbourEntityDetailResponse {
  item: {
    entity_id: string;
    entity_slug: string;
    entity_name: string;
    entity_kind: string;
    entity_website: string | null;
    entity_description: string | null;
  };
  jobs: unknown[];
  events: unknown[];
}`,
      },
    ],
  },
  {
    id: "events",
    title: "Events",
    prefix: "/api/events",
    description:
      "Tech meetups, conferences, and community events across Newfoundland & Labrador.",
    sourcePath: "apps/hub/src/routers/harbour/api.ts",
    endpoints: [
      {
        id: "list-events",
        method: "GET",
        path: "/api/events",
        title: "List events",
        summary:
          "Paginated list of community events. Pass upcoming=true for upcoming and active recurring events.",
        params: [
          {
            name: "upcoming",
            type: "boolean",
            description: "Set to true for upcoming and recurring events.",
          },
          { name: "q", type: "string", description: "Substring search query." },
          {
            name: "entity",
            type: "string",
            description: "Filter by organizer slug.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated list of event objects.",
        exampleQuery: { upcoming: "true" },
        exampleName: "events",
        response: {
          items: [
            {
              event_id: "ev_123",
              event_slug: "cts-nl-meetup",
              event_title: "CTS-NL Weekly Meetup",
              starts_at: 1798500000000,
              event_location: "St. John's",
            },
          ],
          count: 1,
          total: 12,
          limit: 20,
          offset: 0,
          hasMore: false,
        },
        responseType: PUBLIC_API_RESPONSE_TYPES.harbourEvents,
      },
    ],
  },
  {
    id: "news",
    title: "News",
    prefix: "/api/news",
    description:
      "Community news, links, and announcements from Silicon Harbour.",
    sourcePath: "apps/hub/src/routers/harbour/api.ts",
    endpoints: [
      {
        id: "list-news",
        method: "GET",
        path: "/api/news",
        title: "List news items",
        summary:
          "Paginated list of published news links, articles, and announcements.",
        params: [
          {
            name: "kind",
            type: "string",
            description: "Filter by kind (link, article, announcement).",
          },
          {
            name: "entity",
            type: "string",
            description: "Filter by related entity slug.",
          },
          ...PAGINATION_PARAMS,
        ],
        returns: "Paginated list of news items.",
        exampleQuery: { limit: "20" },
        exampleName: "news",
        response: {
          items: [
            {
              news_id: "news_123",
              news_slug: "sample-post",
              news_title: "NL Tech Ecosystem Update",
              news_kind: "announcement",
              published_at: 1798400000000,
            },
          ],
          count: 1,
          total: 35,
          limit: 20,
          offset: 0,
          hasMore: true,
        },
        responseType: PUBLIC_API_RESPONSE_TYPES.harbourNews,
      },
    ],
  },
  {
    id: "feeds",
    title: "Feeds",
    prefix: "/feed.rss",
    description:
      "RSS 2.0 feeds (/feed.rss, /jobs.rss, /events.rss, /news.rss) and RFC 5545 iCal calendar (/calendar.ics).",
    sourcePath: "apps/hub/src/routers/harbour/public.tsx",
    endpoints: [
      {
        id: "calendar-ics",
        method: "GET",
        path: "/calendar.ics",
        title: "Subscribe to events iCal (.ics)",
        summary:
          "RFC 5545 iCalendar feed for Apple Calendar, Google Calendar, or other calendar clients.",
        returns: "text/calendar (.ics) document.",
        exampleName: "ics",
        kind: "text",
        responseText: {
          language: "200 · text/calendar",
          highlight: "text",
          body: [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Silicon Harbour//Events//EN",
            "BEGIN:VEVENT",
            "SUMMARY:CTS-NL Weekly Meetup",
            "LOCATION:St. John's",
            "END:VEVENT",
            "END:VCALENDAR",
          ].join("\n"),
        },
        responseType: `// RFC 5545 text/calendar document
type HarbourCalendarIcsResponse = string;`,
      },
    ],
  },
];

const highlighted = new Map<string, readonly CodeToken[]>();
function tokensFor(source: string, language: string): readonly CodeToken[] {
  const key = `${language}\u0000${source}`;
  let cached = highlighted.get(key);
  if (!cached) {
    cached = highlightCode(source, { language });
    highlighted.set(key, cached);
  }
  return cached;
}

function buildSnippets(
  e: HarbourApiEndpointDoc,
): Readonly<Record<SnippetLang, string>> {
  if (e.snippets) return e.snippets;
  const path = e.examplePath ?? e.path;
  const query = Object.entries(e.exampleQuery ?? {});
  const base = `${HARBOUR_ORIGIN}${path}`;
  const url = query.length
    ? `${base}?${new URLSearchParams(e.exampleQuery)}`
    : base;
  const name = e.exampleName ?? "data";
  const readJs = e.kind === "text" ? "await res.text()" : "await res.json()";
  const readPy = e.kind === "text" ? "res.text" : "res.json()";
  return {
    curl: ["curl -sS \\", `  "${url}"`].join("\n"),
    javascript: [
      ...(query.length
        ? [
            `const params = new URLSearchParams(${JSON.stringify(e.exampleQuery)});`,
            `const res = await fetch(\`${base}?\${params}\`);`,
          ]
        : [`const res = await fetch("${url}");`]),
      `const ${name} = ${readJs};`,
    ].join("\n"),
    python: [
      "import requests",
      "",
      ...(query.length
        ? [
            "res = requests.get(",
            `    "${base}",`,
            `    params={${query.map(([k, v]) => `"${k}": ${JSON.stringify(v)}`).join(", ")}},`,
            ")",
          ]
        : [`res = requests.get("${url}")`]),
      `${name} = ${readPy}`,
    ].join("\n"),
  };
}

function buildRootPrompt(): string {
  return [
    `Reference for the Silicon Harbour API & Code Mode MCP at ${HARBOUR_ORIGIN}.`,
    `Machine-readable index: ${HARBOUR_ORIGIN}/llms.txt`,
    `Source repository: ${REPO_URL}`,
    "",
    "Important stability note:",
    `- Do not rely on this API shape; assume endpoints and response shapes can change without notice.`,
    `- For anything important or long-lived, inspect the implementation in ${REPO_URL} or subscribe via the "using this?" button on ${HARBOUR_ORIGIN}/api.`,
    "",
    "Code Mode MCP:",
    `- Endpoint: POST ${HARBOUR_ORIGIN}/mcp (streamable HTTP, public by default, optional OAuth Bearer via /.well-known/oauth-protected-resource).`,
    `- Tools: "search" (inspect live orbs.harbour.* TypeScript declarations) and "execute" (run sandboxed JS/TS in one round-trip, read-only by default).`,
    "",
    "REST endpoints:",
    ...HARBOUR_API_SECTIONS.flatMap((s) =>
      s.endpoints.map((e) => `- ${e.method} ${e.path}: ${e.summary}`),
    ),
  ].join("\n");
}

function buildSectionPrompt(s: HarbourApiSectionDoc): string {
  const implUrl = `${REPO_BLOB_BASE}${s.sourcePath}`;
  return [
    `Reference for Silicon Harbour "${s.title}" endpoints at ${HARBOUR_ORIGIN}.`,
    s.description,
    `Implementation: ${implUrl} | Index: ${HARBOUR_ORIGIN}/llms.txt`,
    `Stability note: do not rely on this API shape; assume it may change without notice.`,
    "",
    ...s.endpoints.map(
      (e) =>
        `- ${e.method} ${HARBOUR_ORIGIN}${e.path}: ${e.summary}\n\`\`\`ts\n${e.responseType}\n\`\`\``,
    ),
  ].join("\n");
}

function buildEndpointPrompt(
  s: HarbourApiSectionDoc,
  e: HarbourApiEndpointDoc,
): string {
  const implUrl = `${REPO_BLOB_BASE}${s.sourcePath}`;
  const snippets = buildSnippets(e);
  return [
    `Reference for ${e.method} ${HARBOUR_ORIGIN}${e.path} (${s.title}).`,
    e.summary,
    `Implementation: ${implUrl} | Index: ${HARBOUR_ORIGIN}/llms.txt`,
    "",
    "Example request:",
    "```bash",
    snippets.curl,
    "```",
    "",
    "Response TypeScript shape:",
    "```ts",
    e.responseType,
    "```",
  ].join("\n");
}

const rootStyles = css({
  maxWidth: "70rem",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: space(2.5),
  ...Object.fromEntries(
    SNIPPET_LANGUAGES.map((l) => [
      `&:has(#hlang-${l.id}:checked) [data-lang]:not([data-lang='${l.id}'])`,
      { display: "none" },
    ]),
  ),
});

const topBarStyles = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: space(1),
  paddingBottom: space(1.5),
  borderBottom: "1px solid var(--hui-border)",
  "& h1": {
    margin: 0,
    fontSize: "1.5rem",
    fontWeight: 600,
    color: "var(--hui-ink)",
  },
  "& [data-spacer]": { flex: 1 },
});

const pickerStyles = css({
  display: "flex",
  border: "1px solid var(--hui-border)",
  borderRadius: "3px",
  overflow: "hidden",
  "& input": { position: "absolute", opacity: 0, pointerEvents: "none" },
  "& label": {
    padding: `${space(0.25)} ${space(0.75)}`,
    fontSize: "0.75rem",
    color: "var(--hui-muted)",
    cursor: "pointer",
  },
  "& input:checked + label": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
});

const actionBtnStyles = css({
  flex: "0 0 auto",
  fontFamily: "inherit",
  fontSize: "0.75rem",
  fontWeight: 500,
  lineHeight: 1.2,
  padding: `${space(0.3)} ${space(0.75)}`,
  background: "var(--hui-surface)",
  color: "var(--hui-ink)",
  border: "1px solid var(--hui-border)",
  borderRadius: "3px",
  cursor: "pointer",
  whiteSpace: "nowrap",
  "&:hover": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.selectedSurface,
  },
  "&[data-copied='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    borderColor: tokens.selectedSurface,
  },
});

const sectionStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  paddingBottom: space(2),
  borderBottom: "1px solid var(--hui-border)",
});

const stickyHeaderStyles = css({
  position: "sticky",
  top: 0,
  zIndex: 3,
  padding: `${space(0.75)} 0`,
  background: "var(--hui-surface)",
  borderBottom: "1px solid var(--hui-border)",
});

const headerRowStyles = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: `${space(0.5)} ${space(0.875)}`,
  "& h2": { margin: 0, fontSize: "1.0625rem", fontWeight: 600 },
  "& code": {
    fontFamily: "var(--hui-font-mono)",
    fontSize: "0.8125rem",
    color: "var(--hui-muted)",
  },
  "& [data-meta]": {
    marginLeft: "auto",
    display: "inline-flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space(0.75),
  },
  "& [data-meta] a": {
    fontFamily: "var(--hui-font-mono)",
    fontSize: "0.75rem",
    color: "var(--hui-muted)",
    textDecoration: "none",
  },
  "& [data-meta] a:hover": { textDecoration: "underline" },
});

const endpointGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
  gap: space(2),
  alignItems: "start",
  "@media (max-width: 960px)": { gridTemplateColumns: "minmax(0, 1fr)" },
});

const responseTabsWrapStyles = css({
  marginTop: space(1),
  "&:has([data-resp-radio='example']:checked) [data-resp-pane='ts']": {
    display: "none",
  },
  "&:has([data-resp-radio='ts']:checked) [data-resp-pane='example']": {
    display: "none",
  },
});

const responseTabsBarStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  marginBottom: space(0.5),
  "& span": {
    fontSize: "0.75rem",
    fontWeight: 500,
    color: "var(--hui-muted)",
  },
});

const paramTableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.8125rem",
  marginTop: space(0.75),
  "& td": {
    verticalAlign: "top",
    padding: `${space(0.375)} ${space(0.75)} ${space(0.375)} 0`,
    borderTop: "1px solid var(--hui-border)",
  },
  "& td:first-child": { whiteSpace: "nowrap" },
});

const notifyDialogStyles = css({
  width: "min(25rem, calc(100vw - 2rem))",
  padding: space(2.5),
  border: "1px solid var(--hui-border)",
  borderRadius: "4px",
  background: "var(--hui-surface)",
  color: "var(--hui-ink)",
  boxShadow: "0 20px 50px rgba(0, 0, 0, 0.16)",
  "&::backdrop": { background: "rgba(15, 23, 42, 0.4)" },
  "& h2": { margin: `0 0 ${space(0.75)}`, fontSize: "1.0625rem" },
  "& p": {
    margin: `0 0 ${space(1.25)}`,
    fontSize: "0.8125rem",
    color: "var(--hui-muted)",
  },
  "& label": {
    display: "block",
    fontSize: "0.8125rem",
    fontWeight: 500,
    marginBottom: space(1),
  },
  "& input": {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    marginTop: space(0.25),
    padding: `${space(0.5)} ${space(0.75)}`,
    fontSize: "0.875rem",
    border: "1px solid var(--hui-border)",
    borderRadius: "3px",
  },
  "& [data-actions]": {
    display: "flex",
    justifyContent: "flex-end",
    gap: space(0.75),
    marginTop: space(1.25),
  },
  "& [data-status]": {
    marginTop: space(0.75),
    fontSize: "0.8125rem",
    minHeight: "1.25rem",
  },
});

export function HarbourApiPage(
  handle: Handle<{
    mcpTools?: ReadonlyArray<{
      name: string;
      description: string;
      access: "public" | "authenticated";
    }>;
  }>,
) {
  return () => {
    void handle.props.mcpTools;
    const mcpConfigJson = JSON.stringify(
      {
        mcpServers: {
          siliconharbour: { url: `${HARBOUR_ORIGIN}/mcp` },
        },
      },
      null,
      2,
    );

    return (
      <HarbourShell title="API & MCP | Silicon Harbour" active="api">
        <div mix={[rootStyles]}>
          <header mix={[topBarStyles]}>
            <h1>Silicon Harbour API &amp; MCP</h1>
            <span data-spacer />
            <button
              type="button"
              mix={[actionBtnStyles]}
              data-copy-prompt={buildRootPrompt()}
              title="Copy an AI prompt covering the Silicon Harbour REST API, Code Mode MCP, and llms.txt"
            >
              copy prompt
            </button>
            <button
              type="button"
              mix={[actionBtnStyles]}
              data-notify-domain="all"
              data-notify-title="Silicon Harbour API"
            >
              using this?
            </button>
            <div
              mix={[pickerStyles]}
              role="radiogroup"
              aria-label="Example language"
            >
              {SNIPPET_LANGUAGES.map((l, i) => (
                <>
                  <input
                    type="radio"
                    name="hlang"
                    id={`hlang-${l.id}`}
                    value={l.id}
                    checked={i === 0}
                  />
                  <label for={`hlang-${l.id}`}>{l.label}</label>
                </>
              ))}
            </div>
          </header>

          <div mix={[endpointGridStyles]}>
            <div style="display:flex;flex-direction:column;gap:0.75rem">
              <p style="margin:0;color:var(--hui-muted);line-height:1.6">
                Public JSON REST endpoints, RSS/iCal feeds, and a Code Mode MCP
                server for Newfoundland &amp; Labrador&apos;s tech directory,
                jobs, events, and news. Read endpoints are open to everyone;
                organization moderators and admins can authenticate via OAuth
                Bearer tokens for scoped writes.
              </p>
              <p style="margin:0;color:var(--hui-muted);font-size:0.875rem;line-height:1.5">
                Also mirrored under{" "}
                <a
                  href="https://api.harrhy.xyz/#domain-harbour"
                  mix={[footerLinkStyles]}
                >
                  api.harrhy.xyz/harbour/*
                </a>
                . Building on this? Hit{" "}
                <strong style="color:var(--hui-ink)">using this?</strong> to get
                a heads-up before breaking changes.
              </p>
              <p style="margin:0;font-size:0.8125rem;color:var(--hui-muted)">
                <a href="/llms.txt" mix={[footerLinkStyles]}>
                  llms.txt
                </a>{" "}
                ·{" "}
                <a
                  href={`${REPO_BLOB_BASE}apps/hub/src/orbs/harbour/store/index.ts`}
                  mix={[footerLinkStyles]}
                >
                  source
                </a>{" "}
                ·{" "}
                <a href="/stay-connected" mix={[footerLinkStyles]}>
                  feeds
                </a>
              </p>
            </div>
            <div>
              <CodeBlock
                label="MCP config"
                language="JSON"
                source={mcpConfigJson}
                tokens={tokensFor(mcpConfigJson, "json")}
              />
            </div>
          </div>

          {HARBOUR_API_SECTIONS.map((sec) => (
            <section
              key={sec.id}
              id={`section-${sec.id}`}
              mix={[sectionStyles]}
            >
              <header mix={[stickyHeaderStyles]}>
                <div mix={[headerRowStyles]}>
                  <h2>{sec.title}</h2>
                  <code>{sec.prefix}</code>
                  <div data-meta>
                    <a
                      href={`${REPO_BLOB_BASE}${sec.sourcePath}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {sec.sourcePath.replace("apps/hub/src/", "")} →
                    </a>
                    <button
                      type="button"
                      mix={[actionBtnStyles]}
                      data-copy-prompt={buildSectionPrompt(sec)}
                    >
                      copy prompt
                    </button>
                    <button
                      type="button"
                      mix={[actionBtnStyles]}
                      data-notify-domain={sec.id}
                      data-notify-title={sec.title}
                    >
                      using this?
                    </button>
                  </div>
                </div>
                <p style="margin:0.35rem 0 0;font-size:0.8125rem;color:var(--hui-muted);line-height:1.45">
                  {sec.description}
                </p>
              </header>

              {sec.endpoints.map((ep) => {
                const snippets = buildSnippets(ep);
                const respJson =
                  ep.response !== undefined
                    ? JSON.stringify(ep.response, null, 2)
                    : null;
                return (
                  <article key={ep.id} id={ep.id} mix={[endpointGridStyles]}>
                    <div>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;margin-bottom:0.35rem">
                        <h3 style="margin:0;font-size:1rem;font-weight:600">
                          {ep.title}
                        </h3>
                        <button
                          type="button"
                          mix={[actionBtnStyles]}
                          data-copy-prompt={buildEndpointPrompt(sec, ep)}
                        >
                          copy prompt
                        </button>
                      </div>
                      <div style="display:inline-flex;align-items:center;gap:0.5rem;margin-bottom:0.5rem;font-family:var(--hui-font-mono);font-size:0.8125rem">
                        <span
                          style={
                            ep.method === "POST"
                              ? "color:#15803d;font-weight:600"
                              : "color:#1d4ed8;font-weight:600"
                          }
                        >
                          {ep.method}
                        </span>
                        <code>{ep.path}</code>
                      </div>
                      <p style="margin:0 0 0.5rem;color:var(--hui-muted);font-size:0.875rem;line-height:1.5">
                        {ep.summary}
                      </p>
                      {ep.params?.length ? (
                        <table mix={[paramTableStyles]}>
                          <tbody>
                            {ep.params.map((p) => (
                              <tr key={p.name}>
                                <td>
                                  <code style="font-family:var(--hui-font-mono)">
                                    {p.name}
                                  </code>
                                  <div style="font-family:var(--hui-font-mono);font-size:0.72rem;color:var(--hui-muted)">
                                    {p.type}
                                    {p.required ? " · required" : ""}
                                  </div>
                                </td>
                                <td style="color:var(--hui-muted)">
                                  {p.description}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : null}
                      <p style="margin:0.5rem 0 0;font-size:0.8125rem;color:var(--hui-muted)">
                        {ep.returns}
                      </p>
                    </div>

                    <div>
                      {SNIPPET_LANGUAGES.map((l) => (
                        <div key={l.id} data-lang={l.id}>
                          <CodeBlock
                            label="Request"
                            language={l.label}
                            source={snippets[l.id]}
                            tokens={tokensFor(snippets[l.id], l.highlight)}
                          />
                        </div>
                      ))}

                      <div mix={[responseTabsWrapStyles]}>
                        <div mix={[responseTabsBarStyles]}>
                          <span>Response</span>
                          <div
                            mix={[pickerStyles]}
                            role="radiogroup"
                            aria-label={`${ep.title} response view`}
                          >
                            <input
                              type="radio"
                              name={`hresp-${ep.id}`}
                              id={`hresp-${ep.id}-example`}
                              data-resp-radio="example"
                              checked
                            />
                            <label for={`hresp-${ep.id}-example`}>
                              Example
                            </label>
                            <input
                              type="radio"
                              name={`hresp-${ep.id}`}
                              id={`hresp-${ep.id}-ts`}
                              data-resp-radio="ts"
                            />
                            <label for={`hresp-${ep.id}-ts`}>TypeScript</label>
                          </div>
                        </div>
                        <div data-resp-pane="example">
                          {respJson !== null ? (
                            <CodeBlock
                              label="Example"
                              language={
                                ep.method === "POST"
                                  ? "200 · event data"
                                  : "200 · JSON"
                              }
                              source={respJson}
                              tokens={tokensFor(respJson, "json")}
                            />
                          ) : ep.responseText ? (
                            <CodeBlock
                              label="Example"
                              language={ep.responseText.language}
                              source={ep.responseText.body}
                              tokens={tokensFor(
                                ep.responseText.body,
                                ep.responseText.highlight,
                              )}
                            />
                          ) : null}
                        </div>
                        <div data-resp-pane="ts">
                          <CodeBlock
                            label="TypeScript"
                            language="ts"
                            source={ep.responseType}
                            tokens={tokensFor(ep.responseType, "typescript")}
                          />
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
        </div>

        <dialog id="api-notify-dialog" mix={[notifyDialogStyles]}>
          <h2 data-dialog-title>using this?</h2>
          <p>
            Drop your email and I&apos;ll reach out ahead of time if these
            endpoints change. Separate list per section, double opt-in,
            unsubscribe anytime.
          </p>
          <form method="post" action="/api/notify">
            <input type="hidden" name="domain" value="all" />
            <label>
              email
              <input
                type="email"
                name="email"
                required
                placeholder="you@example.com"
                autocomplete="email"
              />
            </label>
            <label>
              what are you building? (optional)
              <input
                type="text"
                name="project"
                maxLength={200}
                placeholder="e.g. job board, calendar sync, agent"
              />
            </label>
            <div data-status role="status" aria-live="polite" />
            <div data-actions>
              <button type="button" mix={[actionBtnStyles]} data-cancel>
                cancel
              </button>
              <button type="submit" mix={[actionBtnStyles]}>
                notify me
              </button>
            </div>
          </form>
        </dialog>
        <script type="module" src="/assets/api-docs-client.js" />
      </HarbourShell>
    );
  };
}
