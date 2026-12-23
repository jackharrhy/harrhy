/** St. John's streets coloured by time since a plow passed (or clearing priority), and snow-removal streets. */
import type maplibregl from "maplibre-gl";
import type { RemixNode } from "remix/component";
import {
  PRIORITY_COLORS,
  STREET_AGES,
  STREET_PRIORITIES,
  streetAge,
} from "../plow/streets.ts";
import { ago } from "./plow-ago.ts";
import type { Overlays } from "./plow-overlays.tsx";
import { passesText, removalWhen } from "./plow-streets-text.ts";

const STREETS_CSS = `
.plow-street-popup .maplibregl-popup-content {
  padding: 8px 10px; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
  font: 13px/1.4 system-ui, sans-serif;
}
.plow-street { display: grid; gap: 4px; padding-right: 12px; }
.plow-street .tag { justify-self: start; font-size: 11px; font-weight: 600; color: #fff; padding: 1px 6px; }
.plow-street .muted { color: #5f6b76; font-size: 12px; }
`;

const REMOVAL_COLOR = "#db2777";
const STREETS_MIN_ZOOM = 11;
const RESTATE_MS = 60_000;
const REFRESH_MS = 2 * 60_000;
const REMOVAL_REFRESH_MS = 10 * 60_000;

/** Layers that win a click over a street underneath them. */
const ABOVE = [
  "plow-live",
  "plow-cameras",
  "plow-road-events",
  "plow-roads",
  "plow-removal",
];

interface Notice {
  id: number;
  starts_at: number;
  ends_at: number;
  streets: { features: { properties: Record<string, unknown> }[] };
}

const AGE_COLOR = [
  "match",
  ["coalesce", ["feature-state", "age"], STREET_AGES.length - 1],
  ...STREET_AGES.flatMap((a, i) => [i, a.color]),
  STREET_AGES.at(-1)!.color,
] as unknown as maplibregl.ExpressionSpecification;

const PRIORITY_COLOR = [
  "match",
  ["coalesce", ["get", "priority"], 0],
  ...STREET_PRIORITIES.flatMap((p, i) => [p.key, PRIORITY_COLORS[i]!]),
  "#cbd5e1",
] as unknown as maplibregl.ExpressionSpecification;

const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; still applied.
  }
};
const recall = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const $ = <T,>(id: string) =>
  document.getElementById(id) as unknown as T | null;

export function installStreets(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string; overlays: Overlays },
): { close(): void; setVisible(on: boolean): void } {
  const toggle = $<HTMLInputElement>("plow-streets-toggle");
  const colour = $<HTMLSelectElement>("plow-streets-colour");
  const ageKey = $<HTMLElement>("plow-streets-age-key");
  const priorityKey = $<HTMLElement>("plow-streets-priority-key");
  const removalLegend = $<HTMLElement>("plow-removal-legend");
  const removalToggle = $<HTMLInputElement>("plow-removal-toggle");
  const removalWhenLine = $<HTMLElement>("plow-removal-when");

  if (toggle) toggle.checked = recall("plow:streets") === "on";
  if (colour && recall("plow:streets-colour") === "priority")
    colour.value = "priority";
  if (removalToggle) removalToggle.checked = recall("plow:removal") !== "off";

  const style = document.createElement("style");
  style.textContent = STREETS_CSS;
  document.head.appendChild(style);

  let visible = true;
  let loaded = false;
  let last: Record<string, number> = {};
  let ids: number[] = [];
  let notices: Notice[] = [];
  let popup: maplibregl.Popup | null = null;

  const empty = { type: "FeatureCollection" as const, features: [] };
  map.addSource("plow-streets", {
    type: "geojson",
    data: empty,
    promoteId: "id",
  });
  map.addSource("plow-removal", { type: "geojson", data: empty });
  map.addLayer(
    {
      id: "plow-streets",
      type: "line",
      source: "plow-streets",
      minzoom: STREETS_MIN_ZOOM,
      layout: {
        "line-cap": "round",
        "line-join": "round",
        visibility: "none",
      },
      paint: {
        "line-color": AGE_COLOR,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          11,
          ["case", ["==", ["get", "priority"], 1], 1.6, 0.8],
          16,
          ["case", ["==", ["get", "priority"], 1], 6, 4],
        ],
        // Fades in past the city view; stale streets sit back.
        "line-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          STREETS_MIN_ZOOM,
          0,
          STREETS_MIN_ZOOM + 0.5,
          [
            "match",
            ["coalesce", ["feature-state", "age"], -1],
            4,
            0.6,
            5,
            0.4,
            -1,
            0.4,
            0.85,
          ],
        ],
      },
    },
    hooks.beforeId,
  );
  // Thin lines are hard to tap; a wide invisible copy takes the clicks.
  map.addLayer(
    {
      id: "plow-streets-hit",
      type: "line",
      source: "plow-streets",
      minzoom: STREETS_MIN_ZOOM,
      layout: { visibility: "none" },
      paint: { "line-color": "#000", "line-opacity": 0, "line-width": 14 },
    },
    hooks.beforeId,
  );
  map.addLayer(
    {
      id: "plow-removal",
      type: "line",
      source: "plow-removal",
      layout: { "line-cap": "round", visibility: "none" },
      paint: {
        "line-color": REMOVAL_COLOR,
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 16, 7],
        "line-dasharray": [1.5, 1],
      },
    },
    hooks.beforeId,
  );

  const streetsOn = () => visible && (toggle?.checked ?? false);
  const removalOn = () =>
    visible && notices.length > 0 && (removalToggle?.checked ?? true);

  function restate() {
    if (!loaded) return;
    const now = Date.now();
    for (const id of ids)
      map.setFeatureState(
        { source: "plow-streets", id },
        { age: streetAge(last[String(id)], now) },
      );
  }

  async function loadPasses() {
    try {
      const res = await fetch("/api/streets/passes");
      if (!res.ok) return;
      last = ((await res.json()) as { last: Record<string, number> }).last;
      restate();
    } catch {
      // Passes are an extra; the map works without them.
    }
  }

  async function loadStreets() {
    if (loaded) return;
    try {
      const res = await fetch("/api/streets");
      if (!res.ok) return;
      const fc = (await res.json()) as {
        features: { id: number }[];
      };
      ids = fc.features.map((f) => f.id);
      (map.getSource("plow-streets") as maplibregl.GeoJSONSource).setData(
        fc as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
      );
      loaded = true;
      await loadPasses();
    } catch {
      // Try again next time the layer is switched on.
    }
  }

  async function loadRemoval() {
    try {
      const res = await fetch("/api/snow-removal");
      if (!res.ok) return;
      notices = ((await res.json()) as { notices: Notice[] }).notices;
      (map.getSource("plow-removal") as maplibregl.GeoJSONSource).setData({
        type: "FeatureCollection",
        features: notices.flatMap((n) =>
          n.streets.features.map((f) => ({
            ...f,
            properties: {
              ...f.properties,
              starts_at: n.starts_at,
              ends_at: n.ends_at,
            },
          })),
        ),
      } as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
      apply();
    } catch {
      // Snow removal is an extra.
    }
  }

  function apply() {
    const on = streetsOn();
    const byAge = colour?.value !== "priority";
    if (colour) colour.hidden = !on;
    if (ageKey) ageKey.hidden = !on || !byAge;
    if (priorityKey) priorityKey.hidden = !on || byAge;
    for (const id of ["plow-streets", "plow-streets-hit"])
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    map.setPaintProperty(
      "plow-streets",
      "line-color",
      byAge ? AGE_COLOR : PRIORITY_COLOR,
    );
    if (on) void loadStreets();

    if (removalLegend) removalLegend.hidden = notices.length === 0;
    if (removalWhenLine) {
      const n = notices[0];
      const streets = notices.reduce(
        (sum, x) => sum + x.streets.features.length,
        0,
      );
      removalWhenLine.textContent = n
        ? `${streets} ${streets === 1 ? "street" : "streets"}, ${removalWhen(n.starts_at, n.ends_at)}.`
        : "";
    }
    map.setLayoutProperty(
      "plow-removal",
      "visibility",
      removalOn() ? "visible" : "none",
    );
    if (!on && !removalOn()) close();
  }

  void loadRemoval();
  window.setInterval(() => void loadRemoval(), REMOVAL_REFRESH_MS);
  window.setInterval(() => {
    if (streetsOn() && !document.hidden) void loadPasses();
  }, REFRESH_MS);
  window.setInterval(restate, RESTATE_MS);

  toggle?.addEventListener("change", () => {
    remember("plow:streets", toggle.checked ? "on" : "off");
    apply();
  });
  colour?.addEventListener("change", () => {
    remember("plow:streets-colour", colour.value);
    apply();
  });
  removalToggle?.addEventListener("change", () => {
    remember("plow:removal", removalToggle.checked ? "on" : "off");
    apply();
  });

  function close() {
    const p = popup;
    popup = null;
    p?.remove();
  }

  const covered = (e: maplibregl.MapMouseEvent, layers: string[]) =>
    map.queryRenderedFeatures(e.point, {
      layers: layers.filter((id) => map.getLayer(id)),
    }).length > 0;

  function show(at: maplibregl.LngLatLike, body: RemixNode) {
    hooks.beforeOpen();
    close();
    popup = hooks.overlays.popup(
      {
        className: "plow-street-popup",
        maxWidth: "18rem",
        offset: 8,
        focusAfterOpen: false,
      },
      at,
      body,
    );
    return popup;
  }

  map.on("click", "plow-streets-hit", (e) => {
    const f = e.features?.[0];
    const p = f?.properties;
    if (!p || covered(e, ABOVE)) return;
    const id = Number(p.id);
    const priority = STREET_PRIORITIES.find((x) => x.key === p.priority);
    const lastAt = last[String(id)];
    const between = [p.from, p.to].filter((s) => s && s !== "null");
    const at = e.lngLat;
    const render = (count: string | null) => (
      <div class="plow-street">
        <strong>{String(p.name)}</strong>
        {between.length === 2 ? (
          <span class="muted">{`${between[0]} to ${between[1]}`}</span>
        ) : null}
        {priority ? (
          <span
            class="tag"
            style={{
              background: PRIORITY_COLORS[priority.key - 1],
              color: priority.key >= 3 ? "#134e4a" : undefined,
            }}
          >
            {`${priority.label}: ${priority.detail.toLowerCase()}`}
          </span>
        ) : (
          <span class="muted">Not cleared by the city.</span>
        )}
        <span>
          {lastAt
            ? `A plow last passed ${ago(lastAt)}.`
            : "No plow pass recorded in the past week."}
        </span>
        {count ? <span class="muted">{count}</span> : null}
        <span class="muted">
          From the City of St. John's plow GPS. A plow driving by counts, blade
          down or not.
        </span>
      </div>
    );
    const opened = show(at, render(null));
    // The week's count arrives a moment later; redraw if the popup is still open.
    void fetch(`/api/streets/${id}/passes`)
      .then((r) => (r.ok ? (r.json() as Promise<{ passes: number[] }>) : null))
      .then((h) => {
        if (h && popup === opened)
          show(at, render(passesText(h.passes.length)));
      })
      .catch(() => undefined);
  });

  map.on("click", "plow-removal", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e, ["plow-live", "plow-cameras"])) return;
    const between = [p.from, p.to].filter((s) => s && s !== "null");
    show(
      e.lngLat,
      <div class="plow-street">
        <span class="tag" style={{ background: REMOVAL_COLOR }}>
          Snow removal: move your car
        </span>
        <strong>{String(p.name)}</strong>
        {between.length === 2 ? (
          <span class="muted">{`${between[0]} to ${between[1]}`}</span>
        ) : null}
        <span>{removalWhen(Number(p.starts_at), Number(p.ends_at))}</span>
        <span class="muted">
          Cars left on the street are ticketed and towed. Source: City of St.
          John's.
        </span>
      </div>,
    );
  });

  for (const id of ["plow-streets-hit", "plow-removal"]) {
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
  };
}
