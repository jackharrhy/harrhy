/**
 * Storm closures: NL Schools' status page, town and MUN news feeds, and 511 ferries.
 * Each source is public and published for people to read; we keep titles, links and statuses.
 */

export const SCHOOLS_CREDIT = "NL Schools";
export const SCHOOLS_URL =
  "https://www.nlschools.ca/schools/generated/schoolstatus.html";
export const SCHOOLS_PAGE = "https://www.nlschools.ca/schools/school-status/";

export const NEWS_FEEDS: readonly { source: string; url: string }[] = [
  { source: "City of St. John's", url: "https://www.stjohns.ca/news/rss" },
  { source: "Town of Paradise", url: "https://www.paradise.ca/news/rss" },
  { source: "Town of Torbay", url: "https://www.torbay.ca/news-notices/rss" },
  {
    source: "Town of Conception Bay South",
    url: "https://www.conceptionbaysouth.ca/feed/",
  },
  { source: "City of Corner Brook", url: "https://www.cornerbrook.com/feed/" },
  {
    source: "Memorial University",
    url: "https://gazette.mun.ca/category/campus-and-community/feed/",
  },
];

/** Titles that matter when the weather turns; everything else stays off the storm list. */
const STORM_WORDS =
  /\b(clos(ed|ure|ures|ing)|cancel+(ed|ation|ations)?|delay(ed)?|postpon(ed|ement)|storm|weather|snow|plow|parking ban|warming cent(re|er)s?|boil water|state of emergency|power outage|early dismissal)\b/i;

export function isStormNotice(title: string): boolean {
  return STORM_WORDS.test(title);
}

export interface SchoolStatus {
  name: string;
  town: string;
  status: string;
  notes: string | null;
  region: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "\u2019",
  lsquo: "\u2018",
  ldquo: "\u201c",
  rdquo: "\u201d",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
};

/** Plain text of an HTML or RSS fragment. */
export function plainText(fragment: string): string {
  return fragment
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
      if (code.startsWith("#")) {
        const n =
          code[1]?.toLowerCase() === "x"
            ? Number.parseInt(code.slice(2), 16)
            : Number(code.slice(1));
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/[ \t\r]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** "CLOSED FOR HOLIDAY" to "Closed for holiday". */
function sentenceCase(s: string): string {
  const lower = s.trim().toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** The rows of NL Schools' status table. Only schools with something to report are listed. */
export function parseSchoolStatus(html: string): SchoolStatus[] {
  const body = /<tbody>([\s\S]*?)<\/tbody>/i.exec(html)?.[1] ?? "";
  const out: SchoolStatus[] = [];
  for (const row of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (c) => plainText(c[1]!),
    );
    if (cells.length < 2) continue;
    const [name = "", town = ""] = cells[0]!.split("\n");
    const status = cells[1]!;
    if (!name || !status) continue;
    out.push({
      name: name.trim(),
      town: town.replace(/,\s*NL$/i, "").trim(),
      status: sentenceCase(status),
      notes: cells[2] || null,
      region: cells[4] ? sentenceCase(cells[4]) : null,
    });
  }
  return out;
}

export interface FeedItem {
  title: string;
  url: string;
  publishedAt: number;
}

/** RSS 2.0 items; anything without a title, link or date is skipped. */
export function parseFeed(xml: string): FeedItem[] {
  const out: FeedItem[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = m[1]!;
    const tag = (name: string) =>
      new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(
        item,
      )?.[1];
    const title = plainText(tag("title") ?? "");
    const url = plainText(tag("link") ?? "");
    const publishedAt = Date.parse(plainText(tag("pubDate") ?? ""));
    if (!title || !/^https?:\/\//.test(url) || !Number.isFinite(publishedAt))
      continue;
    out.push({ title, url, publishedAt });
  }
  return out;
}

export type FerryLevel = "on" | "off" | "alert" | "unknown";

export const FERRY_LEVELS: readonly {
  level: FerryLevel;
  label: string;
  color: string;
}[] = [
  { level: "on", label: "On schedule", color: "#0f766e" },
  { level: "alert", label: "Service alert", color: "#ca8a04" },
  { level: "off", label: "Off schedule", color: "#c2410c" },
  { level: "unknown", label: "No information", color: "#94a3b8" },
];

export function ferryLevel(status: string): FerryLevel {
  if (/alert/i.test(status)) return "alert";
  if (/off schedule|not in service|cancel/i.test(status)) return "off";
  if (/on schedule/i.test(status)) return "on";
  return "unknown";
}

export interface FerryFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: number[] };
  properties: {
    id: string;
    port: string;
    service: string;
    status: string;
    level: FerryLevel;
    details: string | null;
    updated_at: number | null;
    schedule_url: string | null;
  };
}

const link = (v: unknown) =>
  typeof v === "string" && /^https?:\/\//.test(v) ? v : null;

/** 511's ferry terminals: one point per port, with that service's latest status. */
export function parseFerries(data: unknown): FerryFeature[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((raw): FerryFeature[] => {
    if (!raw || typeof raw !== "object") return [];
    const t = raw as Record<string, unknown>;
    const lng = Number(t.Longitude);
    const lat = Number(t.Latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [];
    const status = typeof t.Status === "string" ? t.Status.trim() : "";
    const details = typeof t.Details === "string" ? plainText(t.Details) : "";
    const updated = Number(t.LastUpdated);
    return [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: {
          id: String(t.Id ?? ""),
          port: String(t.PortName ?? "").trim(),
          service: String(t.ServiceName ?? "").trim(),
          status: status || "No information available",
          level: ferryLevel(status),
          details: details && details !== "." ? details : null,
          updated_at:
            Number.isFinite(updated) && updated > 0 ? updated * 1000 : null,
          schedule_url: link(t.ScheduleUrl) ?? link(t.ServiceUrl),
        },
      },
    ];
  });
}
