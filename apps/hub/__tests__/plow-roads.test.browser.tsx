import * as assert from "remix/assert";
import { describe, it, type TestContext } from "remix/test";
import type * as maplibregl from "maplibre-gl";
import { createOverlayRoot } from "../src/client/plow/overlay-root.tsx";
import type { Overlays } from "../src/client/plow/overlays.tsx";
import { installRoads } from "../src/client/plow/roads.tsx";

type Handler = (e: unknown) => void;

function setup(t: TestContext, api: (url: string) => Response) {
  t.mock.method(window, "fetch", async (input: RequestInfo | URL) =>
    api(String(input)),
  );
  const legend = document.createElement("div");
  legend.id = "plow-roads-legend";
  const layer = document.createElement("div");
  document.body.appendChild(legend);
  document.body.appendChild(layer);
  const handlers = new Map<string, Handler>();
  const data = new Map<string, unknown>();
  const visibility = new Map<string, string>();
  let covering: string[] = [];
  const map = {
    addSource: (id: string) => data.set(id, null),
    addLayer() {},
    getLayer: () => true,
    getSource: (id: string) => ({ setData: (d: unknown) => data.set(id, d) }),
    setLayoutProperty: (id: string, _: string, v: string) =>
      visibility.set(id, v),
    on: (event: string, layerId: string, fn: Handler) =>
      handlers.set(`${event}:${layerId}`, fn),
    queryRenderedFeatures: (_: unknown, { layers }: { layers: string[] }) =>
      layers.filter((id) => covering.includes(id)),
    getCanvas: () => document.createElement("canvas"),
  } as unknown as maplibregl.Map;
  const popups: HTMLElement[] = [];
  const root = createOverlayRoot(layer);
  const overlays: Overlays = {
    setLayer: root.setLayer,
    popup(_options, _at, content) {
      const container = document.createElement("div");
      popups.push(container);
      const unmount = root.portal(container, content);
      return { remove: unmount } as unknown as maplibregl.Popup;
    },
  };
  let menusClosed = 0;
  installRoads(map, {
    beforeOpen: () => menusClosed++,
    beforeId: "plow-live",
    overlays,
  });
  t.after(() => {
    legend.remove();
    layer.remove();
  });
  return {
    data,
    visibility,
    legend,
    popups,
    menusClosed: () => menusClosed,
    cover: (ids: string[]) => (covering = ids),
    click: (layerId: string, properties: Record<string, unknown>) =>
      handlers.get(`click:${layerId}`)!({
        point: { x: 0, y: 0 },
        lngLat: { lng: -53, lat: 47.5 },
        features: [{ properties }],
      }),
  };
}

const HOUR = 3_600_000;
// MapLibre hands feature properties back flattened: arrays arrive as JSON strings.
const road = (updatedAt: number) => ({
  roadway: "HWY-60",
  location: "Topsail to Holyrood",
  condition: "Partly Covered Snow",
  level: "partly",
  secondary: JSON.stringify(["Icy Patches", "Drifting"]),
  visibility: "Poor",
  updated_at: updatedAt,
  age_h: (Date.now() - updatedAt) / HOUR,
});

describe("511 road layers", () => {
  it("age each report as it loads", async (t) => {
    const now = Date.now();
    const s = setup(t, (url) =>
      url === "/api/roads"
        ? Response.json({
            type: "FeatureCollection",
            features: [
              { properties: { id: 1, updated_at: now - 2 * HOUR } },
              { properties: { id: 2, updated_at: null } },
            ],
          })
        : Response.json({ type: "FeatureCollection", features: [] }),
    );
    const roads = await t.waitFor(() => {
      const fc = s.data.get("plow-roads") as {
        features: { properties: { age_h: number } }[];
      };
      assert.ok(fc);
      return fc;
    });
    const [fresh, unknown] = roads.features.map((f) => f.properties.age_h);
    assert.ok(Math.abs(fresh! - 2) < 0.01);
    assert.equal(
      unknown,
      99,
      "a report without a time is treated as long stale",
    );
    assert.equal(s.visibility.get("plow-roads"), "visible");
  });

  it("drop the legend when the server has no 511 key", async (t) => {
    const s = setup(t, () => new Response("{}", { status: 503 }));
    await t.waitFor(() => assert.equal(s.legend.hidden, true));
    assert.equal(s.visibility.get("plow-roads"), undefined, "never shown");
  });

  it("describe a clicked road, warn when its report is old, and yield to markers on top", async (t) => {
    const s = setup(t, () => new Response("{}", { status: 503 }));
    s.click("plow-roads", road(Date.now() - 5 * HOUR));
    const [old] = s.popups;
    assert.match(old!.textContent!, /HWY-60 · Topsail to Holyrood/);
    assert.match(old!.textContent!, /Icy Patches, Drifting/);
    assert.match(old!.textContent!, /Visibility poor · reported 5 hrs ago \(/);
    assert.match(old!.textContent!, /getting old/);
    assert.equal(s.menusClosed(), 1);

    s.click("plow-roads", road(Date.now() - 20 * 60_000));
    assert.equal(old!.textContent, "", "one road popup at a time");
    assert.match(s.popups[1]!.textContent!, /reported 20 min ago/);
    assert.doesNotMatch(s.popups[1]!.textContent!, /getting old/);

    s.click("plow-road-events", {
      kind: "incident",
      closure: true,
      description: "Route 1 closed at Whitbourne",
      comment: "null",
      starts_at: Date.UTC(2026, 11, 22, 14, 0),
    });
    assert.match(
      s.popups[2]!.textContent!,
      /^Full closureRoute 1 closed at Whitbourne/,
    );
    assert.doesNotMatch(
      s.popups[2]!.textContent!,
      /null/,
      "MapLibre's stringified null isn't shown",
    );

    s.cover(["plow-live"]);
    s.click("plow-roads", road(Date.now()));
    s.click("plow-road-events", { kind: "roadwork", description: "Paving" });
    assert.equal(s.popups.length, 3, "a truck on top gets the click instead");
  });
});
