/** A tiny St. John's: three real-looking streets, filler, and the city's GIS endpoints faked. */

/** Same instant as plow-fixture's NOW; duplicated to avoid an import cycle. */
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const line = (coordinates: number[][]) => ({
  type: "LineString",
  coordinates,
});

/** Water St runs east-west; Prescott St crosses it; Duckworth St runs alongside, ~60 m north. */
export const WATER = 1;
export const PRESCOTT = 2;
export const DUCKWORTH = 3;

export const STREET_FEATURES = [
  {
    type: "Feature",
    id: WATER,
    properties: {
      OBJECTID: WATER,
      STREETNAME: "WATER ST",
      FROMSTREET: "MCBRIDE'S HILL",
      TOSTREET: "PRESCOTT ST",
      FINALPRIOR: 1,
    },
    geometry: line([
      [-52.71, 47.56],
      [-52.7075, 47.56],
      [-52.705, 47.56],
    ]),
  },
  {
    type: "Feature",
    id: PRESCOTT,
    properties: {
      OBJECTID: PRESCOTT,
      STREETNAME: "PRESCOTT ST",
      FROMSTREET: null,
      TOSTREET: null,
      FINALPRIOR: 2,
    },
    geometry: line([
      [-52.7075, 47.559],
      [-52.7075, 47.561],
    ]),
  },
  {
    type: "Feature",
    id: DUCKWORTH,
    properties: {
      OBJECTID: DUCKWORTH,
      STREETNAME: "DUCKWORTH ST",
      FROMSTREET: null,
      TOSTREET: null,
      FINALPRIOR: 99,
    },
    geometry: {
      type: "MultiLineString",
      coordinates: [
        [
          [-52.71, 47.56054],
          [-52.705, 47.56054],
        ],
        [[-52.7, 47.56054]],
      ],
    },
  },
  // Enough filler, far off in the woods, to pass the bad-sync guard.
  ...Array.from({ length: 1000 }, (_, i) => ({
    type: "Feature",
    id: 100 + i,
    properties: {
      OBJECTID: 100 + i,
      STREETNAME: `FILLER ${i}`,
      FINALPRIOR: 3,
    },
    geometry: line([
      [-53 + i * 0.001, 47.3],
      [-53 + i * 0.001, 47.301],
    ]),
  })),
];

/** One plow driving east along Water St at ~10 m/s, a ping every 6 s. */
export function waterStreetTrail(start: number) {
  const coordinates: number[][] = [];
  const timestamps: number[] = [];
  for (let i = 0; i <= 7; i++) {
    coordinates.push([-52.71 + (0.005 * i) / 7, 47.56]);
    timestamps.push(start + i * 6000);
  }
  return {
    vehicleId: "2307",
    vehicleType: "TA PLOW TRUCK",
    coordinates,
    timestamps,
  };
}

const dotNet = (t: number) => `/Date(${t})/`;

export const NOTICES = [
  {
    OBJECTID: 150,
    LeadingText: "Old.",
    StartDateTime: dotNet(NOW - 30 * 86_400_000),
    EndDateTime: dotNet(NOW - 30 * 86_400_000 + 7 * 3_600_000),
    SubmittedDate: dotNet(NOW - 31 * 86_400_000),
    SubmittedBy: "cityworker",
  },
  {
    OBJECTID: 186,
    LeadingText: "Tonight.",
    StartDateTime: dotNet(NOW + 11 * 3_600_000),
    EndDateTime: dotNet(NOW + 18 * 3_600_000),
    SubmittedDate: dotNet(NOW - 3_600_000),
    SubmittedBy: "cityworker",
  },
];

export function noticesXml(rows: unknown[]) {
  const json = JSON.stringify(rows)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="utf-8"?>\n<string xmlns="http://SnowRemovalWS.stjohns.com/">${json}</string>`;
}

const REMOVAL_STREETS = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        STREETNAME: "CATHEDRAL ST",
        FROMSTREET: "GOWER ST",
        TOSTREET: "DUCKWORTH ST",
      },
      geometry: line([
        [-52.7095, 47.5635],
        [-52.709, 47.563],
      ]),
    },
  ],
};

/** Fake City of St. John's GIS; records every URL it was asked for. */
export function streetsUpstream(calls: string[] = []) {
  return async (url: string): Promise<Response> => {
    calls.push(url);
    if (url.includes("Street_Snow_Priority")) {
      const offset = Number(new URL(url).searchParams.get("resultOffset"));
      return Response.json({
        type: "FeatureCollection",
        features: offset === 0 ? STREET_FEATURES : [],
      });
    }
    if (url.includes("GetSubmissions"))
      return new Response(noticesXml(NOTICES));
    if (url.includes("SnowRemoval/MapServer"))
      return Response.json(REMOVAL_STREETS);
    return new Response("not found", { status: 404 });
  };
}
