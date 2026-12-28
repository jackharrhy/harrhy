/** 511 NL provincial ferry terminals and service statuses. */

import {
  decodeHtmlEntities,
  fetch511Json,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";
import { ferryLevel, type FerryFeature } from "../../shared/map-legends.ts";

export const FERRIES_CREDIT =
  "511 NL · Government of Newfoundland and Labrador";

const link = (v: unknown) =>
  typeof v === "string" && /^https?:\/\//.test(v) ? v : null;

function cleanText(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\r]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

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
    const details = typeof t.Details === "string" ? cleanText(t.Details) : "";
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

export async function fetch511Ferries(
  key: string,
  fetchFn: FeedFetch,
): Promise<FerryFeature[]> {
  return parseFerries(await fetch511Json("ferryterminals", key, fetchFn));
}
