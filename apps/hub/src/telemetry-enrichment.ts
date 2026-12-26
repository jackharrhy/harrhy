import type { HubEnv } from "./env.ts";

export interface RequestGeoInfo {
  country: string;
  city: string;
  colo: string;
  lat: number | null;
  lng: number | null;
}

export interface ParsedUserAgent {
  browser: string;
  os: string;
  device: "desktop" | "mobile" | "tablet" | "bot";
  isBot: boolean;
}

export interface SiteAnalyticsSummary {
  siteId: string;
  days: number;
  totals: {
    views: number;
    uniqueVisitors: number;
    activeVisitors?: number;
    botRequests?: number;
    human404s?: number;
    bot404s?: number;
    errors: number;
    avgDurationMs: number | null;
    lcpAvgMs: number | null;
    inpAvgMs: number | null;
    clsAvg: number | null;
  };
  series: Array<{
    ts: number;
    label: string;
    views: number;
    uniqueVisitors: number;
    errors: number;
  }>;
  topPages: Array<{
    path: string;
    views: number;
    errors: number;
    avgMs: number;
    sparkline?: number[];
  }>;
  topReferrers: Array<{ host: string; views: number }>;
  topReferrerUrls?: Array<{ url: string; host: string; views: number }>;
  topCampaigns?: Array<{ campaign: string; views: number }>;
  topEntryPages?: Array<{ path: string; views: number }>;
  topExitPages?: Array<{ path: string; views: number }>;
  topBots?: Array<{ name: string; category: string; requests: number }>;
  top404s?: Array<{ path: string; human: number; bot: number }>;
  topCountries: Array<{ country: string; views: number }>;
  topBrowsers: Array<{ browser: string; views: number }>;
  topDevices: Array<{ device: string; views: number }>;
  topViewports: Array<{ bucket: string; views: number }>;
}

function roundCoord(val: unknown): number | null {
  const n =
    typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
  if (!Number.isFinite(n)) return null;
  // Round to 1 decimal (~11 km) for privacy while keeping globe arcs crisp.
  return Math.round(n * 10) / 10;
}

export function extractGeoFields(
  request: Request,
  isDev: boolean,
): RequestGeoInfo {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf;
  const country =
    typeof cf?.country === "string" && cf.country.length > 0
      ? cf.country.toUpperCase()
      : isDev
        ? "CA"
        : "";
  const city =
    typeof cf?.city === "string" && cf.city.length > 0
      ? cf.city
      : isDev
        ? "St. John's"
        : "";
  const colo =
    typeof cf?.colo === "string" && cf.colo.length > 0
      ? cf.colo.toUpperCase()
      : isDev
        ? "YYT"
        : "";
  const lat = roundCoord(cf?.latitude) ?? (isDev ? 47.6 : null);
  const lng = roundCoord(cf?.longitude) ?? (isDev ? -52.7 : null);
  return { country, city, colo, lat, lng };
}

const BOT_SIGNATURES: ReadonlyArray<{
  pattern: RegExp;
  name: string;
  category: string;
}> = [
  // AI crawlers
  { pattern: /OAI-SearchBot/i, name: "OAI-SearchBot", category: "AI Crawler" },
  { pattern: /ChatGPT-User/i, name: "ChatGPT-User", category: "AI Crawler" },
  { pattern: /GPTBot/i, name: "GPTBot", category: "AI Crawler" },
  {
    pattern: /ClaudeBot|Claude-Web|anthropic-ai/i,
    name: "ClaudeBot",
    category: "AI Crawler",
  },
  { pattern: /PerplexityBot/i, name: "PerplexityBot", category: "AI Crawler" },
  { pattern: /KeenableBot/i, name: "KeenableBot", category: "AI Crawler" },
  { pattern: /Bytespider/i, name: "Bytespider", category: "AI Crawler" },
  { pattern: /CCBot/i, name: "CCBot", category: "AI Crawler" },
  {
    pattern: /Meta-ExternalAgent|meta-externalfetcher/i,
    name: "Meta AI",
    category: "AI Crawler",
  },
  { pattern: /Amazonbot/i, name: "Amazonbot", category: "AI Crawler" },
  // Search engines & SEO
  {
    pattern: /Googlebot|Google-InspectionTool|Mediapartners-Google/i,
    name: "Googlebot",
    category: "Search",
  },
  { pattern: /Bingbot|bingpreview/i, name: "Bingbot", category: "Search" },
  { pattern: /Applebot/i, name: "Applebot", category: "Search" },
  { pattern: /DuckDuckBot/i, name: "DuckDuckBot", category: "Search" },
  { pattern: /YandexBot/i, name: "YandexBot", category: "Search" },
  { pattern: /Baiduspider/i, name: "Baiduspider", category: "Search" },
  { pattern: /AhrefsBot/i, name: "AhrefsBot", category: "SEO" },
  { pattern: /SemrushBot/i, name: "SemrushBot", category: "SEO" },
  { pattern: /MJ12bot/i, name: "MJ12bot", category: "SEO" },
  // Social link previews
  { pattern: /Bluesky|Cardyb/i, name: "Bluesky", category: "Social" },
  { pattern: /Discordbot/i, name: "Discordbot", category: "Social" },
  { pattern: /Slackbot/i, name: "Slackbot", category: "Social" },
  { pattern: /Twitterbot/i, name: "Twitterbot", category: "Social" },
  {
    pattern: /facebookexternalhit|Facebot/i,
    name: "Facebook",
    category: "Social",
  },
  { pattern: /WhatsApp/i, name: "WhatsApp", category: "Social" },
  { pattern: /TelegramBot/i, name: "TelegramBot", category: "Social" },
  { pattern: /LinkedInBot/i, name: "LinkedInBot", category: "Social" },
  // Calendar & RSS/feed clients
  {
    pattern: /dataaccessd|CalendarAgent/i,
    name: "Apple Calendar",
    category: "Feed / Cal",
  },
  {
    pattern: /Feedbin|Feedly|Inoreader|Miniflux|NetNewsWire|NewsBlur|FreshRSS/i,
    name: "RSS Reader",
    category: "Feed / Cal",
  },
  // CLI, headless & monitors
  {
    pattern: /HeadlessChrome|Playwright|Puppeteer/i,
    name: "Headless Browser",
    category: "Automation",
  },
  {
    pattern: /Lighthouse|Pingdom|Uptime|Datadog/i,
    name: "Monitor",
    category: "Monitor",
  },
  { pattern: /curl\//i, name: "curl", category: "CLI / Script" },
  { pattern: /Wget\//i, name: "wget", category: "CLI / Script" },
  {
    pattern: /python-requests|python-urllib|httpx|aiohttp/i,
    name: "Python",
    category: "CLI / Script",
  },
  { pattern: /Go-http-client/i, name: "Go HTTP", category: "CLI / Script" },
  {
    pattern: /node-fetch|undici/i,
    name: "Node HTTP",
    category: "CLI / Script",
  },
];

const BOT_RE =
  /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|twitterbot|bluesky|discordbot|slackbot|whatsapp|telegrambot|curl\/|wget\/|python-requests|go-http-client|headlesschrome|lighthouse|pingdom|uptime|datadog|dataaccessd/i;

export function parseUserAgent(rawUa: string | null): ParsedUserAgent {
  const ua = rawUa ?? "";
  if (!ua) {
    return {
      browser: "Empty UA",
      os: "CLI / Script",
      device: "bot",
      isBot: true,
    };
  }
  for (const sig of BOT_SIGNATURES) {
    if (sig.pattern.test(ua)) {
      return {
        browser: sig.name,
        os: sig.category,
        device: "bot",
        isBot: true,
      };
    }
  }
  if (BOT_RE.test(ua)) {
    return { browser: "Other Bot", os: "Bot", device: "bot", isBot: true };
  }

  let browser = "Other";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  let os = "Other";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Windows NT/i.test(ua)) os = "Windows";
  else if (/Linux/i.test(ua)) os = "Linux";

  const device: ParsedUserAgent["device"] = /iPad|Tablet/i.test(ua)
    ? "tablet"
    : /Mobile|iPhone|Android/i.test(ua)
      ? "mobile"
      : "desktop";

  return { browser, os, device, isBot: false };
}

export function extractRefererHost(
  request: Request,
  requestHost: string,
): string {
  const raw = request.headers.get("Referer");
  if (!raw) return "";
  try {
    const refUrl = new URL(raw);
    const refHost = refUrl.hostname.toLowerCase();
    if (!refHost || refHost === requestHost.toLowerCase()) return "";
    return refHost;
  } catch {
    return "";
  }
}

/**
 * Returns a privacy-safe full referrer URL (`https://host/path`, without query
 * params or fragments so tokens/emails never leak into telemetry).
 */
export function extractRefererUrl(
  request: Request,
  requestHost: string,
): string {
  const raw = request.headers.get("Referer");
  if (!raw) return "";
  try {
    const refUrl = new URL(raw);
    if (refUrl.protocol !== "https:" && refUrl.protocol !== "http:") return "";
    const refHost = refUrl.hostname.toLowerCase();
    if (!refHost || refHost === requestHost.toLowerCase()) return "";
    const cleanPath = refUrl.pathname.replace(/\/+$/, "") || "/";
    return `${refUrl.protocol}//${refHost}${cleanPath === "/" ? "" : cleanPath}`.slice(
      0,
      180,
    );
  } catch {
    return "";
  }
}

export function extractCampaignSource(url: URL): string {
  const raw =
    url.searchParams.get("utm_source") ??
    url.searchParams.get("ref") ??
    url.searchParams.get("via") ??
    "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .slice(0, 64);
}

/**
 * The caller's address as Caddy saw it. Caddy trusts no upstream proxies, so it
 * overwrites X-Forwarded-For with the real peer; CF-Connecting-IP is only a
 * fallback, since nothing strips a client-sent one on this path.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers
    .get("X-Forwarded-For")
    ?.split(",")[0]
    ?.trim();
  const address =
    forwarded || request.headers.get("CF-Connecting-IP")?.trim() || "";
  return address.slice(0, 64);
}

/**
 * Privacy-preserving daily unique visitor hash (GoatCounter / Counterscale style).
 * Uses the UTC day + secret as a daily rotating salt so NO IP address is ever stored.
 */
export async function computeDailyVisitorHash(
  request: Request,
  siteId: string,
  secret: string,
): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const ip =
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "local";
  const ua = request.headers.get("User-Agent") ?? "";
  const input = `${day}|${secret}|${siteId}|${ip}|${ua}`;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function getTelemetryBaseUrl(env: HubEnv): string | null {
  const raw = env.TELEMETRY_OTLP_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function fetchSiteAnalyticsFromTelemetry(
  env: HubEnv,
  siteId: string,
  days = 14,
): Promise<SiteAnalyticsSummary | null> {
  const base = getTelemetryBaseUrl(env);
  if (!base) return null;
  try {
    const url = `${base}/api/analytics?site=${encodeURIComponent(siteId)}&days=${encodeURIComponent(String(days))}`;
    const headers: Record<string, string> = {};
    if (env.TELEMETRY_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${env.TELEMETRY_TOKEN.trim()}`;
    }
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return (await res.json()) as SiteAnalyticsSummary;
  } catch {
    return null;
  }
}

/**
 * Tiny (~900 B) privacy-first Core Web Vitals & viewport beacon for public sites.
 * Zero cookies, zero storage, zero PII — fires once on pagehide via sendBeacon.
 */
export const TELEMETRY_BEACON_OPT_OUT_HEADER = "X-Telemetry-Beacon";

const TELEMETRY_BEACON_TAG =
  '<script defer src="/_telemetry/beacon.js"></script>';

/**
 * Auto opt-in Web Vitals beacon injector for public HTML responses.
 * Routes that should not emit browser vitals can set `X-Telemetry-Beacon: off`.
 */
export async function injectTelemetryBeacon(
  response: Response,
  options?: { optOut?: boolean },
): Promise<Response> {
  const optOut =
    options?.optOut === true ||
    response.headers.get(TELEMETRY_BEACON_OPT_OUT_HEADER)?.toLowerCase() ===
      "off";
  const contentType = response.headers.get("Content-Type") ?? "";
  if (optOut || response.status !== 200 || !contentType.includes("text/html")) {
    if (response.headers.has(TELEMETRY_BEACON_OPT_OUT_HEADER)) {
      const headers = new Headers(response.headers);
      headers.delete(TELEMETRY_BEACON_OPT_OUT_HEADER);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  }

  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete(TELEMETRY_BEACON_OPT_OUT_HEADER);
  if (html.includes("/_telemetry/beacon.js")) {
    return new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  const injected = html.includes("</body>")
    ? html.replace("</body>", `${TELEMETRY_BEACON_TAG}</body>`)
    : html.includes("</head>")
      ? html.replace("</head>", `${TELEMETRY_BEACON_TAG}</head>`)
      : `${html}${TELEMETRY_BEACON_TAG}`;
  headers.delete("Content-Length");
  return new Response(injected, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const TELEMETRY_BEACON_JS = `(()=>{if(navigator.doNotTrack==="1")return;let lcp=null,inp=null,cls=0,sent=false;const obs=(t,fn)=>{try{const o=new PerformanceObserver(l=>{for(const e of l.getEntries())fn(e)});o.observe({type:t,buffered:true})}catch{}};obs("largest-contentful-paint",e=>{lcp=Math.round(e.startTime)});obs("layout-shift",e=>{if(!e.hadRecentInput)cls+=e.value});obs("event",e=>{const d=Math.round(e.duration);if(d>0&&(inp===null||d>inp))inp=d});const vp=()=>{const w=window.innerWidth;return w<640?"mobile":w<1024?"tablet":w<1440?"desktop":"wide"};const send=()=>{if(sent)return;sent=true;const body=JSON.stringify({path:location.pathname||"/",viewport:vp(),lcp,inp,cls:Math.round(cls*1000)/1000});try{if(!navigator.sendBeacon("/_telemetry/vitals",new Blob([body],{type:"application/json"}))){fetch("/_telemetry/vitals",{method:"POST",headers:{"Content-Type":"application/json"},body,keepalive:true})}}catch{}};addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")send()});addEventListener("pagehide",send);})();`;
