/** 511 NL winter road conditions and road events on the map. */
import maplibregl from "maplibre-gl";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../plow/roads.ts";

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

function line(text: string, className?: string): HTMLElement {
  const node = document.createElement(
    className === "title" ? "strong" : "span",
  );
  node.textContent = text;
  if (className && className !== "title") node.className = className;
  return node;
}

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

const CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  hour: "numeric",
  minute: "2-digit",
});
const DAY_CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/St_Johns" });

/** "2 hrs ago (10:30 p.m.)", with the weekday once it isn't today. */
function ago(ms: number): string {
  const mins = Math.max(1, Math.round((Date.now() - ms) / 60_000));
  const hours = Math.round(mins / 60);
  const rel =
    mins < 60
      ? `${mins} min ago`
      : hours < 48
        ? `${hours} ${hours === 1 ? "hr" : "hrs"} ago`
        : `${Math.round(hours / 24)} days ago`;
  const sameDay = DAY.format(ms) === DAY.format(Date.now());
  const at =
    hours >= 168 ? WHEN.format(ms) : (sameDay ? CLOCK : DAY_CLOCK).format(ms);
  return `${rel} (${at})`;
}

/** Layers that must win a click over a road underneath them. */
const ABOVE = ["plow-live", "plow-cameras"];

export function installRoads(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; beforeId: string },
): { close(): void; setVisible(on: boolean): void } {
  let popup: maplibregl.Popup | null = null;
  let visible = true;
  let available = false;
  const legend = document.getElementById("plow-roads-legend");
  const toggle = document.getElementById(
    "plow-roads-toggle",
  ) as HTMLInputElement | null;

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
        // Strong when looking at the province, faint once you're down among the trucks.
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
    const v =
      visible && available && (toggle?.checked ?? true) ? "visible" : "none";
    map.setLayoutProperty("plow-roads", "visibility", v);
    map.setLayoutProperty("plow-road-events", "visibility", v);
    if (v === "none") close();
  }

  async function load() {
    try {
      const [roads, events] = await Promise.all([
        fetch("/api/roads"),
        fetch("/api/road-events"),
      ]);
      // 503: this server has no 511 key. Hide the legend and stop asking.
      if (roads.status === 503) {
        if (legend) legend.hidden = true;
        return false;
      }
      if (roads.ok) {
        const fc = (await roads.json()) as {
          type: "FeatureCollection";
          features: { properties: Record<string, unknown> | null }[];
        };
        const now = Date.now();
        for (const f of fc.features) {
          const at = Number(f.properties?.updated_at);
          f.properties = {
            ...f.properties,
            age_h: Number.isFinite(at) && at > 0 ? (now - at) / 3_600_000 : 99,
          };
        }
        (map.getSource("plow-roads") as maplibregl.GeoJSONSource).setData(
          fc as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
        );
      }
      if (events.ok)
        (map.getSource("plow-road-events") as maplibregl.GeoJSONSource).setData(
          await events.json(),
        );
      available = true;
      apply();
    } catch {
      // Road conditions are an extra; the map works without them.
    }
    return true;
  }
  void load().then((more) => {
    if (more) window.setInterval(() => void load(), 5 * 60_000);
  });

  try {
    if (toggle && localStorage.getItem("plow:roads") === "off")
      toggle.checked = false;
  } catch {
    // Storage blocked; default on.
  }
  toggle?.addEventListener("change", () => {
    try {
      localStorage.setItem("plow:roads", toggle.checked ? "on" : "off");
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

  function show(at: maplibregl.LngLatLike, ...nodes: HTMLElement[]) {
    hooks.beforeOpen();
    close();
    const root = document.createElement("div");
    root.className = "plow-road";
    for (const node of nodes) root.appendChild(node);
    root.appendChild(line("Source: 511 NL, Government of NL", "muted"));
    popup = new maplibregl.Popup({
      className: "plow-road-popup",
      maxWidth: "18rem",
      offset: 8,
      focusAfterOpen: false,
    })
      .setLngLat(at)
      .setDOMContent(root)
      .addTo(map);
  }

  const covered = (e: maplibregl.MapMouseEvent) =>
    map.queryRenderedFeatures(e.point, {
      layers: ABOVE.filter((id) => map.getLayer(id)),
    }).length > 0;

  map.on("click", "plow-road-events", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e)) return;
    const kind = ROAD_EVENT_KINDS.find((k) => k.key === p.kind);
    const tag = line(
      p.closure ? "Full closure" : (kind?.label ?? "Event"),
      "tag",
    );
    tag.style.background = kind?.color ?? "#475569";
    const nodes = [tag, line(String(p.description), "title")];
    if (p.comment && p.comment !== "null") nodes.push(line(String(p.comment)));
    const times = [
      p.starts_at ? `Since ${WHEN.format(Number(p.starts_at))}` : null,
      p.ends_at ? `until ${WHEN.format(Number(p.ends_at))}` : null,
    ].filter(Boolean);
    if (times.length) nodes.push(line(times.join(" "), "muted"));
    show(e.lngLat, ...nodes);
  });

  map.on("click", "plow-roads", (e) => {
    const p = e.features?.[0]?.properties;
    if (!p || covered(e)) return;
    // An event marker on top of the road gets the click instead.
    if (
      map.queryRenderedFeatures(e.point, { layers: ["plow-road-events"] })
        .length
    )
      return;
    const level = ROAD_LEVELS.find((l) => l.key === p.level);
    const tag = line(String(p.condition), "tag");
    tag.style.background = level?.color ?? "#9ca3af";
    if (p.level === "bare") tag.style.color = "#3b0764";
    let secondary: string[] = [];
    try {
      secondary = JSON.parse(String(p.secondary ?? "[]")) as string[];
    } catch {
      // MapLibre hands arrays back as JSON strings; ignore anything else.
    }
    const nodes = [
      line([p.roadway, p.location].filter(Boolean).join(" · "), "title"),
      tag,
    ];
    if (secondary.length) nodes.push(line(secondary.join(", ")));
    nodes.push(
      line(
        [
          p.visibility
            ? `Visibility ${String(p.visibility).toLowerCase()}`
            : null,
          p.updated_at ? `reported ${ago(Number(p.updated_at))}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        "muted",
      ),
    );
    if (Number(p.age_h) >= FADE_FROM_H)
      nodes.push(
        line(
          "This report is getting old; plows may have been by since.",
          "muted",
        ),
      );
    show(e.lngLat, ...nodes);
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
  };
}
