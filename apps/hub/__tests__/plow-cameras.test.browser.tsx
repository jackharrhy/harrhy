import * as assert from "remix/assert";
import type { RemixNode } from "remix/component";
import { render, type RenderResult } from "remix/component/test";
import { describe, it, type TestContext } from "remix/test";
import type maplibregl from "maplibre-gl";
import { installCameras } from "../src/client/plow-cameras.tsx";
import type { Overlays } from "../src/client/plow-overlays.tsx";

const STORE_KEY = "plow:camera-windows";
const CENTER = { lng: -52.8, lat: 47.5 };
/** Pixels per degree at zoom 10 for the fake map's flat projection. */
const PX = 2_000;

type Handler = (payload?: unknown) => void;

/** Just enough of a MapLibre map: a flat projection, events, sources and feature state. */
function fakeMap(container: HTMLElement) {
  let zoom = 10;
  const scale = () => PX * 2 ** (zoom - 10);
  const handlers = new Map<string, Set<Handler>>();
  const featureState = new Map<string, unknown>();
  const canvas = document.createElement("canvas");
  const on = (event: string, layerOrFn: string | Handler, fn?: Handler) => {
    const key = typeof layerOrFn === "string" ? `${event}:${layerOrFn}` : event;
    const set = handlers.get(key) ?? new Set();
    set.add(typeof layerOrFn === "string" ? fn! : layerOrFn);
    handlers.set(key, set);
  };
  const map = {
    getContainer: () => container,
    getCanvas: () => canvas,
    getZoom: () => zoom,
    project: ([lng, lat]: [number, number]) => ({
      x: 400 + (lng - CENTER.lng) * scale(),
      y: 300 - (lat - CENTER.lat) * scale(),
    }),
    unproject: ([x, y]: [number, number]) => ({
      lng: CENTER.lng + (x - 400) / scale(),
      lat: CENTER.lat - (y - 300) / scale(),
    }),
    on,
    off: (event: string, fn: Handler) => handlers.get(event)?.delete(fn),
    addImage() {},
    addSource() {},
    addLayer() {},
    getSource: () => ({ setData() {} }),
    setFeatureState: (ref: { id: string }, state: { open: boolean }) =>
      featureState.set(ref.id, state.open),
  };
  return {
    map: map as unknown as maplibregl.Map,
    featureState,
    emit(key: string, payload?: unknown) {
      for (const fn of handlers.get(key) ?? []) fn(payload);
    },
    zoomTo(z: number) {
      zoom = z;
      this.emit("move");
    },
  };
}

const CAMERAS = [
  {
    id: "nl511:7",
    provider: "gov_nl",
    name: "Foxtrap Route 1",
    roadway: "Route 1",
    view: null,
    lng: -52.8,
    lat: 47.5,
    state: "live",
    live_image: null,
    stream: null,
    archived: true,
    last_sighting_at: null,
  },
  {
    id: "nl511:9",
    provider: "gov_nl",
    name: "Holyrood",
    roadway: null,
    view: "Facing east",
    lng: -52.85,
    lat: 47.45,
    state: "live",
    live_image: null,
    stream: null,
    archived: false,
    last_sighting_at: null,
  },
];
const FRAMES = [
  { at: Date.UTC(2026, 11, 22, 14, 0), url: "/f/1.jpg", plows: 0 },
  { at: Date.UTC(2026, 11, 22, 14, 15), url: "/f/2.jpg", plows: 2 },
];

async function setup(t: TestContext, initial?: unknown) {
  try {
    if (initial === undefined) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, JSON.stringify(initial));
  } catch {}
  t.mock.method(window, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/cameras") return Response.json({ cameras: CAMERAS });
    if (url.startsWith("/api/cameras/nl511%3A7"))
      return Response.json({ frames: FRAMES });
    return new Response("?", { status: 404 });
  });
  const container = document.createElement("div");
  container.style.cssText =
    "position:fixed;left:0;top:0;width:800px;height:600px";
  const layer = document.createElement("div");
  layer.style.cssText = "position:absolute;inset:0";
  container.appendChild(layer);
  document.body.appendChild(container);
  const fake = fakeMap(container);
  let rendered: RenderResult | undefined;
  let opened = 0;
  const overlays: Overlays = {
    setLayer(node: RemixNode) {
      rendered = render(node, { container: layer });
    },
    popup() {
      throw new Error("cameras don't use popups");
    },
  };
  installCameras(fake.map, { beforeOpen: () => opened++, overlays });
  t.after(() => {
    rendered?.cleanup();
    container.remove();
    localStorage.removeItem(STORE_KEY);
  });
  const win = (name: string) =>
    layer.querySelector<HTMLElement>(`section[aria-label="${name} camera"]`);
  return {
    ...fake,
    layer,
    win,
    act: () => rendered!.act(() => {}),
    opened: () => opened,
  };
}

const saved = () => JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
const px = (v: string) => Number.parseFloat(v);

describe("camera windows", () => {
  it("open beside their camera, remember themselves, and don't duplicate", async (t) => {
    const s = await setup(t);
    const win = await t.waitFor(async () => {
      // Clicks before the camera list has loaded do nothing.
      if (!s.win("Holyrood"))
        s.emit("click:plow-cameras", {
          features: [{ properties: { id: "nl511:9" } }],
        });
      await s.act();
      const w = s.win("Holyrood");
      assert.ok(w && w.style.left);
      return w;
    });
    assert.equal(s.opened(), 1, "opening closes other menus first");
    const cam = s.map.project([-52.85, 47.45]);
    assert.ok(px(win.style.left) > cam.x, "placed to the right of the camera");
    assert.equal(
      s.featureState.get("nl511:9"),
      true,
      "the camera gets its open ring",
    );
    await t.waitFor(() => assert.equal(saved()[0]?.id, "nl511:9"));
    assert.equal(saved()[0].z, 10);

    s.emit("click:plow-cameras", {
      features: [{ properties: { id: "nl511:9" } }],
    });
    await s.act();
    assert.equal(s.layer.querySelectorAll("section.plow-cam").length, 1);
  });

  it("scale with the map, hide when too small, and keep a leader line to the camera", async (t) => {
    const s = await setup(t, [
      { id: "nl511:9", lng: -52.84, lat: 47.46, z: 10, w: 0 },
    ]);
    const win = await t.waitFor(() => {
      const w = s.win("Holyrood");
      assert.ok(w && w.style.transform);
      return w;
    });
    assert.equal(s.opened(), 0, "restoring isn't the user opening a window");
    const anchor = s.map.project([-52.84, 47.46]);
    assert.equal(px(win.style.left), Math.round(anchor.x));
    assert.equal(px(win.style.top), Math.round(anchor.y));
    assert.equal(win.style.transform, "scale(1)");
    const line = s.layer.querySelector("line")!;
    assert.equal(
      line.style.display,
      "",
      "the camera is off the window, so a line shows",
    );
    assert.equal(
      Number(line.getAttribute("x1")),
      s.map.project([-52.85, 47.45]).x,
    );

    s.zoomTo(9);
    assert.equal(win.style.transform, "scale(0.5)");
    assert.equal(
      px(win.style.left),
      Math.round(s.map.project([-52.84, 47.46]).x),
      "pinned to the map",
    );
    s.zoomTo(7);
    assert.equal(
      win.style.display,
      "none",
      "at 1/8 scale it gets out of the way",
    );
    assert.equal(line.style.display, "none");
    s.zoomTo(10);
    assert.equal(win.style.display, "");
  });

  it("drag by the title to a new spot on the map and close with ×", async (t) => {
    t.mock.method(HTMLElement.prototype, "setPointerCapture", () => {});
    const s = await setup(t, [
      { id: "nl511:9", lng: -52.84, lat: 47.46, z: 10, w: 0 },
    ]);
    const win = await t.waitFor(() => {
      const w = s.win("Holyrood");
      assert.ok(w && w.style.left);
      return w;
    });
    const header = win.querySelector("header")!;
    const left = px(win.style.left);
    const top = px(win.style.top);
    const pointer = (type: string, x: number, y: number) =>
      header.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          clientX: x,
          clientY: y,
        }),
      );
    pointer("pointerdown", 100, 100);
    pointer("pointermove", 150, 130);
    assert.equal(px(win.style.left), left + 50);
    assert.equal(px(win.style.top), top + 30);
    pointer("pointerup", 150, 130);
    const [moved] = saved();
    const expected = s.map.unproject([left + 50, top + 30]);
    assert.ok(
      Math.abs(moved.lng - expected.lng) < 1e-5 &&
        Math.abs(moved.lat - expected.lat) < 1e-5,
    );

    const close = win.querySelector<HTMLButtonElement>(
      'button[aria-label="Close Holyrood"]',
    )!;
    close.click();
    await s.act();
    assert.equal(s.win("Holyrood"), null);
    assert.deepEqual(saved(), []);
    assert.equal(s.featureState.get("nl511:9"), false, "the ring goes with it");
  });

  it("scrub archived frames and mark the ones with plows", async (t) => {
    const s = await setup(t, [
      { id: "nl511:7", lng: -52.79, lat: 47.51, z: 10, w: 0 },
    ]);
    const slider = await t.waitFor(() => {
      const input = s
        .win("Foxtrap Route 1")
        ?.querySelector<HTMLInputElement>('input[type="range"]');
      assert.ok(input);
      return input;
    });
    const caption = () =>
      s.win("Foxtrap Route 1")!.querySelector("figcaption")!;
    assert.match(caption().textContent!, /^Live/);
    slider.value = "1";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await s.act();
    assert.ok(caption().querySelector("mark"), "frames with plows are marked");
    assert.equal(
      s.win("Foxtrap Route 1")!.querySelector("img")!.getAttribute("src"),
      "/f/2.jpg",
    );
    assert.match(caption().textContent!, /Tue/);
    slider.value = "2";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await s.act();
    assert.match(
      caption().textContent!,
      /^Live/,
      "the end of the slider is live again",
    );
  });
});
