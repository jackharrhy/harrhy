/** Metrobus: route outlines and live buses, ringed when running late. Off by default. */
import type maplibregl from "maplibre-gl";
import { BUS_LATE } from "../plow/transit.ts";
import { ago } from "./plow-ago.ts";
import type { Overlays } from "./plow-overlays.tsx";
import { busSummary, busTiming, LATE_MINUTES } from "./plow-transit-text.ts";

const TRANSIT_CSS = `
.plow-bus-popup .maplibregl-popup-content {
  padding: 8px 10px; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  font: 13px/1.4 system-ui, sans-serif;
}
.plow-bus { display: grid; gap: 4px; padding-right: 12px; }
.plow-bus .tag { justify-self: start; font-size: 11px; font-weight: 600; padding: 1px 6px; }
.plow-bus .muted { color: #5f6b76; font-size: 12px; }
`;

const BUS_DEFAULT = "#334155";
const REFRESH_MS = 20_000;
const LABEL_FONT = ["Noto Sans Regular"];

const ABOVE = ["plow-live", "plow-cameras", "plow-road-events"];

interface Bus {
  id: string;
  route: string | null;
  lng: number;
  lat: number;
  heading: number | null;
  at: number;
  next_stop: string | null;
  headsign: string | null;
  status: string;
  mins_off: number | null;
}

interface Route {
  properties: {
    id: string;
    short_name: string;
    long_name: string;
    color: string | null;
    url: string | null;
  };
}

/** Dark text on light route colours, white on dark. */
function ink(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const lum =
    (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) /
    255;
  return lum > 0.6 ? "#0b1220" : "#ffffff";
}

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

export function installTransit(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string; overlays: Overlays },
): { close(): void; setVisible(on: boolean): void } {
  const toggle = $<HTMLInputElement>("plow-transit-toggle");
  const summary = $<HTMLElement>("plow-transit-now");
  try {
    if (toggle && localStorage.getItem("plow:transit") === "on")
      toggle.checked = true;
  } catch {
    // Storage blocked; default off.
  }
  const style = document.createElement("style");
  style.textContent = TRANSIT_CSS;
  document.head.appendChild(style);

  let visible = true;
  let popup: maplibregl.Popup | null = null;
  let timer: number | null = null;
  let routesLoaded = false;
  const routeInfo = new Map<string, Route["properties"]>();
  const empty = { type: "FeatureCollection" as const, features: [] };
  map.addSource("plow-bus-routes", { type: "geojson", data: empty });
  map.addSource("plow-buses", { type: "geojson", data: empty });
  const routeColor = [
    "coalesce",
    ["get", "color"],
    BUS_DEFAULT,
  ] as unknown as maplibregl.ExpressionSpecification;
  map.addLayer(
    {
      id: "plow-bus-routes",
      type: "line",
      source: "plow-bus-routes",
      minzoom: 10,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": routeColor,
        "line-width": 1.5,
        "line-opacity": 0.2,
      },
    },
    hooks.beforeId,
  );
  const late = [
    "all",
    ["==", ["get", "status"], "late"],
    [">=", ["coalesce", ["get", "mins_off"], 0], LATE_MINUTES],
  ] as unknown as maplibregl.ExpressionSpecification;
  map.addLayer(
    {
      id: "plow-buses",
      type: "circle",
      source: "plow-buses",
      paint: {
        "circle-color": routeColor,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 5, 14, 9],
        "circle-stroke-color": ["case", late, BUS_LATE, "#0b1220"],
        "circle-stroke-width": ["case", late, 3, 1],
      },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-bus-labels",
      type: "symbol",
      source: "plow-buses",
      minzoom: 12,
      layout: {
        "text-field": ["coalesce", ["get", "short_name"], ""],
        "text-font": LABEL_FONT,
        "text-size": 10,
        "text-allow-overlap": true,
      },
      paint: { "text-color": ["get", "ink"] },
    },
    hooks.beforeId,
  );

  const on = () => visible && (toggle?.checked ?? false);

  function render(buses: Bus[]) {
    (map.getSource("plow-buses") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: buses.map((b) => {
        const r = b.route ? routeInfo.get(b.route) : undefined;
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: [b.lng, b.lat] },
          properties: {
            ...b,
            short_name: r?.short_name ?? b.route,
            color: r?.color ?? null,
            ink: ink(r?.color ?? BUS_DEFAULT),
          },
        };
      }),
    });
    if (summary) summary.textContent = busSummary(buses);
  }

  async function loadRoutes() {
    if (routesLoaded) return;
    try {
      const res = await fetch("/api/transit/routes");
      if (!res.ok) return;
      const data = (await res.json()) as { features: Route[] };
      for (const f of data.features)
        routeInfo.set(f.properties.id, f.properties);
      (map.getSource("plow-bus-routes") as maplibregl.GeoJSONSource).setData(
        data as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
      );
      routesLoaded = true;
    } catch {
      // Buses still show without their routes.
    }
  }

  async function load() {
    try {
      await loadRoutes();
      const res = await fetch("/api/transit");
      if (res.ok) render(((await res.json()) as { buses: Bus[] }).buses);
    } catch {
      // Try again next tick.
    }
  }

  function apply() {
    const shown = on();
    for (const id of ["plow-bus-routes", "plow-buses", "plow-bus-labels"])
      map.setLayoutProperty(id, "visibility", shown ? "visible" : "none");
    if (summary) summary.hidden = !shown;
    // Polls only while the layer is on: most visitors never turn it on.
    if (shown && timer === null) {
      void load();
      timer = window.setInterval(() => {
        if (!document.hidden) void load();
      }, REFRESH_MS);
    } else if (!shown && timer !== null) {
      window.clearInterval(timer);
      timer = null;
      close();
    }
  }

  toggle?.addEventListener("change", () => {
    try {
      localStorage.setItem("plow:transit", toggle.checked ? "on" : "off");
    } catch {
      // Not remembered; still applied.
    }
    apply();
  });

  function close() {
    const p = popup;
    popup = null;
    p?.remove();
  }

  map.on("click", "plow-buses", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p) return;
    if (
      map.queryRenderedFeatures(e.point, {
        layers: ABOVE.filter((id) => map.getLayer(id)),
      }).length
    )
      return;
    const r = p.route ? routeInfo.get(String(p.route)) : undefined;
    const timing = busTiming(
      String(p.status),
      p.mins_off === null || p.mins_off === "null" ? null : Number(p.mins_off),
    );
    hooks.beforeOpen();
    close();
    popup = hooks.overlays.popup(
      {
        className: "plow-bus-popup",
        maxWidth: "18rem",
        offset: 10,
        focusAfterOpen: false,
      },
      e.lngLat,
      <div class="plow-bus">
        <span
          class="tag"
          style={{
            background: r?.color ?? BUS_DEFAULT,
            color: ink(r?.color ?? BUS_DEFAULT),
          }}
        >{`Route ${r?.short_name ?? p.route ?? "?"}`}</span>
        <strong>{r?.long_name || String(p.headsign ?? "Metrobus")}</strong>
        {p.headsign && p.headsign !== "null" ? (
          <span>{`To ${p.headsign}`}</span>
        ) : null}
        {timing ? (
          <span
            style={{
              color: String(p.status) === "late" ? BUS_LATE : undefined,
            }}
          >
            {timing}
          </span>
        ) : null}
        {p.next_stop && p.next_stop !== "null" ? (
          <span>{`Next stop: ${p.next_stop}`}</span>
        ) : null}
        <span class="muted">{`Bus ${p.id}, ${ago(Number(p.at))}. Source: Metrobus Transit`}</span>
      </div>,
    );
  });
  map.on(
    "mouseenter",
    "plow-buses",
    () => (map.getCanvas().style.cursor = "pointer"),
  );
  map.on("mouseleave", "plow-buses", () => (map.getCanvas().style.cursor = ""));

  apply();
  return {
    close,
    setVisible(v) {
      visible = v;
      apply();
    },
  };
}
