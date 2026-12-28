import {
  fetchFeed,
  mapLimit,
  type FeedFetch,
} from "../../shared/feed-fetch.ts";

// ── CHS IWLS Tides (NL operating stations) ──────────────────────────────────

const NL_TIDES_CREDIT =
  "Canadian Hydrographic Service (CHS) IWLS — not for navigation";

interface NlTideExtreme {
  readonly at: string;
  readonly meters: number;
  readonly type: "high" | "low";
}

interface NlTideStation {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly latest_meters: number | null;
  readonly latest_at: string | null;
  readonly trend: "rising" | "falling" | "steady";
  readonly extremes: NlTideExtreme[];
}

export interface NlTidesSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly stations: NlTideStation[];
}

interface IwlsStationRaw {
  id: string;
  code: string;
  officialName?: string;
  alternativeName?: string;
  provinceCode?: string;
  operating?: boolean;
  latitude: number;
  longitude: number;
}

interface IwlsPointRaw {
  eventDate: string;
  value: number;
}

export async function fetchNlTides(
  fetchFn: FeedFetch,
  stationCode?: string | null,
): Promise<NlTidesSnapshot> {
  const stationsRes = await fetchFeed(
    fetchFn,
    "https://api-iwls.dfo-mpo.gc.ca/api/v1/stations?chs-region-code=ATL",
    {
      headers: { Accept: "application/json" },
      timeoutMs: 12_000,
      label: "CHS IWLS stations",
    },
  );
  const all = (await stationsRes.json()) as IwlsStationRaw[];
  let nl = all.filter((s) => s.provinceCode === "NL" && s.operating);
  if (stationCode) {
    nl = nl.filter((s) => s.code === stationCode.trim());
  }

  const now = new Date();
  const fromObs = new Date(now.getTime() - 2 * 3_600_000).toISOString();
  const toObs = now.toISOString();
  const fromHilo = now.toISOString();
  const toHilo = new Date(now.getTime() + 48 * 3_600_000).toISOString();

  const stations = await mapLimit(nl, 3, async (s): Promise<NlTideStation> => {
    const [obs, hiloRaw] = await Promise.all([
      fetchFeed(
        fetchFn,
        `https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/${s.id}/data?time-series-code=wlo&from=${encodeURIComponent(fromObs)}&to=${encodeURIComponent(toObs)}`,
        { timeoutMs: 10_000, label: `CHS IWLS wlo ${s.code}` },
      )
        .then((r) => r.json() as Promise<IwlsPointRaw[]>)
        .catch(() => [] as IwlsPointRaw[]),
      fetchFeed(
        fetchFn,
        `https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/${s.id}/data?time-series-code=wlp-hilo&from=${encodeURIComponent(fromHilo)}&to=${encodeURIComponent(toHilo)}`,
        { timeoutMs: 10_000, label: `CHS IWLS hilo ${s.code}` },
      )
        .then((r) => r.json() as Promise<IwlsPointRaw[]>)
        .catch(() => [] as IwlsPointRaw[]),
    ]);

    const latest = obs.length > 0 ? obs[obs.length - 1]! : null;
    const extremes: NlTideExtreme[] = hiloRaw.map((pt, i) => {
      const prev = i > 0 ? hiloRaw[i - 1]!.value : null;
      const next = i + 1 < hiloRaw.length ? hiloRaw[i + 1]!.value : null;
      const isHigh =
        (prev !== null && pt.value > prev) ||
        (next !== null && pt.value > next);
      return {
        at: pt.eventDate,
        meters: Number(pt.value.toFixed(3)),
        type: isHigh ? "high" : "low",
      };
    });

    const nextExtreme = extremes[0];
    const trend: "rising" | "falling" | "steady" = nextExtreme
      ? nextExtreme.type === "high"
        ? "rising"
        : "falling"
      : "steady";

    return {
      id: s.id,
      code: s.code,
      name: s.alternativeName || s.officialName || s.code,
      lat: s.latitude,
      lon: s.longitude,
      latest_meters: latest ? Number(latest.value.toFixed(3)) : null,
      latest_at: latest?.eventDate ?? null,
      trend,
      extremes: extremes.slice(0, 8),
    };
  });

  return {
    credit: NL_TIDES_CREDIT,
    fetched_at: now.toISOString(),
    stations,
  };
}

// ── SmartAtlantic / CIOOS Atlantic NL Ocean Buoys (ERDDAP) ──────────────────

const SMARTATLANTIC_BASE = "https://www.smartatlantic.ca/erddap";
const SMARTATLANTIC_CREDIT =
  "SmartAtlantic Alliance / Fisheries and Marine Institute (MUN) via ERDDAP";

interface NlOceanBuoy {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly observed_at: string;
  readonly wave_ht_sig_m: number | null;
  readonly wave_ht_max_m: number | null;
  readonly wave_dir_deg: number | null;
  readonly curr_spd_ms: number | null;
  readonly curr_dir_deg: number | null;
  readonly wind_spd_ms: number | null;
  readonly wind_dir_deg: number | null;
  readonly surface_temp_c: number | null;
  readonly air_temp_c: number | null;
  readonly url: string;
}

export interface NlOceanBuoysSnapshot {
  readonly credit: string;
  readonly fetched_at: string;
  readonly buoys: NlOceanBuoy[];
}

interface ErddapTableResponse {
  table: {
    columnNames: string[];
    columnUnits?: string[];
    rows: Array<Array<string | number | null>>;
  };
}

function readNum(
  row: Array<string | number | null>,
  cols: string[],
  candidates: readonly string[],
): number | null {
  for (const name of candidates) {
    const idx = cols.indexOf(name);
    if (idx === -1) continue;
    const raw = row[idx];
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    if (typeof raw === "string" && raw.trim() !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export async function fetchNlOceanBuoys(
  fetchFn: FeedFetch,
): Promise<NlOceanBuoysSnapshot> {
  const indexRes = await fetchFeed(
    fetchFn,
    `${SMARTATLANTIC_BASE}/tabledap/allDatasets.json?datasetID,title,minLatitude,maxLatitude,minLongitude,maxLongitude,maxTime`,
    {
      headers: { Accept: "application/json" },
      timeoutMs: 10_000,
      label: "SmartAtlantic ERDDAP",
    },
  );
  const indexJson = (await indexRes.json()) as ErddapTableResponse;
  const cutoff = Date.now() - 14 * 86_400_000;

  const activeDatasets = indexJson.table.rows
    .filter((r) => {
      const id = String(r[0] ?? "");
      const lat = typeof r[2] === "number" ? r[2] : Number.NaN;
      const lon = typeof r[4] === "number" ? r[4] : Number.NaN;
      const maxTime = typeof r[6] === "string" ? Date.parse(r[6]) : Number.NaN;
      return (
        id !== "allDatasets" &&
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        lat >= 46 &&
        lat <= 61 &&
        lon >= -67 &&
        lon <= -52 &&
        Number.isFinite(maxTime) &&
        maxTime >= cutoff
      );
    })
    .slice(0, 16);

  const settled = await mapLimit(
    activeDatasets,
    4,
    async (meta): Promise<NlOceanBuoy | null> => {
      const id = String(meta[0]);
      const title = String(meta[1] || id).replace(
        /\s*-\s*Burnin Dataset$/i,
        "",
      );
      const fallbackLat = Number(meta[2]);
      const fallbackLon = Number(meta[4]);
      const fallbackTime = String(meta[6]);
      try {
        const res = await fetchFeed(
          fetchFn,
          `${SMARTATLANTIC_BASE}/tabledap/${encodeURIComponent(id)}.json?&time>=${encodeURIComponent(fallbackTime)}`,
          {
            headers: { Accept: "application/json" },
            timeoutMs: 8_000,
            label: `SmartAtlantic ${id}`,
          },
        );
        const json = (await res.json()) as ErddapTableResponse;
        const row = json.table.rows[0];
        if (!row) return null;
        const cols = json.table.columnNames;
        const units = json.table.columnUnits ?? [];
        const timeIdx = cols.indexOf("time");
        const observedAt =
          timeIdx !== -1 && typeof row[timeIdx] === "string"
            ? row[timeIdx]
            : fallbackTime;
        const lat =
          readNum(row, cols, ["precise_lat", "latitude"]) ?? fallbackLat;
        const lon =
          readNum(row, cols, ["precise_lon", "longitude"]) ?? fallbackLon;

        const currSpdIdx = cols.indexOf("curr_spd_avg");
        const rawCurrSpd = readNum(row, cols, [
          "curr_spd_avg",
          "curr_speed_avg",
        ]);
        const currUnit = currSpdIdx !== -1 ? (units[currSpdIdx] ?? "") : "";
        const currSpdMs =
          rawCurrSpd === null
            ? null
            : currUnit.includes("mm")
              ? Number((rawCurrSpd / 1000).toFixed(3))
              : Number(rawCurrSpd.toFixed(3));

        return {
          id,
          name: title,
          lat,
          lon,
          observed_at: observedAt,
          wave_ht_sig_m: readNum(row, cols, ["wave_ht_sig"]),
          wave_ht_max_m: readNum(row, cols, ["wave_ht_max"]),
          wave_dir_deg: readNum(row, cols, ["wave_dir_avg"]),
          curr_spd_ms: currSpdMs,
          curr_dir_deg: readNum(row, cols, ["curr_dir_avg"]),
          wind_spd_ms: readNum(row, cols, ["wind_spd_avg", "wind_speed_avg"]),
          wind_dir_deg: readNum(row, cols, ["wind_dir_avg"]),
          surface_temp_c: readNum(row, cols, [
            "surface_temp_avg",
            "sea_surface_temperature",
          ]),
          air_temp_c: readNum(row, cols, ["air_temp_avg", "air_temperature"]),
          url: `${SMARTATLANTIC_BASE}/tabledap/${encodeURIComponent(id)}.html`,
        };
      } catch {
        return null;
      }
    },
  );

  return {
    credit: SMARTATLANTIC_CREDIT,
    fetched_at: new Date().toISOString(),
    buoys: settled.filter((b): b is NlOceanBuoy => b !== null),
  };
}
