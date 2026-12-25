/**
 * Compact IATA coordinates for major Cloudflare edge colos so Telemetry can
 * draw visitor -> edge-colo flight arcs on the cobe v2 WebGL globe.
 */
const CLOUDFLARE_COLO_COORDS: Record<string, readonly [number, number]> = {
  YYT: [47.56, -52.71], // St. John's
  YHZ: [44.65, -63.57], // Halifax
  YUL: [45.5, -73.57], // Montreal
  YYZ: [43.65, -79.38], // Toronto
  YOW: [45.42, -75.7], // Ottawa
  YVR: [49.28, -123.12], // Vancouver
  YYC: [51.05, -114.07], // Calgary
  BOS: [42.36, -71.06], // Boston
  EWR: [40.69, -74.17], // Newark / NYC
  IAD: [38.95, -77.45], // Ashburn
  ATL: [33.75, -84.39], // Atlanta
  MIA: [25.76, -80.19], // Miami
  ORD: [41.88, -87.63], // Chicago
  DFW: [32.78, -96.8], // Dallas
  DEN: [39.74, -104.99], // Denver
  SEA: [47.61, -122.33], // Seattle
  SJC: [37.34, -121.89], // San Jose
  LAX: [34.05, -118.24], // Los Angeles
  LHR: [51.51, -0.13], // London
  MAN: [53.48, -2.24], // Manchester
  DUB: [53.35, -6.26], // Dublin
  AMS: [52.37, 4.9], // Amsterdam
  FRA: [50.11, 8.68], // Frankfurt
  CDG: [48.86, 2.35], // Paris
  MAD: [40.42, -3.7], // Madrid
  MXP: [45.46, 9.19], // Milan
  ZRH: [47.37, 8.54], // Zurich
  ARN: [59.33, 18.07], // Stockholm
  WAW: [52.23, 21.01], // Warsaw
  HEL: [60.17, 24.94], // Helsinki
  GRU: [-23.55, -46.63], // Sao Paulo
  EZE: [-34.6, -58.38], // Buenos Aires
  SCL: [-33.45, -70.67], // Santiago
  BOG: [4.71, -74.07], // Bogota
  MEX: [19.43, -99.13], // Mexico City
  JNB: [-26.2, 28.05], // Johannesburg
  DXB: [25.2, 55.27], // Dubai
  BOM: [19.08, 72.88], // Mumbai
  DEL: [28.61, 77.21], // Delhi
  SIN: [1.35, 103.82], // Singapore
  HKG: [22.32, 114.17], // Hong Kong
  ICN: [37.57, 126.98], // Seoul
  NRT: [35.68, 139.65], // Tokyo
  KIX: [34.69, 135.5], // Osaka
  TPE: [25.03, 121.57], // Taipei
  SYD: [-33.87, 151.21], // Sydney
  MEL: [-37.81, 144.96], // Melbourne
  AKL: [-36.85, 174.76], // Auckland
  DEV: [43.65, -79.38], // Local dev fallback (Toronto)
};

export function resolveColoCoords(
  colo: string | undefined,
): readonly [number, number] {
  const code = colo?.trim().toUpperCase();
  if (code && code in CLOUDFLARE_COLO_COORDS) {
    return CLOUDFLARE_COLO_COORDS[code]!;
  }
  return CLOUDFLARE_COLO_COORDS.YYZ!;
}
