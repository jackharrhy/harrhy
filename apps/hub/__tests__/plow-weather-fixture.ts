/** A fake ECCC: GeoMet capabilities and frames, MSC alerts and SWOB reports. */

/** Same instant as plow-fixture's NOW (kept separate to avoid an import cycle). */
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");
/** Newest radar scan in the fake: 6 minutes before NOW, on the 6-minute grid. */
export const LATEST_FRAME = NOW - 6 * 60_000;

export const ALERT = {
  type: "Feature",
  id: "alert-1_fea1-1",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [-52.9, 47.4],
        [-52.6, 47.4],
        [-52.6, 47.7],
        [-52.9, 47.7],
        [-52.9, 47.4],
      ],
    ],
  },
  properties: {
    alert_type: "warning",
    alert_name_en: "snowfall warning",
    feature_name_en: "St. John's and vicinity",
    alert_text_en: "Snowfall, with total amounts of 15 to 25 cm, is expected.",
    publication_datetime: iso(NOW - 60 * 60_000),
    expiration_datetime: iso(NOW + 12 * 60 * 60_000),
    status_en: "issued",
    risk_colour_en: null,
  },
};

export const SWOB = [
  {
    geometry: { type: "Point", coordinates: [-52.7833, 47.5134, 114] },
    properties: {
      "msc_id-value": "8403603",
      "stn_nam-value": "ST JOHNS WEST CLIMATE",
      "date_tm-value": iso(NOW - 10 * 60_000),
      air_temp: -0.8,
      avg_wnd_spd_10m_pst10mts: 12.4,
      avg_wnd_dir_10m_pst10mts: 333,
      max_wnd_spd_10m_pst10mts: 25.5,
      avg_snw_dpth_pst5mts: 9,
      pcpn_amt_pst1hr: 0.2,
      pcpn_amt_pst24hrs: 3.3,
    },
  },
  {
    geometry: { type: "Point", coordinates: [-52.7524, 47.6186, 140] },
    properties: {
      "msc_id-value": "8403505",
      "stn_nam-value": "St. John's International",
      "date_tm-value": iso(NOW - 5 * 60_000),
      air_temp: -1.6,
      vis: 2.41,
      avg_wnd_spd_10m_pst2mts: 14.4,
    },
  },
];

/** A 3 by 2 grid in GeoMet's multipart wrapper; the bottom-right cell has no data. */
export function gridResponse(values: number[][]): string {
  const rows = values.map((r) => r.join(" ")).join("\n");
  return `\n--wcs\nContent-Type: image/x-aaigrid\n\nncols        3\nnrows        2\nxllcorner    -53.000000000000\nyllcorner    47.000000000000\ndx           0.100000000000\ndy           0.100000000000\nNODATA_value -9999\n${rows}\n--wcs\nContent-Type: text/plain\n\nGEOGCS["WGS 84"]\n--wcs--\n`;
}

/** The forecast hour and run GeoMet reports for the wind and snow layers. */
export const FORECAST_RUN = NOW - 6 * 3_600_000;

export async function weatherUpstream(url: string): Promise<Response> {
  const u = new URL(url);
  if (u.host === "geo.weather.gc.ca") {
    if (u.searchParams.get("request") === "GetCoverage")
      return new Response(
        u.searchParams.get("coverageId")?.endsWith("_WSPD")
          ? gridResponse([
              [10, 10, 10],
              [5, 0, -9999],
            ])
          : gridResponse([
              [270, 180, 90],
              [0, 0, 0],
            ]),
      );
    const layer = u.searchParams.get("LAYER") ?? "";
    if (
      u.searchParams.get("REQUEST") === "GetCapabilities" &&
      layer.startsWith("HRDPS")
    )
      return new Response(
        `<WMS_Capabilities><Layer><Name>${layer}</Name><Dimension name="time" units="ISO8601" default="${iso(layer.includes("DIAG_SN") ? NOW + 18 * 3_600_000 : NOW)}">x</Dimension><Dimension name="reference_time" units="ISO8601" default="${iso(FORECAST_RUN)}">y</Dimension></Layer></WMS_Capabilities>`,
      );
    if (u.searchParams.get("REQUEST") === "GetCapabilities") {
      const start = iso(LATEST_FRAME - 30 * 60_000);
      return new Response(
        `<WMS_Capabilities><Layer><Dimension name="time" units="ISO8601" nearestValue="0">${start}/${iso(LATEST_FRAME)}/PT6M</Dimension></Layer></WMS_Capabilities>`,
      );
    }
    return new Response(PNG_BYTES, {
      headers: { "Content-Type": "image/png" },
    });
  }
  if (u.pathname.endsWith("/weather-alerts/items"))
    return Response.json({ type: "FeatureCollection", features: [ALERT] });
  if (u.pathname.endsWith("/swob-realtime/items"))
    return Response.json({ type: "FeatureCollection", features: SWOB });
  return new Response("?", { status: 404 });
}
