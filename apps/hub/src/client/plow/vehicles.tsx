/** Live Cap'n Web vehicle streaming, glide tweening, selected vehicle detail tag & trail, and recent trails. */
import { connectOrb } from "@harrhy/orbit/client";
import type maplibregl from "maplibre-gl";
import type { PlowLiveVehicleRow } from "../../orbs/plow/store.ts";
import { depotAt, getPlowSource } from "../../plow/sources.ts";
import {
  EMPTY,
  typeKey,
  type Collection,
  type LineFeature,
  type PointFeature,
} from "./map-layers.ts";
import type { Overlays } from "./overlays.tsx";
import type { PlowStore, PlowTypeKey } from "./store.ts";
import {
  extendTail,
  glide,
  trailLines,
  trimTail,
  type Coord,
} from "./trail.ts";

const TWEEN_MS = 1200;
const RECENT_TRAIL_ZOOM = 13;
const RECENT_TRAIL_GRID = 0.01;
const TRAIL_REFRESH_MS = 2 * 60_000;

function relativeTime(ms: number): string {
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : new Date(ms).toLocaleDateString();
}

function rowsToFeatures(rows: PlowLiveVehicleRow[]): PointFeature[] {
  return rows.map((v) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [v.lng, v.lat] },
    properties: {
      source: v.source_id,
      vehicle_id: v.vehicle_id,
      description: v.description,
      vehicle_type: v.vehicle_type,
      bearing: v.bearing ?? 0,
      speed: v.speed,
      observed_at: v.observed_at,
      depot: depotAt(getPlowSource(v.source_id), v.lng, v.lat)?.name ?? null,
    },
  }));
}

function withTypeKeys(features: PointFeature[]): PointFeature[] {
  return features.map((f) => ({
    ...f,
    properties: {
      ...f.properties,
      bearing: Number(f.properties?.bearing ?? 0),
      type_key: typeKey(String(f.properties?.vehicle_type ?? "")),
    },
  }));
}

const vehicleKey = (p: Record<string, unknown>) =>
  `${String(p.source)}/${String(p.vehicle_id)}`;

export interface VehiclesController {
  readonly liveFeatures: () => PointFeature[];
  attachMap(
    map: maplibregl.Map,
    overlays: Overlays,
    signal: AbortSignal,
    hooks: { closePopovers(): void; closeLayerPopups(): void },
  ): void;
  updateStatus(): void;
  closeVehicle(): void;
  refreshRecentTrails(): Promise<void>;
}

const noop = () => {};

export function createVehiclesController(
  store: PlowStore,
  initialFeatures: PointFeature[],
): VehiclesController {
  let map: maplibregl.Map | null = null;
  let overlays: Overlays | null = null;
  let closePopovers: () => void = noop;
  let closeLayerPopups: () => void = noop;

  let liveFeatures = withTypeKeys(initialFeatures);
  let connected = false;
  let tweenFrame: number | null = null;
  let vehiclePopup: maplibregl.Popup | null = null;
  let selectedKey: string | null = null;

  let recentKey = "";
  let recentAt = 0;
  let trailRequest = 0;
  let trail: LineFeature[] = [];
  let trailTail: Coord[] = [];
  let trailType: PlowTypeKey = "plow";
  let trailRefresh: number | null = null;
  let trailGliding = false;

  const geojson = (id: string) => map?.getSource<maplibregl.GeoJSONSource>(id);

  function updateStatus() {
    if (store.mode !== "live") return;
    const visible = liveFeatures.filter(
      (f) =>
        store.enabledSources.has(String(f.properties?.source)) &&
        store.enabledTypes.has(f.properties?.type_key as PlowTypeKey),
    );
    const parked = visible.filter((f) => f.properties?.depot).length;
    store.setStatusText(
      `${visible.length - parked} on the road${parked ? ` · ${parked} parked` : ""}${connected ? " · live" : ""}`,
    );
  }

  function clearTrail() {
    trailRequest++;
    trail = [];
    trailTail = [];
    trailGliding = false;
    if (trailRefresh !== null) window.clearInterval(trailRefresh);
    trailRefresh = null;
    geojson("plow-trail")?.setData(EMPTY);
  }

  function closeVehicle() {
    const p = vehiclePopup;
    vehiclePopup = null;
    selectedKey = null;
    p?.remove();
    clearTrail();
  }

  function drawTrail(tip?: Coord) {
    const lines = trailLines(
      trail.map((f) => f.geometry.coordinates),
      trailTail,
      trailGliding,
      tip,
    );
    geojson("plow-trail")?.setData({
      type: "FeatureCollection",
      features: lines.map((coordinates, i) => ({
        type: "Feature",
        geometry: { type: "LineString", coordinates },
        properties: { ...trail[i]?.properties, type_key: trailType },
      })),
    });
  }

  function extendTrail(at: Coord) {
    const next = extendTail(
      trailTail,
      trail.at(-1)?.geometry.coordinates.at(-1),
      at,
    );
    if (next) {
      trailTail = next;
      trailGliding = true;
    }
  }

  async function showTrail(p: Record<string, unknown>) {
    const request = ++trailRequest;
    trailType = typeKey(String(p.vehicle_type ?? ""));
    const params = new URLSearchParams({
      hours: "2",
      source: String(p.source),
      vehicle: String(p.vehicle_id),
    });
    try {
      const fc = (await (
        await fetch(`/api/coverage?${params}`, { cache: "no-store" })
      ).json()) as Collection<LineFeature>;
      if (request !== trailRequest) return;
      trail = fc.features;
      trailTail = trimTail(
        trailTail,
        trail.at(-1)?.geometry.coordinates.at(-1),
      );
      drawTrail();
    } catch {
      // The detail tag still works without a trail.
    }
    if (trailRefresh === null && request === trailRequest)
      trailRefresh = window.setInterval(
        () => void showTrail(p),
        TRAIL_REFRESH_MS,
      );
  }

  function showDetail(p: Record<string, unknown>, at: [number, number]) {
    if (!overlays) return;
    closeLayerPopups();
    closeVehicle();
    const source =
      store.sources.find((s) => s.id === p.source)?.name ?? String(p.source);
    const name = String(p.description || p.vehicle_id);
    const type = String(p.vehicle_type ?? "");
    const meta = [
      type.toLowerCase() === name.toLowerCase() ? null : type,
      source,
      typeof p.speed === "number" ? `${p.speed} km/h` : null,
      p.depot ? `parked at ${String(p.depot)}` : null,
      `updated ${relativeTime(Number(p.observed_at))}`,
    ]
      .filter(Boolean)
      .join(" · ");
    vehiclePopup = overlays.popup(
      {
        className: "plow-vehicle-tag",
        anchor: "left",
        offset: [16, 0],
        closeButton: false,
        closeOnClick: false,
        focusAfterOpen: false,
        maxWidth: "none",
      },
      at,
      <div class="plow-vehicle">
        <strong>{name}</strong>
        <span>{meta}</span>
      </div>,
    );
    selectedKey = vehicleKey(p);
  }

  function setLive(features: PointFeature[]) {
    const from = new Map(
      liveFeatures.map((f) => [
        vehicleKey(f.properties),
        f.geometry.coordinates,
      ]),
    );
    liveFeatures = withTypeKeys(features);
    updateStatus();
    if (selectedKey) {
      const sel = liveFeatures.find(
        (f) => vehicleKey(f.properties) === selectedKey,
      );
      if (sel) extendTrail(sel.geometry.coordinates);
    }
    const src = geojson("plow-live");
    if (!src) return;
    if (tweenFrame !== null) cancelAnimationFrame(tweenFrame);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const started = performance.now();
    const frame = (now: number) => {
      const k = reduceMotion ? 1 : Math.min(1, (now - started) / TWEEN_MS);
      const tweened = liveFeatures.map((f) => {
        const at = glide(
          from.get(vehicleKey(f.properties)),
          f.geometry.coordinates,
          k,
        );
        return at === f.geometry.coordinates
          ? f
          : { ...f, geometry: { type: "Point" as const, coordinates: at } };
      });
      src.setData({ type: "FeatureCollection", features: tweened });
      if (selectedKey && vehiclePopup) {
        const f = tweened.find((t) => vehicleKey(t.properties) === selectedKey);
        if (f) {
          if (k === 1) trailGliding = false;
          vehiclePopup.setLngLat(f.geometry.coordinates);
          drawTrail(f.geometry.coordinates);
        }
      }
      tweenFrame = k < 1 ? requestAnimationFrame(frame) : null;
    };
    tweenFrame = requestAnimationFrame(frame);
  }

  async function refreshRecentTrails() {
    const src = geojson("plow-recent");
    if (!map || !src) return;
    if (store.mode !== "live" || map.getZoom() < RECENT_TRAIL_ZOOM) {
      if (recentKey) src.setData(EMPTY);
      recentKey = "";
      return;
    }
    const b = map.getBounds();
    const g = RECENT_TRAIL_GRID;
    const key = [
      Math.floor(b.getWest() / g) * g,
      Math.floor(b.getSouth() / g) * g,
      Math.ceil(b.getEast() / g) * g,
      Math.ceil(b.getNorth() / g) * g,
    ]
      .map((n) => n.toFixed(2))
      .join(",");
    if (key === recentKey && Date.now() - recentAt < 60_000) return;
    recentKey = key;
    recentAt = Date.now();
    try {
      const fc = (await (
        await fetch(`/api/coverage?hours=1&bbox=${key}`)
      ).json()) as Collection<LineFeature>;
      if (key !== recentKey) return;
      src.setData({
        type: "FeatureCollection",
        features: fc.features.map((f) => ({
          ...f,
          properties: {
            ...f.properties,
            type_key: typeKey(String(f.properties.vehicle_type ?? "")),
          },
        })),
      });
    } catch {
      recentKey = "";
    }
  }

  updateStatus();

  const orb = connectOrb<{ live: PlowLiveVehicleRow[] }>(
    `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
  );
  orb.onConnection((c) => {
    connected = c;
    updateStatus();
  });
  orb.watchView("live", (rows) => setLive(rowsToFeatures(rows)));

  return {
    liveFeatures: () => liveFeatures,
    updateStatus,
    closeVehicle,
    refreshRecentTrails,
    attachMap(m, ov, signal, hooks) {
      map = m;
      overlays = ov;
      closePopovers = hooks.closePopovers;
      closeLayerPopups = hooks.closeLayerPopups;

      const recentTimer = window.setInterval(
        () => void refreshRecentTrails(),
        60_000,
      );
      signal.addEventListener("abort", () => {
        window.clearInterval(recentTimer);
      });

      m.on("click", "plow-live", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        showDetail(
          f.properties as Record<string, unknown>,
          (f.geometry as unknown as { coordinates: [number, number] })
            .coordinates,
        );
        void showTrail(f.properties as Record<string, unknown>);
        closePopovers();
      });
      m.on(
        "mouseenter",
        "plow-live",
        () => (m.getCanvas().style.cursor = "pointer"),
      );
      m.on("mouseleave", "plow-live", () => (m.getCanvas().style.cursor = ""));
      m.on("click", (e) => {
        closePopovers();
        if (
          vehiclePopup &&
          m.queryRenderedFeatures(e.point, { layers: ["plow-live"] }).length ===
            0
        )
          closeVehicle();
      });
    },
  };
}
