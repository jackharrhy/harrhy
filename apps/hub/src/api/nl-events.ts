import type { StJohnsCouncilSnapshot } from "../orbs/council/client.ts";
import { fetchStJohnsCouncil } from "../orbs/council/client.ts";
import type { EnrichedHarbourEvent } from "../orbs/harbour/store/types.ts";
import { geocodeNlLocation, type FeedFetch } from "../shared/feed-fetch.ts";

export interface ConsolidatedEvent {
  readonly id: string;
  readonly title: string;
  readonly start: string;
  readonly end: string | null;
  readonly location: string | null;
  readonly description: string | null;
  readonly url: string | null;
  readonly source: "siliconharbour" | "stjohns-council";
  readonly category: "tech" | "council";
  readonly lat: number | null;
  readonly lon: number | null;
}

export interface NlEventsSnapshot {
  readonly fetched_at: string;
  readonly sources: string[];
  readonly events: ConsolidatedEvent[];
}

export interface LoadNlEventsOptions {
  readonly fetchFn: FeedFetch;
  readonly loadHarbourEvents?: () => Promise<EnrichedHarbourEvent[]>;
  readonly loadCouncil?: () => Promise<StJohnsCouncilSnapshot>;
  readonly source?: string | null;
  readonly category?: string | null;
}

export async function loadConsolidatedNlEvents(
  options: LoadNlEventsOptions,
): Promise<NlEventsSnapshot> {
  const sourceFilter = options.source?.trim().toLowerCase() || null;
  const categoryFilter = options.category?.trim().toLowerCase() || null;
  const nowMs = Date.now();

  const wantHarbour =
    (!sourceFilter || sourceFilter === "siliconharbour") &&
    (!categoryFilter || categoryFilter === "tech");
  const wantCouncil =
    (!sourceFilter || sourceFilter === "stjohns-council") &&
    (!categoryFilter || categoryFilter === "council");

  const [harbourRaw, councilSnap] = await Promise.all([
    wantHarbour && options.loadHarbourEvents
      ? options.loadHarbourEvents().catch(() => [] as EnrichedHarbourEvent[])
      : Promise.resolve([] as EnrichedHarbourEvent[]),
    wantCouncil
      ? (options.loadCouncil
          ? options.loadCouncil()
          : fetchStJohnsCouncil(options.fetchFn, 90)
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const events: ConsolidatedEvent[] = [];
  const activeSources = new Set<string>();

  for (const h of harbourRaw) {
    if (h.event_status && h.event_status !== "published") continue;
    const startIso = new Date(h.starts_at).toISOString();
    const endIso = h.ends_at ? new Date(h.ends_at).toISOString() : null;
    const coords = geocodeNlLocation(h.event_location);
    events.push({
      id: `siliconharbour:${h.event_id}`,
      title: h.event_title,
      start: startIso,
      end: endIso,
      location: h.event_location ?? null,
      description: h.event_description?.slice(0, 600) ?? null,
      url: h.event_url ?? `https://siliconharbour.dev/events/${h.event_slug}`,
      source: "siliconharbour",
      category: "tech",
      lat: coords?.lat ?? 47.5615,
      lon: coords?.lon ?? -52.7126,
    });
    activeSources.add("siliconharbour");
  }

  if (councilSnap) {
    for (const m of councilSnap.meetings) {
      events.push({
        id: `stjohns-council:${m.id}`,
        title: m.title,
        start: m.start,
        end: m.end,
        location: m.location,
        description: `${m.meeting_type}${m.has_agenda ? " (agenda published)" : ""}`,
        url: m.url,
        source: "stjohns-council",
        category: "council",
        lat: m.lat,
        lon: m.lon,
      });
      activeSources.add("stjohns-council");
    }
  }

  const upcoming = events
    .filter((ev) => {
      const ms = Date.parse(ev.end ?? ev.start);
      return !Number.isFinite(ms) || ms >= nowMs - 86_400_000;
    })
    .toSorted((a, b) => a.start.localeCompare(b.start));

  return {
    fetched_at: new Date().toISOString(),
    sources: Array.from(activeSources),
    events: upcoming,
  };
}

function sanitizeIcsLineValue(raw: string): string {
  return raw.replace(/[\r\n]+/g, "");
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function toIcsUtcStamp(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function renderEventsIcs(
  events: readonly ConsolidatedEvent[],
  calendarName = "St. John's & NL Events (harrhy.xyz)",
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//harrhy.xyz//NL Civic Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    "X-WR-TIMEZONE:America/St_Johns",
  ];
  const dtstamp = toIcsUtcStamp(new Date().toISOString())!;
  for (const ev of events) {
    const dtstart = toIcsUtcStamp(ev.start);
    if (!dtstart) continue;
    const dtend = ev.end ? toIcsUtcStamp(ev.end) : null;
    lines.push("BEGIN:VEVENT");
    lines.push(
      `UID:${sanitizeIcsLineValue(escapeIcsText(ev.id))}@api.harrhy.xyz`,
    );
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART:${dtstart}`);
    if (dtend) lines.push(`DTEND:${dtend}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    if (ev.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    }
    if (ev.url) lines.push(`URL:${sanitizeIcsLineValue(ev.url)}`);
    lines.push(
      `CATEGORIES:${sanitizeIcsLineValue(ev.category.toUpperCase())},${sanitizeIcsLineValue(ev.source)}`,
    );
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
