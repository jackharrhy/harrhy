import { openMmdb, type Mmdb } from "./mmdb.ts";

/**
 * Visitor locations from IP addresses, with DB-IP's free "IP to City Lite"
 * database (CC BY 4.0, attribution shown under the globe). It's refreshed
 * monthly into infra's own R2 bucket and read in place, so no visitor IP
 * leaves the box.
 */

const GEO_DB_KEY = "geo/dbip-city-lite.mmdb";
export const GEO_ATTRIBUTION = {
  text: "IP Geolocation by DB-IP",
  href: "https://db-ip.com",
} as const;

export interface Place {
  country: string;
  city: string;
  lat: number;
  lng: number;
}

const PART_BYTES = 16 * 1024 * 1024;

const month = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** This month's file, falling back to last month's early in a month. */
export function candidateMonths(now: number): string[] {
  const d = new Date(now);
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
  return [month(d), month(prev)];
}

/**
 * Downloads a month's database, gunzips it, and stores it in R2 by multipart
 * upload (the unzipped size isn't known up front). Returns the month stored,
 * or null if neither month is published yet.
 */
export async function downloadGeoDb(
  bucket: R2Bucket,
  now: number,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  for (const m of candidateMonths(now)) {
    const res = await fetchFn(
      `https://download.db-ip.com/free/dbip-city-lite-${m}.mmdb.gz`,
    );
    if (res.status === 404) {
      await res.body?.cancel();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`DB-IP answered ${res.status}`);

    const upload = await bucket.createMultipartUpload(GEO_DB_KEY, {
      customMetadata: { month: m },
    });
    try {
      const parts: R2UploadedPart[] = [];
      const buffer = new Uint8Array(PART_BYTES);
      let filled = 0;
      const flush = async () => {
        parts.push(
          await upload.uploadPart(parts.length + 1, buffer.slice(0, filled)),
        );
        filled = 0;
      };
      const reader = res.body
        .pipeThrough(new DecompressionStream("gzip"))
        .getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        let offset = 0;
        while (offset < value.length) {
          const n = Math.min(PART_BYTES - filled, value.length - offset);
          buffer.set(value.subarray(offset, offset + n), filled);
          filled += n;
          offset += n;
          if (filled === PART_BYTES) await flush();
        }
      }
      if (filled > 0 || parts.length === 0) await flush();
      await upload.complete(parts);
    } catch (error) {
      await upload.abort();
      throw error;
    }
    return m;
  }
  return null;
}

/** Opens the stored database for lookups; null until one has been downloaded. */
export async function openGeoDb(bucket: R2Bucket): Promise<Mmdb | null> {
  const head = await bucket.head(GEO_DB_KEY);
  if (!head) return null;
  return openMmdb(async (offset, length) => {
    const obj = await bucket.get(GEO_DB_KEY, { range: { offset, length } });
    if (!obj) throw new Error("geo database disappeared");
    return new Uint8Array(await obj.arrayBuffer());
  }, head.size);
}

type Names = { names?: { en?: string } };

/** A DB-IP City Lite record to a Place; null for private or unknown IPs. */
export function toPlace(record: unknown): Place | null {
  const r = record as {
    city?: Names;
    country?: { iso_code?: string };
    location?: { latitude?: number; longitude?: number };
  } | null;
  const lat = r?.location?.latitude;
  const lng = r?.location?.longitude;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  return {
    country: r?.country?.iso_code ?? "",
    city: r?.city?.names?.en ?? "",
    lat,
    lng,
  };
}
