export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version",
};

export function withCors(response: Response): Response {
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

export function jsonResponse(
  body: unknown,
  status = 200,
  cacheControl = "public, max-age=60",
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

export function redirectToAuthBounce(
  authOrigin: string,
  nextUrl: string,
): Response {
  const bounce = new URL("/bounce", authOrigin);
  bounce.searchParams.set("next", nextUrl);
  return Response.redirect(bounce.toString(), 303);
}

export function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function toRssDate(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return new Date().toUTCString();
  return new Date(ms).toUTCString();
}

export interface RssChannelMeta {
  readonly title: string;
  readonly link: string;
  readonly description: string;
  readonly selfUrl: string;
}

export interface RssItemInput {
  readonly title: string;
  readonly link: string;
  readonly guid: string;
  readonly description?: string;
  readonly pubDate?: string;
  readonly categories?: readonly string[];
}

export function renderRssXml(
  channel: RssChannelMeta,
  items: readonly RssItemInput[],
): string {
  const itemXml = items
    .map((item) => {
      const cats = (item.categories ?? [])
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(item.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
        item.description
          ? `      <description>${escapeXml(item.description)}</description>`
          : "",
        item.pubDate
          ? `      <pubDate>${escapeXml(item.pubDate)}</pubDate>`
          : "",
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

export function rssResponse(xml: string, maxAgeSeconds = 120): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAgeSeconds}`,
    },
  });
}

/**
 * Coerces a `FormData` payload into a plain key-value object suitable for Zod v4
 * `z.coerce` / object schema validation.
 */
export function coerceFormData(
  formData: FormData,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== "string") continue;
    const prev = out[key];
    if (prev === undefined) {
      out[key] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      out[key] = [prev, value];
    }
  }
  return out;
}
