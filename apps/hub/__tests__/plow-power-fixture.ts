/** A fake Newfoundland Power outage map: 150 square areas and whatever outages a test sets. */

/** Same instant as plow-fixture's NOW; duplicated to avoid an import cycle. */
export const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

const square = (i: number) => {
  const x = -52.8 + (i % 15) * 0.01;
  const y = 47.5 + Math.floor(i / 15) * 0.01;
  return {
    type: "Polygon",
    coordinates: [
      [
        [x, y],
        [x + 0.01, y],
        [x + 0.01, y + 0.01],
        [x, y + 0.01],
        [x, y],
      ],
    ],
  };
};

export function areaFeatures(count = 150, firstId = 1) {
  return Array.from({ length: count }, (_, i) => ({
    type: "Feature",
    id: firstId + i,
    properties: { OBJECTID: firstId + i },
    geometry: square(i),
  }));
}

export function outage(
  id: number,
  customers: number,
  started = NOW - 3_600_000,
) {
  return {
    attributes: {
      ID: id,
      TIME_OUTAGE: started,
      CUSTOMER_COUNT: customers,
      CAUSE: "Severe Weather Conditions\r\n",
      TIME_RESTORED_EST: NOW + 6 * 3_600_000,
      CREW_STATUS: "On Site",
      POLYGONS_AFFECTED: "Rabbittown (Parade St-Linscott St)",
      NLP_ALERT_REMARKS: null,
      REGIONNAME: "St. Johns",
    },
    geometry: { x: -52.7158, y: 47.564 },
  };
}

/** Mutable upstream state; tests change it between polls. */
export function powerUpstream() {
  const state = {
    unplanned: [outage(113206831, 54)] as unknown[],
    planned: [] as unknown[],
    affected: [1, 2] as number[],
    areas: areaFeatures(),
    calls: [] as string[],
    failOutages: false,
  };
  const fetchFn = async (url: string): Promise<Response> => {
    state.calls.push(url);
    if (url.includes("/FeatureServer/2/query") && url.includes("returnIdsOnly"))
      return Response.json({
        objectIdFieldName: "OBJECTID",
        objectIds: state.affected,
      });
    if (url.includes("/FeatureServer/2/query"))
      return Response.json({
        type: "FeatureCollection",
        features: state.areas,
      });
    if (state.failOutages)
      return Response.json({ error: { code: 500, message: "busy" } });
    if (url.includes("/FeatureServer/0/query"))
      return Response.json({ features: state.unplanned });
    if (url.includes("/FeatureServer/1/query"))
      return Response.json({ features: state.planned });
    return new Response("?", { status: 404 });
  };
  return { state, fetchFn };
}
