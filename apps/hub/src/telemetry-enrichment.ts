import { newHttpBatchRpcSession } from "@harrhy/orbit/rpc";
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
  browserVersion: string;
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
      browserVersion: "",
      os: "CLI / Script",
      device: "bot",
      isBot: true,
    };
  }
  for (const sig of BOT_SIGNATURES) {
    if (sig.pattern.test(ua)) {
      return {
        browser: sig.name,
        browserVersion: "",
        os: sig.category,
        device: "bot",
        isBot: true,
      };
    }
  }
  if (BOT_RE.test(ua)) {
    return {
      browser: "Other Bot",
      browserVersion: "",
      os: "Bot",
      device: "bot",
      isBot: true,
    };
  }

  let browser = "Other";
  let major = "";
  let m: RegExpExecArray | null = null;
  if ((m = /\bMSIE\s+(\d+)/i.exec(ua))) {
    browser = "IE";
    major = m[1]!;
  } else if (/Trident\//i.test(ua)) {
    browser = "IE";
    major =
      /\brv:(\d+)/i.exec(ua)?.[1] ?? (/Trident\/7\./i.test(ua) ? "11" : "");
  } else if ((m = /\bEdg(?:e|A|iOS)?\/(\d+)/i.exec(ua)) || /Edg\//i.test(ua)) {
    browser = "Edge";
    major = m?.[1] ?? "";
  } else if ((m = /\bOPR\/(\d+)/i.exec(ua)) || /OPR\/|Opera/i.test(ua)) {
    browser = "Opera";
    major =
      m?.[1] ??
      /\bVersion\/(\d+)/i.exec(ua)?.[1] ??
      /\bOpera[\s/](\d+)/i.exec(ua)?.[1] ??
      "";
  } else if (
    (m = /\b(?:Firefox|FxiOS)\/(\d+)/i.exec(ua)) ||
    /Firefox\/|FxiOS\//i.test(ua)
  ) {
    browser = "Firefox";
    major = m?.[1] ?? "";
  } else if (
    (m = /\b(?:Chrome|CriOS)\/(\d+)/i.exec(ua)) ||
    /Chrome\/|CriOS\//i.test(ua)
  ) {
    browser = "Chrome";
    major = m?.[1] ?? "";
  } else if (/Safari\//i.test(ua)) {
    browser = "Safari";
    major =
      /\bVersion\/(\d+)/i.exec(ua)?.[1] ??
      /\bCPU (?:iPhone )?OS (\d+)_/i.exec(ua)?.[1] ??
      "";
  }

  const browserVersion = browser === "Other" ? "" : major;

  let os = "Other";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Windows NT|Win64|WOW64/i.test(ua)) os = "Windows";
  else if (/Linux/i.test(ua)) os = "Linux";

  const device: ParsedUserAgent["device"] = /iPad|Tablet/i.test(ua)
    ? "tablet"
    : /Mobile|iPhone|Android/i.test(ua)
      ? "mobile"
      : "desktop";

  return { browser, browserVersion, os, device, isBot: false };
}

/** True when `rawUa` is a descriptive custom UA (not empty, browser, or generic HTTP client). */
export function isCustomApiUserAgent(rawUa: string | null): boolean {
  const ua = (rawUa ?? "").trim();
  if (ua.length < 3 || /^mozilla\/[45]\.0\b/i.test(ua)) return false;
  const parsed = parseUserAgent(ua);
  if (parsed.os === "CLI / Script" || parsed.os === "Automation") return false;
  if (!parsed.isBot && parsed.browser !== "Other") return false;
  return true;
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
  const ip = clientAddress(request) || "local";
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
    const headers: Record<string, string> = {};
    if (env.TELEMETRY_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${env.TELEMETRY_TOKEN.trim()}`;
    }
    const rpc = newHttpBatchRpcSession<{
      getAnalytics(params: {
        siteId: string;
        days: number;
      }): Promise<SiteAnalyticsSummary>;
    }>(new Request(`${base}/rpc`, { headers }));
    return await rpc.getAnalytics({ siteId, days });
  } catch {
    return null;
  }
}

/**
 * Compact (~2.5 KB), ES5-compatible, privacy-first telemetry beacon for public sites.
 * Zero cookies, zero storage, zero PII — reports Core Web Vitals, uncaught JS /
 * resource errors, and opt-in WebGL/WebGPU/MapLibre render performance samples.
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

export const TELEMETRY_BEACON_JS = `(function(){var W=window,N=W.navigator||{},R=Math.round,J="application/json";if(N.doNotTrack==="1")return;var lcp=null,inp=null,cls=0,vs=0,ec=0,seen={},pc=0,ext=/(?:chrome|moz|safari(?:-web)?)-extension:\\/\\//i;function S(v){return v==null?"":String(v)}function io(v){return!!v&&typeof v==="object"}function cl(s){return typeof s==="string"?s.split("?")[0].split("#")[0]:""}function pt(){return cl(W.location&&W.location.pathname)||"/"}function vp(){var w=W.innerWidth||0;return w<640?"mobile":w<1024?"tablet":w<1440?"desktop":"wide"}function tx(k,d){var u="/_telemetry/"+k,b=JSON.stringify(d);try{if(N.sendBeacon&&W.Blob&&N.sendBeacon(u,new W.Blob([b],{type:J})))return;if(W.fetch){var p=W.fetch(u,{method:"POST",headers:{"Content-Type":J},body:b,keepalive:!0});if(p&&p.catch)p.catch(function(){});return}if(W.XMLHttpRequest){var x=new W.XMLHttpRequest();x.open("POST",u,!0);x.setRequestHeader("Content-Type",J);x.send(b)}}catch(e){}}function ob(t,fn){try{var o=new W.PerformanceObserver(function(l){var a=l.getEntries();for(var i=0;i<a.length;i++)fn(a[i])});o.observe({type:t,buffered:!0})}catch(e){}}ob("largest-contentful-paint",function(e){lcp=R(e.startTime)});ob("layout-shift",function(e){if(!e.hadRecentInput)cls+=e.value});ob("event",function(e){var d=R(e.duration);if(d>0&&(inp===null||d>inp))inp=d});function sv(){if(vs)return;vs=1;tx("vitals",{path:pt(),viewport:vp(),lcp:lcp,inp:inp,cls:R(cls*1000)/1000})}function on(t,fn,c){if(W.addEventListener)W.addEventListener(t,fn,!!c)}on("visibilitychange",function(){if(W.document&&W.document.visibilityState==="hidden")sv()});on("pagehide",sv);function se(ty,m,sr,ln,co,st,cp){if(ec>=5)return;ty=S(ty||"Error").slice(0,80);m=S(m).slice(0,300);sr=cl(sr).slice(0,300);st=S(st).slice(0,1500);if((!m&&!sr)||m.indexOf("ResizeObserver loop")!==-1||((m==="Script error."||m==="Script error")&&!sr)||ext.test(sr)||(!sr&&(ext.test(st)||ext.test(m))))return;var l=typeof ln==="number"&&ln>=0?Math.floor(ln):null,c=typeof co==="number"&&co>=0?Math.floor(co):null,k=ty+"|"+m+"|"+sr+"|"+(l==null?"":l);if(seen[k])return;seen[k]=1;ec++;var d={path:pt(),viewport:vp(),type:ty,message:m};if(sr)d.source=sr;if(l!=null)d.line=l;if(c!=null)d.col=c;if(st)d.stack=st;if(cp)d.component=S(cp).slice(0,64);tx("error",d)}on("error",function(e){var el=e&&e.target;if(!el||el===W||!el.tagName)return;var tg=S(el.tagName).toUpperCase();if(tg==="SCRIPT"||tg==="VIDEO"||tg==="AUDIO"||(tg==="LINK"&&S(el.rel).toLowerCase().indexOf("stylesheet")!==-1)){var u=el.src||el.href||"";if(u)se("ResourceError","Failed to load "+tg.toLowerCase(),u)}},!0);on("error",function(e){if(!e||(e.target&&e.target!==W&&e.target.tagName))return;var r=e.error,o=io(r);se((o&&r.name)||"Error",(o&&r.message)||e.message||S(r),e.filename||"",e.lineno,e.colno,(o&&r.stack)||"")});on("unhandledrejection",function(e){var r=e?e.reason:null,o=io(r),n=o?S(r.name):"",m=o?S(r.message):"";se("UnhandledRejection",o?(n&&m&&n!=="Error"&&m.indexOf(n)!==0?n+": "+m:m||n||"Unhandled rejection"):(r==null?"Unhandled rejection":S(r)),"",null,null,(o&&r.stack)||"")});W.__harrhyReportError=function(r,x){x=x||{};var o=io(r);se(x.type||(o&&r.name)||"Error",o&&r.message?S(r.message):S(r||"Unknown error"),x.source||"",x.line,x.col,(o&&r.stack)||"",x.component)};W.__harrhyReportPerf=function(m){if(pc>=3||!io(m))return;pc++;var d={},k;for(k in m)if(Object.prototype.hasOwnProperty.call(m,k))d[k]=m[k];d.path=cl(m.path)||pt();d.viewport=m.viewport||vp();tx("perf",d)};})();`;
