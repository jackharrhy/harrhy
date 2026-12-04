import { RateLimitedError, type LumaGet } from "./luma-http.ts";
import type { FetchedEvent, ImportSourceConfig } from "./types.ts";

interface LumaGeoAddress {
  full_address?: string | null;
  city_state?: string | null;
  city?: string | null;
}

interface LumaEventPayload {
  api_id?: string;
  name?: string;
  start_at?: string;
  end_at?: string;
  cover_url?: string | null;
  location_type?: string | null;
  url?: string;
  timezone?: string | null;
  geo_address_info?: LumaGeoAddress | null;
}

export interface LumaEntry {
  api_id?: string;
  event?: LumaEventPayload;
  calendar?: { name?: string } | null;
  hosts?: Array<{ name?: string }>;
}

export interface LumaPage {
  entries: LumaEntry[];
  has_more: boolean;
  next_cursor?: string | null;
}

interface LumaInitialData {
  kind?: string;
  data?: {
    calendar?: { api_id?: string };
    upcoming?: LumaPage;
  };
  user?: { api_id?: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function parseLumaPageObject(raw: unknown): LumaPage {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.entries) ||
    typeof raw.has_more !== "boolean"
  ) {
    throw new Error("Invalid Luma page payload");
  }
  return {
    entries: raw.entries as LumaEntry[],
    has_more: raw.has_more,
    next_cursor:
      typeof raw.next_cursor === "string" || raw.next_cursor === null
        ? raw.next_cursor
        : undefined,
  };
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function formatTimeInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const rawHour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

export function parseLumaPage(html: string): LumaInitialData | undefined {
  const match = html.match(
    /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/,
  );
  if (!match) return undefined;
  const parsed: unknown = JSON.parse(match[1]);
  if (!isRecord(parsed) || !isRecord(parsed.props)) return undefined;
  const pageProps = parsed.props.pageProps;
  if (!isRecord(pageProps)) return undefined;
  const initialData = pageProps.initialData;
  if (!isRecord(initialData)) return undefined;
  return initialData as LumaInitialData;
}

export async function fetchLumaPages(
  get: LumaGet,
  path: string,
  idKey: string,
  id: string,
): Promise<LumaEntry[]> {
  const entries: LumaEntry[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({
      pagination_limit: "50",
      period: "future",
      [idKey]: id,
    });
    if (cursor) params.set("pagination_cursor", cursor);
    const page = parseLumaPageObject(
      JSON.parse(await get(`https://api2.luma.com${path}?${params}`)),
    );
    entries.push(...page.entries);
    if (!page.has_more) break;
    if (!page.next_cursor || cursors.has(page.next_cursor)) {
      throw new Error("Luma returned incomplete pagination");
    }
    cursor = page.next_cursor;
    cursors.add(cursor);
  } while (cursor);
  return entries;
}

export async function mapLumaEvents(
  entries: LumaEntry[],
  config: Omit<ImportSourceConfig, "id">,
  get: LumaGet,
  fetchDescriptions = true,
): Promise<FetchedEvent[]> {
  const results: FetchedEvent[] = [];
  const seen = new Set<string>();
  for (const { event: ev, calendar, hosts } of entries) {
    if (!ev?.api_id || !ev.name?.trim() || !ev.start_at || seen.has(ev.api_id))
      continue;
    seen.add(ev.api_id);
    const timezone = ev.timezone ?? "America/St_Johns";
    const start = new Date(ev.start_at);
    const end = ev.end_at ? new Date(ev.end_at) : start;
    const link = new URL(ev.url ?? ev.api_id, "https://luma.com/");
    if (link.origin !== "https://luma.com") {
      throw new Error("Unexpected Luma event URL");
    }
    let description = "";
    if (
      fetchDescriptions &&
      !config.knownExternalIds?.has(ev.api_id) &&
      start.getTime() >= Date.now()
    ) {
      try {
        const html = await get(link.href, "text/html");
        const match =
          html.match(
            /<meta[^>]+name="description"[^>]+content="([^"]{0,2000})"/i,
          ) ??
          html.match(
            /<meta[^>]+property="og:description"[^>]+content="([^"]{0,2000})"/i,
          );
        description = match?.[1].trim() ?? "";
      } catch (error) {
        if (error instanceof RateLimitedError) throw error;
      }
    }
    const geo = ev.geo_address_info;
    results.push({
      externalId: ev.api_id,
      title: ev.name.trim(),
      description,
      location:
        geo?.full_address ??
        geo?.city_state ??
        geo?.city ??
        (ev.location_type === "online" ? "Online" : ""),
      link: link.href,
      organizer:
        (config.sourceType === "luma-calendar"
          ? (calendar?.name ?? hosts?.[0]?.name)
          : (hosts?.[0]?.name ?? calendar?.name)) ?? "Unknown",
      startDate: formatDateInTimeZone(start, timezone),
      endDate: formatDateInTimeZone(end, timezone),
      startTime: formatTimeInTimeZone(start, timezone),
      endTime: ev.end_at ? formatTimeInTimeZone(end, timezone) : null,
      coverImageUrl: ev.cover_url ?? null,
      timezone,
    });
  }
  return results;
}
