import {
  decodeHtmlEntities,
  fetchFeed,
  geocodeNlLocation,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";

const NL_FOOD_CREDIT =
  "Government of Newfoundland and Labrador — Digital Government and Service NL";

interface FoodInspectionEntry {
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly region: string;
  readonly report_url: string;
  readonly lat: number | null;
  readonly lon: number | null;
}

export interface NlFoodInspectionsSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly page: number;
  readonly total_pages: number;
  readonly items: FoodInspectionEntry[];
}

export async function fetchNlFoodInspections(
  fetchFn: FeedFetch,
  options: { page?: number; region?: string; q?: string } = {},
): Promise<NlFoodInspectionsSnapshot> {
  const page = Math.max(1, Math.min(200, Math.round(options.page ?? 1)));
  const url =
    page === 1
      ? "https://www.gov.nl.ca/gs/inspections/public-alpha/"
      : `https://www.gov.nl.ca/gs/inspections/public-alpha/page/${page}/`;

  const res = await fetchFeed(fetchFn, url, {
    timeoutMs: 12_000,
    label: "NL Food Inspections",
  });
  const html = await res.text();

  let totalPages = page;
  for (const m of html.matchAll(/class="page-numbers"[^>]*>(\d+)</g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > totalPages) totalPages = n;
  }

  const tbodyMatch = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(html);
  const body = tbodyMatch ? tbodyMatch[1]! : html;
  const items: FoodInspectionEntry[] = [];

  for (const tr of body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const rowHtml = tr[1]!;
    const linkMatch = /<a\s+href="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/i.exec(
      rowHtml,
    );
    if (!linkMatch) continue;
    const report_url = linkMatch[1]!.trim();
    const name = decodeHtmlEntities(
      linkMatch[2]!.replace(/<[^>]+>/g, "").trim(),
    );
    const tds = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)(?=<td|<\/tr|$)/gi)];
    const location = decodeHtmlEntities(
      (tds[1]?.[1] ?? "").replace(/<[^>]+>/g, "").trim(),
    );
    const region = decodeHtmlEntities(
      (tds[2]?.[1] ?? "").replace(/<[^>]+>/g, "").trim(),
    );
    const idMatch = /InspRpt-(\d+)/i.exec(report_url);
    const id = idMatch ? idMatch[1]! : `${page}-${items.length + 1}`;
    const coords = geocodeNlLocation(location);
    items.push({
      id,
      name,
      location,
      region,
      report_url,
      lat: coords?.lat ?? null,
      lon: coords?.lon ?? null,
    });
  }

  const regionFilter = options.region?.trim().toLowerCase();
  const qFilter = options.q?.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (regionFilter && item.region.toLowerCase() !== regionFilter) {
      return false;
    }
    if (
      qFilter &&
      !item.name.toLowerCase().includes(qFilter) &&
      !item.location.toLowerCase().includes(qFilter)
    ) {
      return false;
    }
    return true;
  });

  return {
    credit: NL_FOOD_CREDIT,
    fetched_at: new Date().toISOString(),
    page,
    total_pages: totalPages,
    items: filtered,
  };
}
