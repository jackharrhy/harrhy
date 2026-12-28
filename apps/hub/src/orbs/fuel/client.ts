import {
  decodeHtmlEntities,
  fetchFeed,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";

const NL_FUEL_CREDIT =
  "Newfoundland and Labrador Board of Commissioners of Public Utilities (PUB)";

interface NlFuelProduct {
  readonly id: string;
  readonly label: string;
  readonly zone: string;
  readonly cents_per_litre: number;
  readonly excludes_taxes: boolean;
  readonly pdf_url: string | null;
}

export interface NlFuelSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly effective_date: string | null;
  readonly notice: string | null;
  readonly media_release_url: string | null;
  readonly products: NlFuelProduct[];
}

export async function fetchNlFuelPrices(
  fetchFn: FeedFetch,
): Promise<NlFuelSnapshot> {
  const res = await fetchFeed(fetchFn, "http://www.pub.nl.ca/", {
    timeoutMs: 12_000,
    label: "PUB NL",
  });
  const html = await res.text();

  const dateMatch =
    /Current Maximum Petroleum Products Pricing[^:]*:\s*([^<\r\n]+)/i.exec(
      html,
    );
  const effective_date = dateMatch
    ? decodeHtmlEntities(dateMatch[1]!).trim()
    : null;

  const noticeMatch = /<center>([^<]*adjustments[^<]*)<\/center>/i.exec(html);
  const notice = noticeMatch
    ? decodeHtmlEntities(noticeMatch[1]!).trim()
    : null;

  const mediaMatch = /href="(PP\/Orders\/press\/[^"]+\.pdf)"/i.exec(html);
  const media_release_url = mediaMatch
    ? `http://www.pub.nl.ca/${mediaMatch[1]}`
    : null;

  const products: NlFuelProduct[] = [];
  for (const hit of html.matchAll(/<td height="80">([\s\S]*?)<\/td>/gi)) {
    const cell = hit[1]!;
    const pdfMatch = /href="(PP\/Pricing\/[^"]+)"/i.exec(cell);
    const pdf_url = pdfMatch ? `http://www.pub.nl.ca/${pdfMatch[1]}` : null;
    const text = decodeHtmlEntities(
      cell
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const priceMatch = /(\d+\.\d+)\b/.exec(text);
    if (!priceMatch) continue;
    const cents = Number(priceMatch[1]);
    const zoneMatch = /(Base Zone\s*-\s*[A-Za-z0-9]+)/i.exec(text);
    const zone = zoneMatch ? zoneMatch[1]!.replace(/\s+/g, " ") : "Base Zone";
    const label = text
      .slice(0, zoneMatch ? zoneMatch.index : priceMatch.index)
      .trim();
    const id = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    products.push({
      id: id || `fuel_${products.length + 1}`,
      label,
      zone,
      cents_per_litre: cents,
      excludes_taxes: /excluding applicable taxes/i.test(text),
      pdf_url,
    });
  }

  return {
    credit: NL_FUEL_CREDIT,
    fetched_at: new Date().toISOString(),
    effective_date,
    notice,
    media_release_url,
    products,
  };
}
