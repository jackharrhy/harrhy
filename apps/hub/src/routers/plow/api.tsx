import { FEED_USER_AGENT } from "../../feeds/fetch.ts";
import { jsonResponse } from "@harrhy/orbit/http";
import { PLOW_ORIGIN } from "../../env.ts";
import { PLOW_API_GROUPS, PLOW_API_NOTICE } from "../../plow/api-docs.ts";
import {
  CAMERA_CREDIT,
  CAMERA_TIMEZONE,
  cameraCredit,
} from "../../feeds/cameras.ts";
import { SCHOOLS_CREDIT } from "../../feeds/closures.ts";
import { parseBbox, trailsToFeatureCollection } from "../../plow/coverage.ts";
import { plowRoutes } from "../../plow/routes.ts";
import {
  RADAR_KEY_PATTERN,
  RADAR_KEY_PREFIX,
  radarTileSourceUrl,
} from "../../feeds/weather.ts";
import { renderHtml } from "../../views/html.ts";
import { PlowApiPage } from "../../views/plow/index.ts";
import { checkRateLimit, clientRateLimitKey } from "../../rate-limit.ts";
import type { PlowActions, PlowClient } from "./client.ts";
import {
  cachedJson,
  clampIntParam,
  edgeCached,
  jsonOr502,
  LIVE_CACHE_CONTROL,
  liveFeatureCollection,
  loadSources,
  MAX_HOURS,
  resolveCoverageWindow,
  roadResponse,
  searchAddress,
  selectedSources,
} from "./helpers.ts";

export function createApiActions(
  client: PlowClient,
  options: { now: () => number; fetchFn: typeof fetch },
): Pick<
  PlowActions,
  | "apiIndex"
  | "apiVehicles"
  | "apiSources"
  | "apiCoverage"
  | "apiSearch"
  | "apiCameras"
  | "apiCamera"
  | "apiCameraCoverage"
  | "apiCameraFrames"
  | "apiCameraStream"
  | "apiSightings"
  | "cameraLive"
  | "cameraFrame"
  | "apiRoads"
  | "apiRoadEvents"
  | "apiFerries"
  | "apiWeather"
  | "apiWeatherForecast"
  | "weatherFrame"
  | "weatherTile"
  | "apiStreets"
  | "apiStreetPasses"
  | "apiStreetHistory"
  | "apiSnowRemoval"
  | "apiPower"
  | "apiPowerHistory"
  | "apiPowerArea"
  | "apiClosures"
  | "apiSchoolHistory"
  | "apiTransit"
  | "apiTransitRoutes"
  | "apiTransitLateness"
> {
  const { now, fetchFn } = options;

  return {
    apiIndex({ request }) {
      // Browsers get the docs page; scripts asking for JSON keep the index.
      const accept = request.headers.get("Accept") ?? "";
      if (accept.includes("text/html"))
        return renderHtml(<PlowApiPage origin={PLOW_ORIGIN} />);
      return jsonResponse({
        name: "Where the Plow",
        endpoints: {
          vehicles: plowRoutes.apiVehicles.href(),
          coverage: plowRoutes.apiCoverage.href(),
          sources: plowRoutes.apiSources.href(),
          live_websocket: plowRoutes.live.href(),
          mcp: plowRoutes.mcp.href(),
        },
        docs: new URL(plowRoutes.apiIndex.href(), PLOW_ORIGIN).href,
        notice: PLOW_API_NOTICE,
        groups: PLOW_API_GROUPS,
      });
    },

    async apiVehicles({ request }) {
      return cachedJson(
        request,
        liveFeatureCollection(await client.readLive()),
        LIVE_CACHE_CONTROL,
      );
    },

    async apiSources({ request }) {
      return cachedJson(
        request,
        { sources: await loadSources(client) },
        "public, max-age=30",
      );
    },

    async apiCoverage({ request, url }) {
      const window = resolveCoverageWindow(url, now());
      if ("error" in window)
        return jsonResponse({ error: window.error }, 400, "no-store");
      const rawBbox = url.searchParams.get("bbox");
      const bbox = parseBbox(rawBbox);
      if (rawBbox && !bbox)
        return jsonResponse(
          { error: "bbox must be west,south,east,north" },
          400,
          "no-store",
        );
      const recent = now() - window.until < 3_600_000;
      const cacheKey = new Request(request.url, { method: "GET" });
      return edgeCached(
        cacheKey,
        async () => {
          const vehicle = url.searchParams.get("vehicle");
          const trails = (
            await Promise.all(
              selectedSources(url).map((s) =>
                client
                  .coverage(s.id, { ...window, ...(bbox ? { bbox } : {}) })
                  .catch(() => []),
              ),
            )
          )
            .flat()
            .filter((t) => !vehicle || t.vehicleId === vehicle);
          return cachedJson(
            cacheKey,
            trailsToFeatureCollection(trails),
            recent ? "public, max-age=60" : "public, max-age=86400",
          );
        },
        request,
      );
    },

    async apiSearch({ request, url }) {
      const rl = checkRateLimit(
        clientRateLimitKey(request, "plow-search"),
        20,
        60_000,
        now(),
      );
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: "Too many search requests" }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "Retry-After": String(rl.retryAfterSec),
            },
          },
        );
      }
      const q = (url.searchParams.get("q") ?? "").trim().replace(/\s+/g, " ");
      if (q.length < 3 || q.length > 120) {
        return jsonResponse(
          { error: "q must be 3-120 characters" },
          400,
          "no-store",
        );
      }
      const key = new Request(
        `https://plow-search.internal/?q=${encodeURIComponent(q.toLowerCase())}`,
      );
      return edgeCached(
        key,
        async () => {
          try {
            const results = await searchAddress(q, fetchFn);
            return cachedJson(key, { results }, "public, max-age=86400");
          } catch {
            return jsonResponse(
              { error: "Search is unavailable right now" },
              502,
              "no-store",
            );
          }
        },
        request,
      );
    },

    async apiCameras({ request }) {
      const cameras = await client.listCameras();
      return cachedJson(
        request,
        {
          credit: CAMERA_CREDIT,
          cameras: cameras.map((c) => ({
            id: c.camera_id,
            provider: c.provider,
            name: c.camera_name,
            roadway: c.roadway,
            view: c.view_note,
            lng: c.lng,
            lat: c.lat,
            state: c.camera_state,
            live_image: c.image_url
              ? plowRoutes.cameraLive.href({ id: c.camera_id })
              : null,
            stream: c.feed_url
              ? plowRoutes.apiCameraStream.href({ id: c.camera_id })
              : null,
            archived: c.archive_enabled === 1,
            first_frame_at: c.first_frame_at,
            last_frame_at: c.last_frame_at,
            total_frames: c.total_frames,
            coverage_days: c.coverage_days,
            last_sighting_at: c.last_sighting_at,
          })),
        },
        "public, max-age=60",
      );
    },

    async apiCamera({ request, params, url }) {
      const hours = clampIntParam(
        url.searchParams.get("hours"),
        24,
        1,
        MAX_HOURS,
      );
      const detail = await client.cameraDetail(
        params.id,
        now() - hours * 3_600_000,
      );
      if (!detail)
        return jsonResponse({ error: "Unknown camera" }, 404, "no-store");
      return cachedJson(
        request,
        {
          id: detail.camera.camera_id,
          name: detail.camera.camera_name,
          state: detail.camera.camera_state,
          credit: cameraCredit(detail.camera.provider),
          frames: detail.frames.map((f) => ({
            at: f.captured_at,
            url: plowRoutes.cameraFrame.href({ key: f.r2_key }),
            plows: f.plow_count,
            content_type: f.content_type,
            bytes: f.byte_size,
          })),
          sightings: detail.sightings.map((s) => ({
            at: s.captured_at,
            source: s.source_id,
            vehicle_id: s.vehicle_id,
            vehicle: s.description,
            type: s.vehicle_type,
            distance_m: s.distance_m,
          })),
        },
        "public, max-age=60",
      );
    },

    async apiCameraCoverage({ request, params }) {
      const cov = await client.cameraCoverage(params.id);
      if (!cov)
        return jsonResponse({ error: "Unknown camera" }, 404, "no-store");
      return cachedJson(
        request,
        {
          id: cov.camera.camera_id,
          name: cov.camera.camera_name,
          provider: cov.camera.provider,
          state: cov.camera.camera_state,
          credit: cameraCredit(cov.camera.provider),
          timezone: CAMERA_TIMEZONE,
          total_frames: cov.total_frames,
          total_plow_frames: cov.total_plow_frames,
          first_frame_at: cov.first_frame_at,
          last_frame_at: cov.last_frame_at,
          days: cov.days.map((d) => ({
            day_local: d.day_local,
            frame_count: d.frame_count,
            plow_frame_count: d.plow_frame_count,
            first_at: d.first_at,
            last_at: d.last_at,
          })),
        },
        "public, max-age=60",
      );
    },

    async apiCameraFrames({ request, params, url }) {
      const current = now();
      const rawUntilStr = url.searchParams.get("until");
      const rawSinceStr = url.searchParams.get("since");
      const rawUntil =
        rawUntilStr !== null && rawUntilStr.trim() !== ""
          ? Number(rawUntilStr)
          : NaN;
      const rawSince =
        rawSinceStr !== null && rawSinceStr.trim() !== ""
          ? Number(rawSinceStr)
          : NaN;
      const until =
        Number.isSafeInteger(rawUntil) && rawUntil > 0 ? rawUntil : current;
      const since =
        Number.isSafeInteger(rawSince) && rawSince >= 0
          ? rawSince
          : until - 86_400_000;
      if (since > until || until - since > 366 * 86_400_000) {
        return jsonResponse(
          { error: "Invalid since/until range (max 366 days)" },
          400,
          "no-store",
        );
      }
      const limit = clampIntParam(url.searchParams.get("limit"), 1500, 1, 2000);
      const detail = await client.cameraFramesInRange(
        params.id,
        since,
        until,
        limit,
      );
      if (!detail)
        return jsonResponse({ error: "Unknown camera" }, 404, "no-store");
      return cachedJson(
        request,
        {
          id: detail.camera.camera_id,
          name: detail.camera.camera_name,
          provider: detail.camera.provider,
          credit: cameraCredit(detail.camera.provider),
          since,
          until,
          frames: detail.frames.map((f) => ({
            at: f.captured_at,
            url: plowRoutes.cameraFrame.href({ key: f.r2_key }),
            plows: f.plow_count,
            content_type: f.content_type,
            bytes: f.byte_size,
          })),
          sightings: detail.sightings.map((s) => ({
            at: s.captured_at,
            source: s.source_id,
            vehicle_id: s.vehicle_id,
            vehicle: s.description,
            type: s.vehicle_type,
            distance_m: s.distance_m,
          })),
        },
        current - until > 3_600_000
          ? "public, max-age=3600"
          : "public, max-age=60",
      );
    },

    async apiCameraStream({ params }) {
      try {
        const hls = await client.cameraStream(params.id);
        if (!hls)
          return jsonResponse(
            { error: "No live stream for this camera" },
            404,
            "no-store",
          );
        return jsonResponse({ hls }, 200, "public, max-age=300");
      } catch {
        return jsonResponse(
          { error: "Stream unavailable right now" },
          502,
          "no-store",
        );
      }
    },

    async apiSightings({ request, url }) {
      const limit = clampIntParam(url.searchParams.get("limit"), 30, 1, 100);
      const rows = await client.recentSightings(limit);
      return cachedJson(
        request,
        {
          sightings: rows.map((s) => ({
            at: s.captured_at,
            camera_id: s.camera_id,
            camera: s.camera_name,
            source: s.source_id,
            vehicle: s.description,
            type: s.vehicle_type,
            distance_m: s.distance_m,
            frame: s.frame_key
              ? plowRoutes.cameraFrame.href({ key: s.frame_key })
              : null,
          })),
        },
        "public, max-age=60",
      );
    },

    async cameraLive({ request, params }) {
      return edgeCached(request, async () => {
        const detail = await client.cameraDetail(params.id, now());
        const src = detail?.camera.image_url;
        if (!src) return new Response("Not found", { status: 404 });
        const upstream = await fetchFn(src, {
          headers: { "User-Agent": FEED_USER_AGENT },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        if (!upstream?.ok)
          return new Response("Camera unavailable", {
            status: 502,
            headers: { "Cache-Control": "no-store" },
          });
        const headers = new Headers({
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=60",
        });
        const lastModified = upstream.headers.get("Last-Modified");
        if (lastModified) headers.set("Last-Modified", lastModified);
        return new Response(upstream.body, { headers });
      });
    },

    async cameraFrame({ params }) {
      const { key } = params;
      if (
        !/^plow\/cameras\/[\w-]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.(jpg|h264)$/.test(
          key,
        )
      ) {
        return new Response("Not found", { status: 404 });
      }
      const body = await client.readCameraFrame(key);
      if (!body) return new Response("Not found", { status: 404 });
      const contentType = key.endsWith(".h264") ? "video/h264" : "image/jpeg";
      return new Response(body, {
        headers: {
          "Content-Type": contentType,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    },

    async apiRoads({ request }) {
      return roadResponse(request, () => client.roadConditions());
    },

    async apiRoadEvents({ request }) {
      return roadResponse(request, () => client.roadEvents());
    },

    async apiFerries({ request }) {
      return roadResponse(request, () => client.ferries());
    },

    async apiWeather({ request }) {
      return jsonOr502(
        request,
        () => client.weather(plowRoutes.weatherFrame.href({ key: "" })),
        "public, max-age=60",
        "Weather unavailable right now",
      );
    },

    async apiWeatherForecast({ request }) {
      return jsonOr502(
        request,
        async () => {
          const f = await client.weatherForecast();
          if (!f) throw new Error("No forecast yet");
          return f;
        },
        "public, max-age=600",
        "Forecast unavailable right now",
      );
    },

    async weatherFrame({ params }) {
      const key = `${RADAR_KEY_PREFIX}${params.key}`;
      if (!RADAR_KEY_PATTERN.test(key))
        return new Response("Not found", { status: 404 });
      const body = await client.readWeatherFrame(key);
      if (!body) return new Response("Not found", { status: 404 });
      return new Response(body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    },

    async weatherTile({ request, params }) {
      // kind/at/z/x/y.png
      const m = /^([a-z]+)\/(\d+)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(params.path);
      const at = Number(m?.[2]);
      const current = now();
      const inWindow =
        Number.isSafeInteger(at) &&
        at >= current - MAX_HOURS * 3_600_000 &&
        at <= current + 10 * 60_000;
      const source =
        m && inWindow
          ? radarTileSourceUrl(
              m[1]!,
              at,
              Number(m[3]),
              Number(m[4]),
              Number(m[5]),
            )
          : null;
      if (!source) return new Response("Not found", { status: 404 });
      return edgeCached(request, async () => {
        const res = await fetchFn(source, {
          headers: { "User-Agent": FEED_USER_AGENT },
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        const type = res?.headers.get("Content-Type") ?? "";
        if (res?.ok && type.startsWith("image/png"))
          return new Response(res.body, {
            headers: {
              "Content-Type": "image/png",
              "Cache-Control": "public, max-age=31536000, immutable",
            },
          });
        // GeoMet answers XML when the scan is outside its window: gone, not broken.
        if (res?.ok)
          return new Response("Not found", {
            status: 404,
            headers: { "Cache-Control": "public, max-age=300" },
          });
        return new Response("Radar unavailable right now", {
          status: 502,
          headers: { "Cache-Control": "no-store" },
        });
      });
    },

    async apiStreets({ request }) {
      return jsonOr502(
        request,
        () => client.streets(),
        "public, max-age=3600",
        "Streets unavailable right now",
      );
    },

    async apiStreetPasses({ request }) {
      return jsonOr502(
        request,
        () => client.streetPasses(),
        "public, max-age=60",
        "Street passes unavailable right now",
      );
    },

    async apiStreetHistory({ request, params }) {
      const id = Number(params.id);
      if (!Number.isInteger(id) || id < 0)
        return jsonResponse({ error: "Unknown street" }, 404, "no-store");
      return jsonOr502(
        request,
        async () => ({ id, passes: await client.streetHistory(id) }),
        "public, max-age=60",
        "Street passes unavailable right now",
      );
    },

    async apiSnowRemoval({ request }) {
      return jsonOr502(
        request,
        () => client.snowRemoval(),
        "public, max-age=300",
        "Snow removal unavailable right now",
      );
    },

    async apiPower({ request }) {
      return jsonOr502(
        request,
        () => client.power(),
        "public, max-age=60",
        "Power outages unavailable right now",
      );
    },

    async apiPowerHistory({ request, url }) {
      const days = clampIntParam(url.searchParams.get("days"), 7, 1, 365);
      return jsonOr502(
        request,
        () => client.powerHistory(days),
        "public, max-age=120",
        "Power history unavailable right now",
      );
    },

    async apiPowerArea({ request, params }) {
      if (!/^[0-9a-f]{16}$/.test(params.key))
        return jsonResponse({ error: "Unknown area" }, 404, "no-store");
      return jsonOr502(
        request,
        async () => ({
          key: params.key,
          outages: await client.powerArea(params.key),
        }),
        "public, max-age=120",
        "Power history unavailable right now",
      );
    },

    async apiClosures({ request }) {
      return jsonOr502(
        request,
        () => client.closures(),
        "public, max-age=60",
        "Closures unavailable right now",
      );
    },

    async apiSchoolHistory({ request, url }) {
      const days = clampIntParam(url.searchParams.get("days"), 30, 1, 365);
      return jsonOr502(
        request,
        async () => ({
          credit: SCHOOLS_CREDIT,
          schools: await client.schoolHistory(days),
        }),
        "public, max-age=300",
        "School history unavailable right now",
      );
    },

    async apiTransit({ request }) {
      return jsonOr502(
        request,
        () => client.transit(),
        "public, max-age=10",
        "Buses unavailable right now",
      );
    },

    async apiTransitRoutes({ request }) {
      return jsonOr502(
        request,
        () => client.transitRoutes(),
        "public, max-age=3600",
        "Bus routes unavailable right now",
      );
    },

    async apiTransitLateness({ request, url }) {
      const days = clampIntParam(url.searchParams.get("days"), 1, 1, 30);
      return jsonOr502(
        request,
        () => client.transitLateness(days),
        "public, max-age=60",
        "Bus history unavailable right now",
      );
    },
  };
}
