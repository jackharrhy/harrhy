import { get, post, route } from "remix/routes";

/** Canonical URL contract for `api.harrhy.xyz`, shared by the router and docs. */
export const publicApiRoutes = route({
  home: get("/"),
  llmsTxt: get("/llms.txt"),
  oauthProtectedResource: get("/.well-known/oauth-protected-resource"),
  notify: post("/notify"),
  mcp: "/mcp",
  plowVehicles: get("/plows/vehicles"),
  plowTrails: get("/plows/trails"),
  plowSources: get("/plows/sources"),
  cameras: get("/cameras"),
  cameraFrame: get("/cameras/frames/*key"),
  camera: get("/cameras/:id"),
  cameraFrames: get("/cameras/:id/frames"),
  cameraLive: get("/cameras/:id/live.jpg"),
  roadConditions: get("/roads/conditions"),
  roadEvents: get("/roads/events"),
  streets: get("/streets"),
  streetPasses: get("/streets/:id/passes"),
  streetSnowRemoval: get("/streets/snow-removal"),
  weather: get("/weather"),
  weatherForecast: get("/weather/forecast"),
  transitBuses: get("/transit/buses"),
  transitRoutes: get("/transit/routes"),
  transitBulletins: get("/transit/bulletins"),
  closures: get("/closures"),
  ferries: get("/ferries"),
  nlEvents: get("/nl/events"),
  nlEventsIcs: get("/nl/events.ics"),
  nlTides: get("/nl/tides"),
  nlBuoys: get("/nl/buoys"),
  nlFuel: get("/nl/fuel"),
  nlCouncil: get("/nl/council"),
  nlFoodInspections: get("/nl/food-inspections"),
  harbourJobs: get("/harbour/jobs"),
  harbourEntities: get("/harbour/entities"),
  harbourEvents: get("/harbour/events"),
  harbourNews: get("/harbour/news"),
});

export type PublicApiRouteKey = keyof typeof publicApiRoutes;

const PUBLIC_API_META_ROUTES = [
  "home",
  "llmsTxt",
  "oauthProtectedResource",
  "notify",
] as const;

export type PublicApiEndpointRouteKey = Exclude<
  PublicApiRouteKey,
  (typeof PUBLIC_API_META_ROUTES)[number]
>;

export const PUBLIC_API_ENDPOINT_ROUTE_KEYS = (
  Object.keys(publicApiRoutes) as PublicApiRouteKey[]
).filter(
  (key): key is PublicApiEndpointRouteKey =>
    !(PUBLIC_API_META_ROUTES as readonly string[]).includes(key),
);

export function publicApiRoutePath(key: PublicApiRouteKey): string {
  return `/${publicApiRoutes[key].pattern.source.replace(/^\/+/, "")}`;
}
