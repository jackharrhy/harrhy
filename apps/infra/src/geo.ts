import type { BucketLike } from "@harrhy/orbit/buckets";
import { openMmdb, type Mmdb } from "./mmdb.ts";
import { openInfraTelemetryGeoScope } from "./storage/contract.ts";

/**
 * Visitor locations from IP addresses, with DB-IP's free "IP to City Lite"
 * database (CC BY 4.0, attribution shown under the globe). It's refreshed
 * monthly into infra's own R2 bucket and read in place, so no visitor IP
 * leaves the box.
 */

const GEO_DB_KEY = "geo/dbip-city-lite.mmdb";
const ASN_DB_KEY = "geo/dbip-asn-lite.mmdb";
export const GEO_ATTRIBUTION = {
  text: "IP Geolocation & ASN by DB-IP",
  href: "https://db-ip.com",
} as const;

export interface Place {
  country: string;
  city: string;
  lat: number;
  lng: number;
}

export interface AsnInfo {
  asn: number;
  org: string;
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

async function downloadDbipMmdb(
  bucket: R2Bucket,
  key: string,
  filePrefix: string,
  now: number,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  for (const m of candidateMonths(now)) {
    const res = await fetchFn(
      `https://download.db-ip.com/free/${filePrefix}-${m}.mmdb.gz`,
      { signal: AbortSignal.timeout(25_000) },
    );
    if (res.status === 404) {
      await res.body?.cancel();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`DB-IP answered ${res.status}`);

    const geoScope = openInfraTelemetryGeoScope(bucket as unknown as BucketLike);
    const validated = await geoScope.resolveKey(key);
    const upload = await bucket.createMultipartUpload(validated.r2Key, {
      httpMetadata: { contentType: "application/octet-stream" },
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

/**
 * Downloads a month's City Lite database, gunzips it, and stores it in R2.
 */
export async function downloadGeoDb(
  bucket: R2Bucket,
  now: number,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  return downloadDbipMmdb(bucket, GEO_DB_KEY, "dbip-city-lite", now, fetchFn);
}

/**
 * Downloads a month's ASN Lite database, gunzips it, and stores it in R2.
 */
export async function downloadAsnDb(
  bucket: R2Bucket,
  now: number,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  return downloadDbipMmdb(bucket, ASN_DB_KEY, "dbip-asn-lite", now, fetchFn);
}

async function openStoredMmdb(
  bucket: R2Bucket,
  key: string,
): Promise<Mmdb | null> {
  const head = await bucket.head(key);
  if (!head) return null;
  return openMmdb(async (offset, length) => {
    const obj = await bucket.get(key, { range: { offset, length } });
    if (!obj) throw new Error(`mmdb ${key} disappeared`);
    return new Uint8Array(await obj.arrayBuffer());
  }, head.size);
}

/** Opens the stored City Lite database for lookups; null until downloaded. */
export async function openGeoDb(bucket: R2Bucket): Promise<Mmdb | null> {
  return openStoredMmdb(bucket, GEO_DB_KEY);
}

/** Opens the stored ASN Lite database for lookups; null until downloaded. */
export async function openAsnDb(bucket: R2Bucket): Promise<Mmdb | null> {
  return openStoredMmdb(bucket, ASN_DB_KEY);
}

/** A DB-IP ASN Lite record to an AsnInfo; null for private or unknown IPs. */
export function toAsn(record: unknown): AsnInfo | null {
  const r = record as {
    autonomous_system_number?: number;
    autonomous_system_organization?: string;
  } | null;
  const asn = r?.autonomous_system_number;
  const org = r?.autonomous_system_organization?.trim() ?? "";
  if (typeof asn !== "number" || !org) return null;
  return { asn, org };
}

type Names = { names?: { en?: string } };

/** Country + optional city from a DB-IP City Lite record (even when lat/lng are absent). */
export function toCountryCity(
  record: unknown,
): { country: string; city: string } | null {
  const r = record as {
    city?: Names;
    country?: { iso_code?: string };
    registered_country?: { iso_code?: string };
  } | null;
  const country = (
    r?.country?.iso_code ??
    r?.registered_country?.iso_code ??
    ""
  ).trim();
  const city = (r?.city?.names?.en ?? "").trim();
  if (!country && !city) return null;
  return { country, city };
}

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
