/** Base MapLibre GeoJSON sources, arrow icons, and layer definitions for Where the Plow. */
import type * as maplibregl from "maplibre-gl";
import type { PlowPublicSource } from "../../plow/sources.ts";
import type { PlowTypeDef, PlowTypeKey } from "./store.ts";

export interface PointFeature {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: Record<string, unknown>;
}

export interface Collection<F> {
  type: "FeatureCollection";
  features: F[];
}

export interface LineFeature {
  type: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: Record<string, unknown>;
}

/** The basemap serves only its own fonts; MapLibre's default stack 404s. */
const LABEL_FONT = ["Noto Sans Regular"];

export const EMPTY = { type: "FeatureCollection" as const, features: [] };

export const LIVE_LAYERS = [
  "plow-live",
  "plow-live-labels",
  "plow-trail",
  "plow-trail-casing",
  "plow-recent",
] as const;

export function typeKey(vehicleType: string): PlowTypeKey {
  const t = vehicleType.toUpperCase();
  if (t.includes("LOADER")) return "loader";
  if (t.includes("GRADER")) return "grader";
  if (t.includes("PLOW") || t.includes("TRUCK")) return "plow";
  return "other";
}

function arrowImage(color: string): ImageData {
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(size / 2, size / 2);
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(11, 13);
  ctx.lineTo(0, 7);
  ctx.lineTo(-11, 13);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#0b1220";
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

export function addPlowBaseSourcesAndLayers(
  map: maplibregl.Map,
  sources: readonly PlowPublicSource[],
  types: readonly PlowTypeDef[],
  initialLiveFeatures: PointFeature[],
): void {
  const colors = Object.fromEntries(
    types.map((t) => [t.key, t.color]),
  ) as Record<PlowTypeKey, string>;
  const typeColor: maplibregl.ExpressionSpecification = [
    "match",
    ["get", "type_key"],
    "loader",
    colors.loader,
    "grader",
    colors.grader,
    "other",
    colors.other,
    colors.plow,
  ];

  for (const t of types) {
    map.addImage(`arrow-${t.key}`, arrowImage(t.color), { pixelRatio: 2 });
  }

  map.addSource("plow-coverage", { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "plow-coverage-lines",
    type: "line",
    source: "plow-coverage",
    layout: {
      "line-cap": "round",
      "line-join": "round",
      visibility: "none",
    },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 16, 5],
      "line-opacity": 0.75,
    },
  });
  map.addLayer({
    id: "plow-coverage-heat",
    type: "heatmap",
    source: "plow-coverage",
    layout: { visibility: "none" },
    paint: {
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 8, 4, 15, 18],
      "heatmap-opacity": 0.8,
    },
  });

  map.addSource("plow-depots", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: sources.flatMap((s) =>
        s.depots.map((d) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [d.lng, d.lat] },
          properties: { name: d.name, r: d.radiusM },
        })),
      ),
    },
  });
  map.addLayer({
    id: "plow-depots",
    type: "circle",
    source: "plow-depots",
    minzoom: 10,
    paint: {
      "circle-radius": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        10,
        ["/", ["get", "r"], 103],
        20,
        ["/", ["get", "r"], 0.1006],
      ],
      "circle-color": "#60a5fa",
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 12, 0.08],
      "circle-stroke-color": "#60a5fa",
      "circle-stroke-width": 1.5,
      "circle-stroke-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        10,
        0,
        12,
        0.6,
      ],
    },
  });
  map.addLayer({
    id: "plow-depot-labels",
    type: "symbol",
    source: "plow-depots",
    minzoom: 12,
    layout: {
      "text-field": ["get", "name"],
      "text-font": LABEL_FONT,
      "text-size": 11,
      "text-anchor": "top",
      "text-offset": [0, 0.6],
    },
    paint: {
      "text-color": "#1e3a8a",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5,
      "text-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 13.5, 1],
    },
  });

  map.addSource("plow-recent", { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "plow-recent",
    type: "line",
    source: "plow-recent",
    minzoom: 13,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.5, 16, 3.5],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.5, 0.45],
    },
  });

  map.addSource("plow-trail", { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "plow-trail-casing",
    type: "line",
    source: "plow-trail",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#ffffff",
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 5, 16, 9],
      "line-opacity": 0.9,
    },
  });
  map.addLayer({
    id: "plow-trail",
    type: "line",
    source: "plow-trail",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": typeColor,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 5],
    },
  });

  map.addSource("plow-live", {
    type: "geojson",
    data: { type: "FeatureCollection", features: initialLiveFeatures },
  });
  map.addLayer({
    id: "plow-live",
    type: "symbol",
    source: "plow-live",
    layout: {
      "icon-image": ["concat", "arrow-", ["get", "type_key"]],
      "icon-rotate": ["get", "bearing"],
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 15, 1.5],
    },
    paint: {
      "icon-opacity": ["case", ["to-boolean", ["get", "depot"]], 0.35, 1],
    },
  });
  map.addLayer({
    id: "plow-live-labels",
    type: "symbol",
    source: "plow-live",
    minzoom: 13,
    layout: {
      "text-field": ["get", "description"],
      "text-font": LABEL_FONT,
      "text-size": 12,
      "text-offset": [0, 1.6],
      "text-anchor": "top",
      "text-optional": true,
    },
    paint: {
      "text-color": "#0b1220",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.5,
      "text-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        13,
        0,
        14.5,
        ["case", ["to-boolean", ["get", "depot"]], 0, 1],
      ],
    },
  });
}
