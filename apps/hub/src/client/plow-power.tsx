/** Newfoundland Power outages: areas without power, outage points, and restored areas fading out. */
import type maplibregl from "maplibre-gl";
import type { RemixNode } from "remix/component";
import { POWER_BACK, POWER_OUT } from "../plow/power.ts";
import { ago } from "./plow-ago.ts";
import type { Overlays } from "./plow-overlays.tsx";
import { duration, powerSummary } from "./plow-power-text.ts";

const POWER_CSS = `
.plow-power-popup .maplibregl-popup-content {
  padding: 8px 10px; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  font: 13px/1.4 system-ui, sans-serif;
}
.plow-power { display: grid; gap: 4px; padding-right: 12px; }
.plow-power .tag { justify-self: start; font-size: 11px; font-weight: 600; color: #fff; padding: 1px 6px; }
.plow-power .muted { color: #5f6b76; font-size: 12px; }
.plow-power ul { margin: 0; padding-left: 16px; font-size: 12px; }
`;

const REFRESH_MS = 2 * 60_000;
/** The outage map is checked every two minutes; much older and say so. */
const STALE_MS = 15 * 60_000;

const ABOVE = [
  "plow-live",
  "plow-buses",
  "plow-cameras",
  "plow-road-events",
  "plow-roads",
  "plow-removal",
  "plow-streets-hit",
];

const UNTIL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

interface Outage {
  id: number;
  kind: string;
  started_at: number;
  customers: number;
  cause: string | null;
  areas: string | null;
  restore_at: number | null;
  crew: string | null;
  remarks: string | null;
  lng: number;
  lat: number;
}

interface Snapshot {
  checked_at: number | null;
  customers_out: number;
  outages: Outage[];
  areas: { type: "FeatureCollection"; features: unknown[] };
}

const has = (v: unknown) =>
  v !== null && v !== undefined && v !== "null" && v !== "";

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

export function installPower(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string; overlays: Overlays },
): { close(): void; setVisible(on: boolean): void; show(): void } {
  const toggle = $<HTMLInputElement>("plow-power-toggle");
  const summary = $<HTMLElement>("plow-power-now");
  try {
    if (toggle && localStorage.getItem("plow:power") === "off")
      toggle.checked = false;
  } catch {
    // Storage blocked; default on.
  }
  const style = document.createElement("style");
  style.textContent = POWER_CSS;
  document.head.appendChild(style);

  let visible = true;
  let shown: Outage[] = [];
  let popup: maplibregl.Popup | null = null;
  const empty = { type: "FeatureCollection" as const, features: [] };
  map.addSource("plow-power-areas", { type: "geojson", data: empty });
  map.addSource("plow-power-outages", { type: "geojson", data: empty });
  const out = ["get", "out"] as unknown as maplibregl.ExpressionSpecification;
  map.addLayer(
    {
      id: "plow-power-fill",
      type: "fill",
      source: "plow-power-areas",
      paint: {
        "fill-color": ["case", out, POWER_OUT, POWER_BACK],
        "fill-opacity": ["case", out, 0.28, 0.08],
      },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-power-line",
      type: "line",
      source: "plow-power-areas",
      paint: {
        "line-color": ["case", out, POWER_OUT, POWER_BACK],
        "line-width": ["case", out, 1.5, 1],
        "line-opacity": ["case", out, 0.8, 0.4],
        "line-dasharray": ["literal", [2, 1.5]],
      },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-power-points",
      type: "circle",
      source: "plow-power-outages",
      minzoom: 9,
      paint: {
        "circle-color": POWER_OUT,
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["get", "customers"],
          1,
          4,
          100,
          7,
          1000,
          12,
        ],
        "circle-stroke-color": "#facc15",
        "circle-stroke-width": 2,
      },
    },
    hooks.beforeId,
  );

  function apply() {
    const on = visible && (toggle?.checked ?? true);
    for (const id of [
      "plow-power-fill",
      "plow-power-line",
      "plow-power-points",
    ])
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    if (!on) close();
  }

  function render(s: Snapshot) {
    (map.getSource("plow-power-areas") as maplibregl.GeoJSONSource).setData(
      s.areas as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
    const now = Date.now();
    const current = s.outages.filter((o) => o.started_at <= now);
    shown = current;
    (map.getSource("plow-power-outages") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: current.map((o) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [o.lng, o.lat] },
        properties: { ...o },
      })),
    });
    if (summary) {
      const stale = !s.checked_at || now - s.checked_at > STALE_MS;
      summary.textContent = stale
        ? s.checked_at
          ? `Outage map last checked ${ago(s.checked_at)}.`
          : "Outage map not checked yet."
        : powerSummary(s.customers_out, current.length);
    }
  }

  async function load() {
    try {
      const res = await fetch("/api/power");
      if (res.ok) render((await res.json()) as Snapshot);
    } catch {
      // Outages are an extra; the map works without them.
    }
  }
  void load();
  window.setInterval(() => {
    if (!document.hidden) void load();
  }, REFRESH_MS);

  toggle?.addEventListener("change", () => {
    try {
      localStorage.setItem("plow:power", toggle.checked ? "on" : "off");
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

  function show(at: maplibregl.LngLatLike, body: RemixNode) {
    hooks.beforeOpen();
    close();
    popup = hooks.overlays.popup(
      {
        className: "plow-power-popup",
        maxWidth: "20rem",
        offset: 8,
        focusAfterOpen: false,
      },
      at,
      <div class="plow-power">
        {body}
        <span class="muted">Source: Newfoundland Power</span>
      </div>,
    );
    return popup;
  }

  const covered = (e: maplibregl.MapMouseEvent, layers: string[]) =>
    map.queryRenderedFeatures(e.point, {
      layers: layers.filter((id) => map.getLayer(id)),
    }).length > 0;

  map.on("click", "plow-power-points", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e, ABOVE)) return;
    const planned = p.kind === "planned";
    show(
      e.lngLat,
      <>
        <span class="tag" style={{ background: POWER_OUT }}>
          {planned ? "Planned outage" : "Power outage"}
        </span>
        <strong>
          {`${Number(p.customers).toLocaleString("en-CA")} ${Number(p.customers) === 1 ? "customer" : "customers"}`}
        </strong>
        {has(p.areas) ? (
          <span>{String(p.areas).split(",").join(", ")}</span>
        ) : null}
        <span>
          {`Out for ${duration(Date.now() - Number(p.started_at))}, since ${UNTIL.format(Number(p.started_at))}`}
        </span>
        {has(p.restore_at) ? (
          <span>{`${planned ? "Ends" : "Estimated back on"} ${UNTIL.format(Number(p.restore_at))}`}</span>
        ) : null}
        {has(p.cause) ? <span class="muted">{`Cause: ${p.cause}`}</span> : null}
        {has(p.crew) ? (
          <span class="muted">{`Crew: ${String(p.crew).toLowerCase()}`}</span>
        ) : null}
        {has(p.remarks) ? <span class="muted">{String(p.remarks)}</span> : null}
      </>,
    );
  });

  map.on("click", "plow-power-fill", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e, [...ABOVE, "plow-power-points"])) return;
    const key = String(p.key);
    const isOut = p.out === true || p.out === "true";
    const at = e.lngLat;
    const started = Number(p.started_at);
    const ended = Number(p.ended_at);
    const now = isOut
      ? `No power for ${duration(Date.now() - started)}, since ${UNTIL.format(started)}.`
      : `Power back ${ago(ended)}, after ${duration(ended - started)}.`;
    const body = (
      past: { started_at: number; ended_at: number | null }[] | null,
    ) => (
      <>
        <strong>{isOut ? "Without power" : "Power restored"}</strong>
        <span>{now}</span>
        {past && past.length > 1 ? (
          <>
            <span class="muted">Earlier outages here this year:</span>
            <ul>
              {past.slice(1, 6).map((o) => (
                <li>
                  {`${DATE.format(o.started_at)}, ${o.ended_at ? duration(o.ended_at - o.started_at) : "ongoing"}`}
                </li>
              ))}
            </ul>
          </>
        ) : past ? (
          <span class="muted">No other outages recorded here this year.</span>
        ) : null}
      </>
    );
    const opened = show(at, body(null));
    void fetch(`/api/power/areas/${key}`)
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{
              outages: { started_at: number; ended_at: number | null }[];
            }>)
          : null,
      )
      .then((h) => {
        if (h && popup === opened) show(at, body(h.outages));
      })
      .catch(() => undefined);
  });

  for (const id of ["plow-power-points", "plow-power-fill"]) {
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
  }

  apply();
  return {
    close,
    setVisible(on) {
      visible = on;
      apply();
    },
    show() {
      if (toggle && !toggle.checked) {
        toggle.checked = true;
        toggle.dispatchEvent(new Event("change"));
      }
      if (!shown.length) return;
      const lngs = shown.map((o) => o.lng);
      const lats = shown.map((o) => o.lat);
      map.fitBounds(
        [
          [Math.min(...lngs), Math.min(...lats)],
          [Math.max(...lngs), Math.max(...lats)],
        ],
        { padding: 80, maxZoom: 14 },
      );
    },
  };
}
