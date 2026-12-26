import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";

export type HarbourNavSection =
  | "home"
  | "events"
  | "directory"
  | "news"
  | "jobs"
  | "about"
  | "stay-connected"
  | "api"
  | "sitemap";

export const NAV_ITEMS: ReadonlyArray<{
  id: HarbourNavSection;
  label: string;
  href: string;
}> = [
  { id: "events", label: "Events", href: "/events" },
  { id: "directory", label: "Directory", href: "/directory" },
  { id: "news", label: "News", href: "/news" },
  { id: "jobs", label: "Jobs", href: "/jobs" },
];

export const DIRECTORY_CATEGORIES: ReadonlyArray<{
  kind: string;
  slug: string;
  label: string;
  emptyLabel: string;
}> = [
  {
    kind: "company",
    slug: "companies",
    label: "Companies",
    emptyLabel: "No companies listed yet.",
  },
  {
    kind: "group",
    slug: "groups",
    label: "Groups",
    emptyLabel: "No groups listed yet.",
  },
  {
    kind: "person",
    slug: "people",
    label: "People",
    emptyLabel: "No people listed yet.",
  },
  {
    kind: "product",
    slug: "products",
    label: "Products",
    emptyLabel: "No products listed yet.",
  },
  {
    kind: "project",
    slug: "projects",
    label: "Projects",
    emptyLabel: "No projects listed yet.",
  },
  {
    kind: "education",
    slug: "education",
    label: "Education",
    emptyLabel: "No education resources listed yet.",
  },
  {
    kind: "technology",
    slug: "technologies",
    label: "Technologies",
    emptyLabel: "No technologies listed yet.",
  },
];

export const DIRECTORY_CATEGORY_TO_KIND: Readonly<Record<string, string>> =
  Object.fromEntries(DIRECTORY_CATEGORIES.map((c) => [c.slug, c.kind]));

export const KIND_TO_DIRECTORY_CATEGORY: Readonly<Record<string, string>> =
  Object.fromEntries(DIRECTORY_CATEGORIES.map((c) => [c.kind, c.slug]));

const TECH_CATEGORY_ORDER: ReadonlyArray<{
  key: string;
  label: string;
}> = [
  { key: "language", label: "Languages" },
  { key: "frontend", label: "Frontend" },
  { key: "backend", label: "Backend" },
  { key: "cloud", label: "Cloud & DevOps" },
  { key: "database", label: "Databases" },
  { key: "games-and-graphics", label: "Games & Graphics" },
  { key: "mobile", label: "Mobile" },
  { key: "data-science", label: "Data Science" },
  { key: "llm", label: "LLMs & AI" },
  { key: "platform", label: "Platforms" },
  { key: "specialized", label: "Specialized" },
];

export const TECH_CATEGORY_META: Readonly<
  Record<string, { label: string; order: number }>
> = Object.fromEntries(
  TECH_CATEGORY_ORDER.map((c, idx) => [
    c.key,
    { label: c.label, order: idx + 1 },
  ]),
);

export function formatTechCategory(cat: string): string {
  return (
    TECH_CATEGORY_META[cat]?.label ??
    cat.charAt(0).toUpperCase() + cat.slice(1).replace(/[-_]+/g, " ")
  );
}

export function entityDetailHref(entity: {
  entity_kind: string;
  entity_slug: string;
}): string {
  const category = KIND_TO_DIRECTORY_CATEGORY[entity.entity_kind];
  return category
    ? `/directory/${category}/${entity.entity_slug}`
    : `/directory/${entity.entity_slug}`;
}

// =============================================================================
// Timezone, Recurrence & Formatting Helpers (America/St_Johns)
// =============================================================================

const ST_JOHNS_TZ = "America/St_Johns";

const DOW_INDEX: Readonly<Record<string, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const DOW_SHORT_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DOW_FULL_NAMES: Readonly<Record<string, string>> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatYmd(year: number, month0: number, day: number): string {
  return `${year}-${pad2(month0 + 1)}-${pad2(day)}`;
}

export function parseDateKey(
  raw: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function daysInUtcMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

export function getStJohnsDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  dow: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ST_JOHNS_TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(date);
  const year = Number(
    parts.find((p) => p.type === "year")?.value ?? date.getUTCFullYear(),
  );
  const month =
    Number(
      parts.find((p) => p.type === "month")?.value ?? date.getUTCMonth() + 1,
    ) - 1;
  const day = Number(
    parts.find((p) => p.type === "day")?.value ?? date.getUTCDate(),
  );
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  return { year, month, day, dow: DOW_SHORT_INDEX[weekday] ?? 0 };
}

export function toStJohnsDateKey(ms: number): string {
  const p = getStJohnsDateParts(new Date(ms));
  return formatYmd(p.year, p.month, p.day);
}

function daysBetweenYmd(
  a: { year: number; month: number; day: number },
  b: { year: number; month: number; day: number },
): number {
  return Math.round(
    (Date.UTC(b.year, b.month, b.day) - Date.UTC(a.year, a.month, a.day)) /
      86_400_000,
  );
}

interface ParsedRRule {
  freq: string;
  interval: number;
  byDays: Array<{ pos: number; dow: number; code: string }>;
  byMonthDay: number | null;
}

function parseRecurrenceRule(
  rule: string | null | undefined,
): ParsedRRule | null {
  if (!rule) return null;
  let freq = "";
  let interval = 1;
  const byDays: Array<{ pos: number; dow: number; code: string }> = [];
  let byMonthDay: number | null = null;

  for (const part of rule.split(";")) {
    const [rawK, rawV] = part.split("=");
    const k = rawK?.trim().toUpperCase();
    const v = rawV?.trim().toUpperCase();
    if (!k || !v) continue;
    if (k === "FREQ") freq = v;
    else if (k === "INTERVAL")
      interval = Math.max(1, Number.parseInt(v, 10) || 1);
    else if (k === "BYMONTHDAY") {
      const md = Number.parseInt(v, 10);
      if (Number.isFinite(md)) byMonthDay = md;
    } else if (k === "BYDAY") {
      for (const token of v.split(",")) {
        const m = /^(-?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim());
        if (m) {
          const pos = m[1] ? Number.parseInt(m[1], 10) : 0;
          const code = m[2]!;
          byDays.push({ pos, dow: DOW_INDEX[code] ?? 0, code });
        }
      }
    }
  }
  if (!freq) return null;
  return { freq, interval, byDays, byMonthDay };
}

export function recurringEventMatchesYmd(
  ev: EnrichedHarbourEvent,
  year: number,
  month0: number,
  day: number,
): boolean {
  const parsed = parseRecurrenceRule(ev.recurrence_rule);
  if (!parsed) return false;
  const dow = new Date(Date.UTC(year, month0, day)).getUTCDay();

  if (parsed.freq === "WEEKLY") {
    const matching = parsed.byDays.find((d) => d.dow === dow);
    if (!matching && parsed.byDays.length > 0) return false;
    if (parsed.interval <= 1) return true;
    const anchor = getStJohnsDateParts(new Date(ev.starts_at));
    const targetDow = matching ? matching.dow : anchor.dow;
    const firstOffset = (targetDow - anchor.dow + 7) % 7;
    const firstAnchorDate = new Date(
      Date.UTC(anchor.year, anchor.month, anchor.day + firstOffset),
    );
    const firstAnchor = {
      year: firstAnchorDate.getUTCFullYear(),
      month: firstAnchorDate.getUTCMonth(),
      day: firstAnchorDate.getUTCDate(),
    };
    const diffDays = daysBetweenYmd(firstAnchor, { year, month: month0, day });
    const weeks = Math.floor(diffDays / 7);
    return (
      ((weeks % parsed.interval) + parsed.interval) % parsed.interval === 0
    );
  }

  if (parsed.freq === "MONTHLY") {
    if (parsed.byMonthDay !== null) {
      return day === parsed.byMonthDay;
    }
    if (parsed.byDays.length === 0) return false;
    const totalDays = daysInUtcMonth(year, month0);
    return parsed.byDays.some((bd) => {
      if (bd.dow !== dow) return false;
      if (bd.pos > 0) return Math.floor((day - 1) / 7) + 1 === bd.pos;
      if (bd.pos === -1) return day + 7 > totalDays;
      return true;
    });
  }

  return false;
}

export function eventOccursOnDateKey(
  ev: EnrichedHarbourEvent,
  dateKey: string,
): boolean {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return false;
  if (ev.recurrence_rule) {
    return recurringEventMatchesYmd(ev, parsed.year, parsed.month, parsed.day);
  }
  const startKey = toStJohnsDateKey(ev.starts_at);
  const endKey =
    ev.ends_at && ev.ends_at > ev.starts_at
      ? toStJohnsDateKey(ev.ends_at)
      : startKey;
  return startKey <= dateKey && dateKey <= endKey;
}

export function isEventUpcoming(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): boolean {
  if (ev.recurrence_rule) return true;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  const todayKey = toStJohnsDateKey(nowMs);
  const endKey = toStJohnsDateKey(endMs);
  return endKey >= todayKey || endMs >= nowMs;
}

export function isEventPast(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): boolean {
  if (ev.recurrence_rule) return false;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  return endMs < nowMs && toStJohnsDateKey(endMs) < toStJohnsDateKey(nowMs);
}

export function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
}

export function formatLongDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
}

export function formatDateKeyLong(dateKey: string): string {
  const p = parseDateKey(dateKey);
  if (!p) return dateKey;
  return new Date(
    Date.UTC(p.year, p.month, p.day, 12, 0, 0),
  ).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatTimeOnly(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: ST_JOHNS_TZ,
  });
}

export function formatEventCardSchedule(ev: EnrichedHarbourEvent): string {
  const start = new Date(ev.starts_at);
  const datePart = start.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
  const startTime = formatTimeOnly(ev.starts_at);
  if (ev.ends_at && ev.ends_at > ev.starts_at) {
    const startKey = toStJohnsDateKey(ev.starts_at);
    const endKey = toStJohnsDateKey(ev.ends_at);
    if (startKey === endKey) {
      return `${datePart} at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    const startMonthDay = start.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    const endMonthDayYear = new Date(ev.ends_at).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    return `${startMonthDay} - ${endMonthDayYear}`;
  }
  return `${datePart} at ${startTime}`;
}

export function formatOneOffDetailWhen(ev: EnrichedHarbourEvent): string {
  const start = new Date(ev.starts_at);
  const startFullDate = start.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: ST_JOHNS_TZ,
  });
  const startTime = formatTimeOnly(ev.starts_at);
  if (ev.ends_at && ev.ends_at > ev.starts_at) {
    const startKey = toStJohnsDateKey(ev.starts_at);
    const endKey = toStJohnsDateKey(ev.ends_at);
    if (startKey === endKey) {
      return `${startFullDate} at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    const endFull = new Date(ev.ends_at).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: ST_JOHNS_TZ,
    });
    return `${startFullDate} at ${startTime} - ${endFull} at ${formatTimeOnly(ev.ends_at)}`;
  }
  return `${startFullDate} at ${startTime}`;
}

export function describeRecurrence(
  rule: string | null | undefined,
): string | null {
  const parsed = parseRecurrenceRule(rule);
  if (!parsed) return null;
  const firstDay = parsed.byDays[0];
  const day = firstDay ? (DOW_FULL_NAMES[firstDay.code] ?? firstDay.code) : "";
  if (parsed.freq === "WEEKLY") {
    return parsed.interval === 2 ? `Every other ${day}` : `Every ${day}`;
  }
  if (parsed.freq === "MONTHLY" && firstDay) {
    const ordinals: Record<number, string> = {
      1: "First",
      2: "Second",
      3: "Third",
      4: "Fourth",
      [-1]: "Last",
    };
    return `${ordinals[firstDay.pos] ?? ""} ${day} of every month`.trim();
  }
  return "Recurring";
}

function extractDescriptionTimeSuffix(
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  const rangeMatch =
    /\bfrom\s+(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:to|-)\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i.exec(
      description,
    );
  if (rangeMatch) {
    let startStr = rangeMatch[1]!.trim().toUpperCase();
    const endStr = rangeMatch[2]!.trim().toUpperCase();
    const endMeridiem = /(AM|PM)$/.exec(endStr)?.[1] ?? "PM";
    if (!/(AM|PM)$/.test(startStr)) {
      if (!startStr.includes(":")) startStr = `${startStr}:00`;
      startStr = `${startStr} ${endMeridiem}`;
    }
    return `at ${startStr} - ${endStr}`;
  }
  return null;
}

function recurringTimeSuffix(ev: EnrichedHarbourEvent): string | null {
  // Exact-minute timestamps come from explicit schedule times; non-zero seconds indicate a legacy createdAt fallback.
  if (ev.starts_at % 60_000 === 0) {
    const startTime = formatTimeOnly(ev.starts_at);
    if (ev.ends_at && ev.ends_at > ev.starts_at) {
      return `at ${startTime} - ${formatTimeOnly(ev.ends_at)}`;
    }
    return `at ${startTime}`;
  }
  return extractDescriptionTimeSuffix(ev.event_description);
}

export function upcomingRecurringOccurrences(
  ev: EnrichedHarbourEvent,
  maxCount = 4,
): Array<{ dateKey: string; shortLabel: string; fullLabel: string }> {
  if (!ev.recurrence_rule) return [];
  const today = getStJohnsDateParts(new Date());
  const timeSuffix = recurringTimeSuffix(ev);
  const results: Array<{
    dateKey: string;
    shortLabel: string;
    fullLabel: string;
  }> = [];

  for (let offset = 0; offset < 120 && results.length < maxCount; offset += 1) {
    const probe = new Date(
      Date.UTC(today.year, today.month, today.day + offset, 12, 0, 0),
    );
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth();
    const d = probe.getUTCDate();
    if (recurringEventMatchesYmd(ev, y, m, d)) {
      const dateKey = formatYmd(y, m, d);
      const shortLabel = probe.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
      const fullDate = probe.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
      results.push({
        dateKey,
        shortLabel,
        fullLabel: timeSuffix ? `${fullDate} ${timeSuffix}` : fullDate,
      });
    }
  }
  return results;
}

export function eventStatusBadge(
  ev: EnrichedHarbourEvent,
  nowMs = Date.now(),
): { label: string; active: boolean } | null {
  if (ev.recurrence_rule) return null;
  const endMs =
    ev.ends_at && ev.ends_at > ev.starts_at ? ev.ends_at : ev.starts_at;
  if (ev.starts_at <= nowMs && endMs >= nowMs) {
    return { label: "Happening now", active: true };
  }
  const todayKey = toStJohnsDateKey(nowMs);
  const startKey = toStJohnsDateKey(ev.starts_at);
  const endKey = toStJohnsDateKey(endMs);
  if (startKey === todayKey && ev.starts_at > nowMs) {
    return { label: "Today", active: false };
  }
  if (endKey === todayKey && endMs < nowMs) {
    return { label: "Earlier today", active: false };
  }
  return null;
}

export function formatMonthParam(year: number, monthIndex: number): string {
  return `${year}-${pad2(monthIndex + 1)}`;
}

export function parseMonthParam(raw: string | undefined): {
  year: number;
  month: number;
} {
  if (raw && /^\d{4}-\d{2}$/.test(raw)) {
    const [y, m] = raw.split("-").map(Number);
    if (y && m && m >= 1 && m <= 12) {
      return { year: y, month: m - 1 };
    }
  }
  const today = getStJohnsDateParts(new Date());
  return { year: today.year, month: today.month };
}

export interface CalendarSpanItem {
  start: string;
  end: string;
  event: EnrichedHarbourEvent;
  lane: number;
}

export function packCalendarSpans(
  rawSpans: ReadonlyArray<{
    start: string;
    end: string;
    event: EnrichedHarbourEvent;
  }>,
): { spans: CalendarSpanItem[]; totalLanes: number } {
  const sorted = [...rawSpans].toSorted(
    (a, b) =>
      a.start.localeCompare(b.start) ||
      a.end.localeCompare(b.end) ||
      a.event.event_id.localeCompare(b.event.event_id),
  );
  const laneEnds: string[] = [];
  const spans: CalendarSpanItem[] = [];
  for (const item of sorted) {
    let lane = laneEnds.findIndex((endKey) => endKey < item.start);
    if (lane < 0) {
      lane = laneEnds.length;
    }
    laneEnds[lane] = item.end;
    spans.push({ ...item, lane });
  }
  return { spans, totalLanes: laneEnds.length };
}

// =============================================================================
// URL, Image, News Source & Entity Logo Helpers
// =============================================================================

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function resolveImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) return null;
  if (trimmed.startsWith("//")) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return null;
}

export function cleanWikiText(raw: string): string {
  return raw
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\{([^}]+)\}/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeExternalHref(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) return null;
  let candidate: string;
  if (/^https?:\/\//i.test(trimmed)) {
    candidate = trimmed;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    // Reject non-HTTP(S) schemes (javascript:, data:, vbscript:) and protocol-relative //
    return null;
  } else {
    candidate = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

export function externalHostname(raw: string | null | undefined): string {
  const href = normalizeExternalHref(raw);
  if (!href) return "external site";
  try {
    return new URL(href).hostname.replace(/^www\./i, "");
  } catch {
    return "external site";
  }
}

export function buildQueryUrl(
  basePath: string,
  params: Record<string, string | boolean | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "" || v === false) continue;
    sp.set(k, v === true ? "true" : v);
  }
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

const KNOWN_NEWS_DOMAINS: Readonly<Record<string, string>> = {
  "betakit.com": "BetaKit",
  "entrevestor.com": "Entrevestor",
  "bounceinnovation.ca": "Bounce",
  "technl.ca": "techNL",
  "genesiscentre.ca": "Genesis",
  "cbc.ca": "CBC",
  "vocm.com": "VOCM",
  "ntv.ca": "NTV",
  "theindependent.ca": "The Independent",
  "gazette.mun.ca": "MUN Gazette",
  "mun.ca": "Memorial University",
  "allnewfoundlandlabrador.com": "allNewfoundlandLabrador",
  "atlanticbusinessmagazine.ca": "Atlantic Business Magazine",
  "techcrunch.com": "TechCrunch",
  "saltwire.com": "SaltWire",
};

const NEWS_SOURCE_ICONS: Readonly<Record<string, string>> = {
  "betakit.com": "/news-icons/betakit.png",
  "entrevestor.com": "/news-icons/entrevestor.png",
  "bounceinnovation.ca": "/news-icons/bounce.png",
  "technl.ca": "/news-icons/technl.png",
  "genesiscentre.ca": "/news-icons/genesis.png",
  "cbc.ca": "/news-icons/cbc.png",
  "vocm.com": "/news-icons/vocm.png",
  "ntv.ca": "/news-icons/ntv.png",
  "gazette.mun.ca": "/news-icons/mun-gazette.png",
};

export function resolveNewsSourceIcon(
  item: EnrichedHarbourNews,
): string | null {
  if (!item.news_url) return "/siliconharbour.svg";
  const host = externalHostname(item.news_url).toLowerCase();
  if (NEWS_SOURCE_ICONS[host]) return NEWS_SOURCE_ICONS[host]!;
  for (const [domain, icon] of Object.entries(NEWS_SOURCE_ICONS)) {
    if (host.endsWith(`.${domain}`)) return icon;
  }
  return null;
}

export function resolveNewsSourceLabel(
  item: EnrichedHarbourNews,
): string | null {
  if (item.entity_name) return item.entity_name;
  if (!item.news_url) return null;
  const host = externalHostname(item.news_url).toLowerCase();
  if (KNOWN_NEWS_DOMAINS[host]) return KNOWN_NEWS_DOMAINS[host]!;
  for (const [domain, label] of Object.entries(KNOWN_NEWS_DOMAINS)) {
    if (host.endsWith(`.${domain}`)) return label;
  }
  return host !== "external site" ? host : null;
}

const GENERIC_NEWS_MATCH_WORDS = new Set([
  "data",
  "code",
  "open",
  "blue",
  "north",
  "ocean",
  "focus",
  "clear",
  "smart",
  "digital",
  "local",
  "modern",
  "global",
  "vision",
  "energy",
  "marine",
  "mobile",
  "health",
  "clinic",
  "bridge",
  "bridges",
  "harbour",
  "canada",
  "atlantic",
  "memorial",
  "tech",
  "group",
  "labs",
]);

export function buildNewsEntityLogoMatcher(
  allEntities?: readonly EnrichedHarbourEntity[],
): (item: EnrichedHarbourNews) => { name: string; logo: string } | null {
  if (!allEntities || allEntities.length === 0) return () => null;
  const byId = new Map<string, { name: string; logo: string }>();
  const matchers: Array<{
    regex: RegExp;
    name: string;
    logo: string;
    len: number;
  }> = [];

  for (const entity of allEntities) {
    if (entity.entity_kind === "technology") continue;
    const logo = resolveImageSrc(entity.entity_logo_r2_key);
    if (!logo) continue;
    byId.set(entity.entity_id, { name: entity.entity_name, logo });

    const candidates = new Set<string>();
    const rawName = entity.entity_name.trim();
    if (rawName.length >= 3) candidates.add(rawName);
    const stripped = rawName
      .replace(
        /\s+(?:Inc\.?|Ltd\.?|Corp\.?|Corporation|Research|Software|Technologies|Technology|Systems|Solutions|Canada|Health|Labs|Group|Smart Thermostats|Innovation)$/i,
        "",
      )
      .trim();
    if (
      stripped.length >= 4 &&
      stripped !== rawName &&
      !GENERIC_NEWS_MATCH_WORDS.has(stripped.toLowerCase())
    ) {
      candidates.add(stripped);
    }

    for (const term of candidates) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matchers.push({
        regex: new RegExp(`\\b${escaped}\\b`, "i"),
        name: entity.entity_name,
        logo,
        len: term.length,
      });
    }
  }
  matchers.sort((a, b) => b.len - a.len);

  return (item: EnrichedHarbourNews) => {
    if (item.entity_id && byId.has(item.entity_id)) {
      return byId.get(item.entity_id)!;
    }
    for (const m of matchers) {
      if (m.regex.test(item.news_title)) {
        return { name: m.name, logo: m.logo };
      }
    }
    const excerpt = item.news_excerpt ?? "";
    if (excerpt) {
      for (const m of matchers) {
        if (m.regex.test(excerpt)) {
          return { name: m.name, logo: m.logo };
        }
      }
    }
    return null;
  };
}

// =============================================================================
// Wiki-Link Lookup & Person Role Extraction (`[[{Role} at {Company}]]`)
// =============================================================================

export type EntityLookupMap = Map<string, EnrichedHarbourEntity>;

function normLookupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ");
}

export function buildEntityLookup(
  entities: readonly EnrichedHarbourEntity[] | undefined,
): EntityLookupMap {
  const map: EntityLookupMap = new Map();
  if (!entities || entities.length === 0) return map;

  const registerAlias = (alias: string, entity: EnrichedHarbourEntity) => {
    const key = normLookupKey(alias);
    if (key && !map.has(key)) map.set(key, entity);
  };

  // First pass: exact names & exact slugs (prioritizing companies/groups/education/people over technologies)
  const prioritized = [...entities].toSorted((a, b) => {
    const pa = a.entity_kind === "technology" ? 1 : 0;
    const pb = b.entity_kind === "technology" ? 1 : 0;
    return pa - pb;
  });

  for (const entity of prioritized) {
    map.set(normLookupKey(entity.entity_name), entity);
    registerAlias(entity.entity_slug, entity);
  }

  // Second pass: stripped corporate suffixes, "(formerly ...)" names, and common local shorthand
  for (const entity of prioritized) {
    const name = entity.entity_name;
    const withoutFormerly = name.replace(/\s*\(formerly\s+([^)]+)\)/i, "");
    if (withoutFormerly !== name) {
      registerAlias(withoutFormerly, entity);
      const formerMatch = /\(formerly\s+([^)]+)\)/i.exec(name);
      if (formerMatch?.[1]) registerAlias(formerMatch[1], entity);
    }
    const withoutSuffix = withoutFormerly.replace(
      /,?\s+\b(?:inc|ltd|corp|corporation|llc|limited)\.?$/i,
      "",
    );
    if (withoutSuffix !== withoutFormerly) {
      registerAlias(withoutSuffix, entity);
    }
    if (normLookupKey(name) === "memorial university of newfoundland") {
      registerAlias("Memorial University", entity);
      registerAlias("MUN", entity);
    }
    if (normLookupKey(name) === "nasdaq verafin") {
      registerAlias("Verafin", entity);
    } else if (normLookupKey(name) === "verafin") {
      registerAlias("Nasdaq Verafin", entity);
    }
    if (normLookupKey(name) === "enaimco") {
      registerAlias("Enamico", entity);
    }
  }

  return map;
}

export function lookupEntityRef(
  rawName: string,
  lookup: EntityLookupMap,
): EnrichedHarbourEntity | undefined {
  const key = normLookupKey(rawName);
  if (!key) return undefined;
  const direct = lookup.get(key);
  if (direct) return direct;
  const stripped = key.replace(
    /,?\s+\b(?:inc|ltd|corp|corporation|llc|limited)\.?$/i,
    "",
  );
  return lookup.get(stripped);
}

export interface ParsedWikiToken {
  role: string | null;
  prep: string | null;
  targetText: string;
  targetEntity?: EnrichedHarbourEntity;
}

export function parseWikiBracketContent(
  inner: string,
  lookup: EntityLookupMap,
): ParsedWikiToken {
  const trimmed = inner.trim();

  // Form 1: `{Role} at/of/with/for {Org}`
  const bracedBoth = /^\{([^}]+)\}\s+(at|of|with|for)\s+\{([^}]+)\}$/i.exec(
    trimmed,
  );
  if (bracedBoth) {
    const role = bracedBoth[1]!.trim();
    const prep = bracedBoth[2]!.trim().toLowerCase();
    const org = bracedBoth[3]!.trim();
    return {
      role,
      prep,
      targetText: org,
      targetEntity: lookupEntityRef(org, lookup),
    };
  }

  // Form 2: `Role at/of/with/for {Org}`
  const bracedOrg = /^([^{}]+?)\s+(at|of|with|for)\s+\{([^}]+)\}$/i.exec(
    trimmed,
  );
  if (bracedOrg) {
    const role = bracedOrg[1]!.trim();
    const prep = bracedOrg[2]!.trim().toLowerCase();
    const org = bracedOrg[3]!.trim();
    return {
      role,
      prep,
      targetText: org,
      targetEntity: lookupEntityRef(org, lookup),
    };
  }

  // Form 3: Whole string matches an entity directly
  const cleanWhole = trimmed.replace(/^\{|\}$/g, "").trim();
  const wholeMatch = lookupEntityRef(cleanWhole, lookup);
  if (wholeMatch) {
    return {
      role: null,
      prep: null,
      targetText: cleanWhole,
      targetEntity: wholeMatch,
    };
  }

  // Form 4: Unbraced `Role at/of Org` where `Org` matches a known entity
  const unbracedSplit = /^(.+?)\s+(at|of|with|for)\s+(.+)$/i.exec(cleanWhole);
  if (unbracedSplit) {
    const candidateOrg = unbracedSplit[3]!.trim();
    const matchedOrg = lookupEntityRef(candidateOrg, lookup);
    if (matchedOrg) {
      return {
        role: unbracedSplit[1]!.trim(),
        prep: unbracedSplit[2]!.trim().toLowerCase(),
        targetText: candidateOrg,
        targetEntity: matchedOrg,
      };
    }
  }

  return {
    role: null,
    prep: null,
    targetText: cleanWhole,
    targetEntity: undefined,
  };
}

function extractPersonRoleAtEntity(
  bio: string | null | undefined,
  targetEntityId: string,
  lookup: EntityLookupMap,
): { matched: boolean; role: string | null } {
  if (!bio) return { matched: false, role: null };
  const wikiRe = /\[\[([^\]]+)\]\]/g;
  let matched = false;
  let match: RegExpExecArray | null;
  while ((match = wikiRe.exec(bio)) !== null) {
    const token = parseWikiBracketContent(match[1]!, lookup);
    if (token.targetEntity?.entity_id === targetEntityId) {
      if (token.role) return { matched: true, role: token.role };
      matched = true;
    }
  }
  return { matched, role: null };
}

export function findPeopleReferencingEntity(
  allEntities: readonly EnrichedHarbourEntity[],
  targetEntityId: string,
): Array<{ person: EnrichedHarbourEntity; role: string | null }> {
  const lookup = buildEntityLookup(allEntities);
  const results: Array<{ person: EnrichedHarbourEntity; role: string | null }> =
    [];
  for (const candidate of allEntities) {
    if (candidate.entity_kind !== "person") continue;
    const { matched, role } = extractPersonRoleAtEntity(
      candidate.entity_description,
      targetEntityId,
      lookup,
    );
    if (matched) {
      results.push({ person: candidate, role });
    }
  }
  return results.toSorted((a, b) =>
    a.person.entity_name.localeCompare(b.person.entity_name),
  );
}
