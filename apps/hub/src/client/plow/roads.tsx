/** 511 NL winter road conditions and road events on the map. */
import type * as maplibregl from "maplibre-gl";
import type { RemixNode } from "remix/component";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../../shared/map-legends.ts";
import { getPlowRpc } from "../../plow/rpc.ts";
import { ageHours, ago } from "./ago.ts";
import type { Overlays } from "./overlays.tsx";

const ROADS_CSS = `
.plow-road-popup .maplibregl-popup-content {
  padding: 8px 10px; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  font: 13px/1.4 system-ui, sans-serif;
}
.plow-road { display: grid; gap: 4px; padding-right: 12px; }
.plow-road-popup .maplibregl-popup-tip { border-top-color: #d9dde1; border-bottom-color: #d9dde1; }
.plow-road-popup strong { font-size: 13px; }
.plow-road-popup .muted { color: #5f6b76; font-size: 12px; }
.plow-road-popup .tag { justify-self: start; font-size: 11px; font-weight: 600; color: #fff; padding: 1px 6px; }
`;

const WHEN = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const match = (
  prop: string,
  entries: readonly { key: string; color: string }[],
): maplibregl.ExpressionSpecification =>
  [
    "match",
    ["get", prop],
    ...entries.flatMap((e) => [e.key, e.color]),
    "#9ca3af",
  ] as unknown as maplibregl.ExpressionSpecification;

/** 511 can sit on a report for hours while plows clear the road; age it out. */
const FADE_FROM_H = 3;
const HIDE_AFTER_H = 12;
const FRESHNESS: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["get", "age_h"],
  FADE_FROM_H,
  1,
  9,
  0.3,
];

/** Layers that must win a click over a road underneath them. */
const ABOVE = ["plow-live", "plow-cameras"];

export interface RoadsHooks {
  beforeOpen(): void;
  beforeId: string;
  overlays: Overlays;
  enabled?: boolean;
  onUnavailable?: () => void;
}

export interface RoadsLayer {
  close(): void;
  setVisible(on: boolean): void;
  setEnabled(on: boolean): void;
}

export function installRoads(
  map: maplibregl.Map,
  hooks: RoadsHooks,
): RoadsLayer {
  let popup: maplibregl.Popup | null = null;
  let visible = true;
  let enabled = hooks.enabled ?? true;
  let available = false;

  const style = document.createElement("style");
  style.textContent = ROADS_CSS;
  document.head.appendChild(style);

  const empty = { type: "FeatureCollection" as const, features: [] };
  map.addSource("plow-roads", { type: "geojson", data: empty });
  map.addSource("plow-road-events", { type: "geojson", data: empty });
  map.addLayer(
    {
      id: "plow-roads",
      type: "line",
      source: "plow-roads",
      filter: ["<", ["get", "age_h"], HIDE_AFTER_H],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": match("level", ROAD_LEVELS),
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          5,
          1.5,
          10,
          4,
          15,
          8,
        ],
        // Strong at province zoom, faint among the trucks, and fading as 511's report ages.
        "line-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          5,
          ["*", 0.75, FRESHNESS],
          12,
          ["*", 0.6, FRESHNESS],
          15,
          ["*", 0.3, FRESHNESS],
        ],
      },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-road-events",
      type: "circle",
      source: "plow-road-events",
      minzoom: 6,
      paint: {
        "circle-color": match("kind", ROAD_EVENT_KINDS),
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          ["case", ["to-boolean", ["get", "closure"]], 5, 3.5],
          13,
          ["case", ["to-boolean", ["get", "closure"]], 9, 6],
        ],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 7.5, 1],
        "circle-stroke-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          0,
          7.5,
          1,
        ],
      },
    },
    hooks.beforeId,
  );

  function apply() {
    const v = visible && available && enabled ? "visible" : "none";
    map.setLayoutProperty("plow-roads", "visibility", v);
    map.setLayoutProperty("plow-road-events", "visibility", v);
    if (v === "none") close();
  }

  async function load() {
    const rpc = getPlowRpc();
    let unavailable = false;
    const [fc, evFc] = await Promise.all([
      Promise.resolve(
        rpc.roads<{
          type: "FeatureCollection";
          features: { properties: Record<string, unknown> | null }[];
        }>(),
      ).catch((err: unknown) => {
        if (err instanceof Error && err.message.includes("(503)")) {
          unavailable = true;
        }
        return null;
      }),
      Promise.resolve(
        rpc.roadEvents<Parameters<maplibregl.GeoJSONSource["setData"]>[0]>(),
      ).catch(() => null),
    ]);
    if (unavailable) {
      hooks.onUnavailable?.();
      return false;
    }
    if (fc) {
      const now = Date.now();
      for (const f of fc.features) {
        f.properties = {
          ...f.properties,
          age_h: ageHours(f.properties?.updated_at, now),
        };
      }
      (map.getSource("plow-roads") as maplibregl.GeoJSONSource).setData(
        fc as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
      );
    }
    if (evFc) {
      (map.getSource("plow-road-events") as maplibregl.GeoJSONSource).setData(
        evFc,
      );
    }
    if (fc || evFc) {
      available = true;
      apply();
    }
    return true;
  }
  void load().then((more) => {
    if (more) window.setInterval(() => void load(), 5 * 60_000);
  });

  function close() {
    const p = popup;
    popup = null;
    p?.remove();
  }

  function show(at: maplibregl.LngLatLike, report: RemixNode) {
    hooks.beforeOpen();
    close();
    popup = hooks.overlays.popup(
      {
        className: "plow-road-popup",
        maxWidth: "18rem",
        offset: 8,
        focusAfterOpen: false,
      },
      at,
      <div class="plow-road">
        {report}
        <span class="muted">Source: 511 NL, Government of NL</span>
      </div>,
    );
  }

  const covered = (e: maplibregl.MapMouseEvent, layers: string[]) =>
    map.queryRenderedFeatures(e.point, {
      layers: layers.filter((id) => map.getLayer(id)),
    }).length > 0;

  map.on("click", "plow-road-events", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e, ABOVE)) return;
    const kind = ROAD_EVENT_KINDS.find((k) => k.key === p.kind);
    const times = [
      p.starts_at ? `Since ${WHEN.format(Number(p.starts_at))}` : null,
      p.ends_at ? `until ${WHEN.format(Number(p.ends_at))}` : null,
    ].filter(Boolean);
    show(
      e.lngLat,
      <>
        <span class="tag" style={{ background: kind?.color ?? "#475569" }}>
          {p.closure ? "Full closure" : (kind?.label ?? "Event")}
        </span>
        <strong>{String(p.description)}</strong>
        {p.comment && p.comment !== "null" ? (
          <span>{String(p.comment)}</span>
        ) : null}
        {times.length ? <span class="muted">{times.join(" ")}</span> : null}
      </>,
    );
  });

  map.on("click", "plow-roads", (e) => {
    const p = e.features?.[0]?.properties;
    // An event marker on top of the road gets the click instead.
    if (!p || covered(e, [...ABOVE, "plow-road-events"])) return;
    const level = ROAD_LEVELS.find((l) => l.key === p.level);
    let secondary: string[] = [];
    try {
      secondary = JSON.parse(String(p.secondary ?? "[]")) as string[];
    } catch {
      // MapLibre hands arrays back as JSON strings; ignore anything else.
    }
    const details = [
      p.visibility ? `Visibility ${String(p.visibility).toLowerCase()}` : null,
      p.updated_at ? `reported ${ago(Number(p.updated_at))}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    show(
      e.lngLat,
      <>
        <strong>{[p.roadway, p.location].filter(Boolean).join(" · ")}</strong>
        <span
          class="tag"
          style={{
            background: level?.color ?? "#9ca3af",
            color: p.level === "bare" ? "#3b0764" : undefined,
          }}
        >
          {String(p.condition)}
        </span>
        {secondary.length ? <span>{secondary.join(", ")}</span> : null}
        <span class="muted">{details}</span>
        {Number(p.age_h) >= FADE_FROM_H ? (
          <span class="muted">
            This report is getting old; plows may have been by since.
          </span>
        ) : null}
      </>,
    );
  });

  for (const id of ["plow-roads", "plow-road-events"]) {
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
  }

  return {
    close,
    setVisible(on) {
      visible = on;
      apply();
    },
    setEnabled(on) {
      enabled = on;
      apply();
    },
  };
}
