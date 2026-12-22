/**
 * Highway & NTV cameras on the map (#23). Clicking a camera opens a small window
 * pinned to a spot on the map at the zoom it was opened: it pans and scales with
 * the map like anything drawn on it, drags to a new spot by its title, resizes
 * from the corner, and several can be open. A thin line ties each
 * window to its camera. Open windows survive a reload.
 */
import type maplibregl from "maplibre-gl";
import { on, ref, TypedEventTarget, type Handle } from "remix/component";
import type { Overlays } from "./plow-overlays.tsx";

interface CameraSummary {
  id: string;
  provider: "gov_nl" | "ntv";
  name: string;
  roadway: string | null;
  view: string | null;
  lng: number;
  lat: number;
  state: string;
  live_image: string | null;
  stream: string | null;
  archived: boolean;
  last_sighting_at: number | null;
}

interface Frame {
  at: number;
  url: string;
  plows: number;
}

const TIME = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/St_Johns",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const COLORS = { gov_nl: "#0ea5e9", ntv: "#ef4444" } as const;

function cameraIcon(color: string): ImageData {
  const size = 44;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(22, 22, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(22, 22, 17, 0, Math.PI * 2);
  ctx.fill();
  // Body + lens.
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(10, 15, 24, 16, 3);
  ctx.fill();
  ctx.fillRect(16, 12, 8, 4);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(22, 23, 5, 0, Math.PI * 2);
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

const CAM_CSS = `
.plow-cam-leader { position: absolute; inset: 0; width: 100%; height: 100%; }
.plow-cam-leader line { stroke: #1f2933; stroke-opacity: 0.55; stroke-width: 1.5; }
.plow-cam-leader circle { fill: #1f2933; fill-opacity: 0.7; }
.plow-cam {
  position: absolute; pointer-events: auto; display: flex; flex-direction: column;
  width: 260px; min-width: 150px; max-width: 640px; transform-origin: 0 0;
  resize: horizontal; overflow: hidden;
  background: #fff; color: #1f2933; border: 1px solid #c9ced3;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.18); font: 12px/1.35 system-ui, sans-serif;
}
.plow-cam > header {
  display: flex; align-items: center; gap: 6px; padding: 3px 3px 3px 8px;
  cursor: grab; touch-action: none; user-select: none; border-bottom: 1px solid #e3e6e9;
}
.plow-cam > header:active { cursor: grabbing; }
.plow-cam > header strong {
  flex: 1; min-width: 0; font-size: 12px; font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.plow-cam > header button {
  flex-shrink: 0; width: 22px; height: 22px; border: 0; background: none; color: #5f6b76;
  font: 16px/1 system-ui, sans-serif; cursor: pointer;
}
.plow-cam > header button:hover { background: #eef0f2; color: #1f2933; }
.plow-cam figure { position: relative; margin: 0; }
.plow-cam img, .plow-cam video {
  display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #e5e7eb;
}
.plow-cam video { aspect-ratio: 16 / 9; background: #111; }
.plow-cam figcaption {
  position: absolute; left: 0; right: 0; bottom: 0; display: grid; gap: 2px;
  padding: 14px 6px 4px; color: #fff; font-size: 11px;
  background: linear-gradient(transparent, rgb(0 0 0 / 0.55));
}
.plow-cam figcaption span { display: flex; justify-content: space-between; gap: 6px; }
.plow-cam figcaption small { opacity: 0.8; font-size: 10px; white-space: nowrap; }
.plow-cam figcaption mark { background: #facc15; color: #1f2933; padding: 0 4px; font-weight: 600; }
.plow-cam input[type=range] {
  width: 100%; height: 14px; margin: 0; accent-color: #facc15; opacity: 0; transition: opacity 120ms;
}
.plow-cam:hover input[type=range], .plow-cam input[type=range]:focus-visible { opacity: 1; }
@media (hover: none) { .plow-cam input[type=range] { opacity: 1; } }
@media (max-width: 640px) { .plow-cam { width: 180px; } }
`;

const STORE_KEY = "plow:camera-windows";
const MIN_SCALE = 0.15;

/** A window's top-left corner on the map, its natural-size zoom, and its width. */
interface SavedWindow {
  id: string;
  lng: number;
  lat: number;
  z: number;
  w: number;
}

function readSaved(): SavedWindow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as unknown;
    return Array.isArray(raw)
      ? (raw as SavedWindow[]).filter(
          (w) =>
            typeof w?.id === "string" &&
            Number.isFinite(w.lng) &&
            Number.isFinite(w.lat) &&
            Number.isFinite(w.z),
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * An open camera window. Its component moves and resizes it, then calls
 * `save()`; the store owns which windows are open and their stacking order.
 */
interface OpenWindow {
  readonly cam: CameraSummary;
  /** The window's top-left corner in map space; it pans and zooms with the map. */
  anchor: { lng: number; lat: number };
  /** Zoom at which it is drawn at natural size; it scales like the map around that. */
  readonly zoom: number;
  /** Content width, as `style.width` takes it back (the border is extra). */
  width: number | null;
  /** False until it has been placed beside its camera for the first time. */
  placed: boolean;
  z: number;
}

class CameraWindows extends TypedEventTarget<{ change: Event }> {
  #list: OpenWindow[] = [];
  #top = 1;

  get list(): readonly OpenWindow[] {
    return this.#list;
  }

  get(id: string): OpenWindow | undefined {
    return this.#list.find((w) => w.cam.id === id);
  }

  open(win: Omit<OpenWindow, "z">): void {
    this.#list = [...this.#list, { ...win, z: ++this.#top }];
    this.dispatchEvent(new Event("change"));
  }

  raise(id: string): void {
    const win = this.get(id);
    if (!win) return;
    win.z = ++this.#top;
    this.dispatchEvent(new Event("change"));
  }

  close(id: string): void {
    this.#list = this.#list.filter((w) => w.cam.id !== id);
    this.save();
    this.dispatchEvent(new Event("change"));
  }

  save(): void {
    const list: SavedWindow[] = this.#list.map((w) => ({
      id: w.cam.id,
      lng: Number(w.anchor.lng.toFixed(6)),
      lat: Number(w.anchor.lat.toFixed(6)),
      z: Number(w.zoom.toFixed(3)),
      w: w.width ?? 0,
    }));
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(list));
    } catch {
      // Not remembered; the windows still work.
    }
  }
}

/** Keep a window inside the map and clear of the panel and the time dock. */
function clamp(layer: HTMLElement, x: number, y: number, w: number, h: number) {
  const box = layer.getBoundingClientRect();
  let minY = 8;
  let maxX = box.width - w - 8;
  let maxY = box.height - h - 8;
  const panel = document.getElementById("plow-panel")?.getBoundingClientRect();
  if (panel && panel.width > 0) {
    // Phones: the panel is a bar across the top. Desktop: a column on the right.
    if (panel.width >= box.width / 2) minY = panel.bottom - box.top + 8;
    else if (y < panel.bottom - box.top)
      maxX = Math.min(maxX, panel.left - box.left - w - 8);
  }
  const dock = document.getElementById("plow-dock")?.getBoundingClientRect();
  if (dock && dock.height > 0 && dock.width >= box.width / 2)
    maxY = Math.min(maxY, dock.top - box.top - h - 8);
  return {
    x: Math.round(Math.max(8, Math.min(x, maxX))),
    y: Math.round(Math.max(minY, Math.min(y, maxY))),
  };
}

async function playStream(
  stream: string,
  video: HTMLVideoElement,
  signal: AbortSignal,
) {
  const { hls: src } = (await (await fetch(stream, { signal })).json()) as {
    hls?: string;
  };
  if (!src || signal.aborted) return null;
  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = src;
    void video.play().catch(() => undefined);
    return null;
  }
  const { default: Hls } = await import("hls.js");
  if (!Hls.isSupported() || signal.aborted) return null;
  const player = new Hls({ lowLatencyMode: false });
  player.loadSource(src);
  player.attachMedia(video);
  void video.play().catch(() => undefined);
  return player;
}

interface WindowProps {
  map: maplibregl.Map;
  store: CameraWindows;
  win: OpenWindow;
}

/**
 * One camera window. Rendering covers its content; its place on screen follows
 * the map on every `move`, so that is written straight to the DOM rather than
 * re-rendered.
 */
function CameraWindow(handle: Handle<WindowProps>) {
  // Fixed for the life of a window, which is keyed by camera.
  const { map, store, win } = handle.props;
  const { cam } = win;
  const initialWidth = win.width;
  let root: HTMLElement | undefined;
  let line: SVGLineElement | undefined;
  let dot: SVGCircleElement | undefined;
  let scale = 1;
  let drag: { x: number; y: number; l: number; t: number } | null = null;

  let label = cam.state === "live" ? "Live" : cam.state;
  let frames: Frame[] | null = null;
  /** The archived frame on screen, or null for live. */
  let frame: Frame | null = null;
  const liveSrc = () =>
    `${cam.live_image}?t=${Math.floor(Date.now() / 60_000)}`;
  let liveUrl = cam.live_image ? liveSrc() : undefined;

  /** The leader line runs from the camera to the nearest point of the window. */
  function drawLine() {
    if (!root?.parentElement || !line || !dot) return;
    const box = root.parentElement.getBoundingClientRect();
    const p = map.project([cam.lng, cam.lat]);
    const r = {
      l: root.offsetLeft,
      t: root.offsetTop,
      r: root.offsetLeft + root.offsetWidth * scale,
      b: root.offsetTop + root.offsetHeight * scale,
    };
    const onScreen =
      p.x >= 0 && p.y >= 0 && p.x <= box.width && p.y <= box.height;
    const inside = p.x >= r.l && p.x <= r.r && p.y >= r.t && p.y <= r.b;
    const show = onScreen && !inside && root.style.display !== "none";
    line.style.display = dot.style.display = show ? "" : "none";
    if (!show) return;
    line.setAttribute("x1", String(p.x));
    line.setAttribute("y1", String(p.y));
    line.setAttribute("x2", String(Math.max(r.l, Math.min(p.x, r.r))));
    line.setAttribute("y2", String(Math.max(r.t, Math.min(p.y, r.b))));
    dot.setAttribute("cx", String(p.x));
    dot.setAttribute("cy", String(p.y));
  }

  function position() {
    if (!root) return;
    const p = map.project([win.anchor.lng, win.anchor.lat]);
    // Same scale as the map: twice the size for every zoom level in.
    scale = 2 ** (map.getZoom() - win.zoom);
    // Too small to read: get out of the way until you zoom back in.
    root.style.display = scale < MIN_SCALE ? "none" : "";
    root.style.transform = `scale(${scale})`;
    root.style.left = `${Math.round(p.x)}px`;
    root.style.top = `${Math.round(p.y)}px`;
    drawLine();
  }

  /** First placement: beside the camera and on screen, not exactly on another window. */
  function place(node: HTMLElement) {
    const layer = node.parentElement!;
    const p = map.project([cam.lng, cam.lat]);
    const w = node.offsetWidth;
    const h = node.offsetHeight || w * 0.85;
    const box = layer.getBoundingClientRect();
    const others = [...layer.querySelectorAll<HTMLElement>(".plow-cam")].filter(
      (o) => o !== node,
    );
    const taken = (tx: number, ty: number) =>
      others.some(
        (o) =>
          Math.abs(o.offsetLeft - tx) < 12 && Math.abs(o.offsetTop - ty) < 12,
      );
    let x = p.x + 28;
    let y = p.y - h / 2;
    if (x + w > box.width - 8) x = p.x - 28 - w;
    for (let i = 0; i < 20 && taken(x, y); i++) {
      x += 18;
      y += 18;
    }
    const c = clamp(layer, x, y, w, h);
    win.anchor = map.unproject([c.x, c.y]);
  }

  map.on("move", position);
  map.on("resize", position);
  handle.signal.addEventListener("abort", () => {
    map.off("move", position);
    map.off("resize", position);
  });

  handle.queueTask(() => {
    if (!root) return;
    if (!win.placed) place(root);
    win.placed = true;
    position();
    win.width = root.clientWidth;
    store.save();
  });

  if (!cam.stream && cam.live_image) {
    const timer = window.setInterval(() => {
      if (frame) return;
      liveUrl = liveSrc();
      void handle.update();
    }, 60_000);
    handle.signal.addEventListener("abort", () => window.clearInterval(timer));
  }

  // Archived provincial cameras: scrub back through the last day.
  if (!cam.stream && cam.archived) {
    void (async () => {
      try {
        const res = await fetch(
          `/api/cameras/${encodeURIComponent(cam.id)}?hours=24`,
          { signal: handle.signal },
        );
        const detail = (await res.json()) as { frames: Frame[] };
        if (handle.signal.aborted || detail.frames.length < 2) return;
        frames = detail.frames;
        void handle.update();
      } catch {
        // The live view still works without the archive.
      }
    })();
  }

  const title = [
    cam.name,
    cam.roadway && !cam.name.includes(cam.roadway) ? cam.roadway : null,
    cam.view,
  ]
    .filter(Boolean)
    .join(" · ");
  const credit = cam.provider === "gov_nl" ? "© Gov. of NL" : "NTV";
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    store.save();
  };

  return () => (
    <>
      <svg class="plow-cam-leader" aria-hidden="true">
        <line mix={ref((node) => (line = node))} />
        <circle r="3" mix={ref((node) => (dot = node))} />
      </svg>
      <section
        class="plow-cam"
        aria-label={`${cam.name} camera`}
        style={{
          zIndex: String(handle.props.win.z),
          width: initialWidth ? `${initialWidth}px` : undefined,
        }}
        mix={[
          ref((node, signal) => {
            root = node;
            let saveTimer: number | undefined;
            const resize = new ResizeObserver(() => {
              drawLine();
              window.clearTimeout(saveTimer);
              saveTimer = window.setTimeout(() => {
                win.width = node.clientWidth;
                store.save();
              }, 300);
            });
            resize.observe(node);
            signal.addEventListener("abort", () => {
              resize.disconnect();
              window.clearTimeout(saveTimer);
            });
          }),
          on("pointerdown", () => store.raise(cam.id)),
        ]}
      >
        <header
          title={title}
          mix={[
            on("pointerdown", (e) => {
              if (!root || e.target instanceof HTMLButtonElement) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag = {
                x: e.clientX,
                y: e.clientY,
                l: root.offsetLeft,
                t: root.offsetTop,
              };
            }),
            on("pointermove", (e) => {
              if (!drag) return;
              win.anchor = map.unproject([
                drag.l + e.clientX - drag.x,
                drag.t + e.clientY - drag.y,
              ]);
              position();
            }),
            on("pointerup", endDrag),
            on("pointercancel", endDrag),
          ]}
        >
          <strong>{cam.name}</strong>
          <button
            type="button"
            title="Close"
            aria-label={`Close ${cam.name}`}
            mix={on("click", () => store.close(cam.id))}
          >
            ×
          </button>
        </header>
        <figure>
          {cam.stream ? (
            <video
              muted
              playsInline
              loop
              mix={ref((video, signal) => {
                let player: { destroy(): void } | null = null;
                playStream(cam.stream!, video, signal)
                  .then((p) => {
                    if (signal.aborted) p?.destroy();
                    else player = p;
                  })
                  .catch(() => {
                    if (signal.aborted) return;
                    label = "Stream unavailable";
                    void handle.update();
                  });
                signal.addEventListener("abort", () => {
                  player?.destroy();
                  // Safari plays HLS natively; drop the source so it stops downloading.
                  video.removeAttribute("src");
                  video.load();
                });
              })}
            />
          ) : (
            <img
              alt={`Latest view from the ${cam.name} camera`}
              src={frame ? frame.url : liveUrl}
            />
          )}
          <figcaption>
            <span>
              <span>
                {frame ? TIME.format(frame.at) : label}
                {frame?.plows ? " " : null}
                {frame?.plows ? <mark>plow</mark> : null}
              </span>
              <small>{credit}</small>
            </span>
            {frames ? (
              <input
                type="range"
                min="0"
                max={String(frames.length)}
                defaultValue={String(frames.length)}
                aria-label={`Earlier frames from ${cam.name}`}
                mix={on("input", (e) => {
                  frame = frames?.[Number(e.currentTarget.value)] ?? null;
                  if (!frame) {
                    liveUrl = liveSrc();
                    label = "Live";
                  }
                  void handle.update();
                })}
              />
            ) : null}
          </figcaption>
        </figure>
      </section>
    </>
  );
}

function CameraLayer(
  handle: Handle<{ map: maplibregl.Map; store: CameraWindows }>,
) {
  handle.props.store.addEventListener("change", () => void handle.update(), {
    signal: handle.signal,
  });
  return () => {
    const { map, store } = handle.props;
    return (
      <>
        {store.list.map((win) => (
          <CameraWindow key={win.cam.id} map={map} store={store} win={win} />
        ))}
      </>
    );
  };
}

export function installCameras(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; overlays: Overlays },
): void {
  let cameras: CameraSummary[] = [];
  const store = new CameraWindows();

  const style = document.createElement("style");
  style.textContent = CAM_CSS;
  document.head.appendChild(style);

  for (const [provider, color] of Object.entries(COLORS)) {
    map.addImage(`camera-${provider}`, cameraIcon(color), { pixelRatio: 2 });
  }
  map.addSource("plow-cameras", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
    promoteId: "id",
  });
  map.addLayer({
    id: "plow-camera-sighted",
    type: "circle",
    source: "plow-cameras",
    filter: ["==", ["get", "sighted"], true],
    minzoom: 6,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 10, 13, 18],
      "circle-color": "#facc15",
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 8, 0.35],
      "circle-stroke-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        6,
        0,
        8,
        1,
      ],
      "circle-stroke-color": "#facc15",
      "circle-stroke-width": 2,
    },
  });
  // A dark ring marks cameras whose window is open.
  map.addLayer({
    id: "plow-camera-open",
    type: "circle",
    source: "plow-cameras",
    minzoom: 6,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 8, 13, 13],
      "circle-color": "#000000",
      "circle-opacity": 0,
      "circle-stroke-color": "#1f2933",
      "circle-stroke-width": 2,
      "circle-stroke-opacity": [
        "case",
        ["boolean", ["feature-state", "open"], false],
        0.8,
        0,
      ],
    },
  });
  map.addLayer({
    id: "plow-cameras",
    type: "symbol",
    source: "plow-cameras",
    minzoom: 6,
    layout: {
      "icon-image": ["concat", "camera-", ["get", "provider"]],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 13, 0.95],
      "icon-allow-overlap": true,
    },
    paint: {
      "icon-opacity": [
        "interpolate",
        ["linear"],
        ["zoom"],
        6,
        0,
        8,
        ["case", ["==", ["get", "state"], "offline"], 0.4, 1],
      ],
    },
  });

  let ringed = new Set<string>();
  function syncRings() {
    const next = new Set(store.list.map((w) => w.cam.id));
    for (const id of ringed)
      if (!next.has(id))
        map.setFeatureState({ source: "plow-cameras", id }, { open: false });
    for (const id of next)
      map.setFeatureState({ source: "plow-cameras", id }, { open: true });
    ringed = next;
  }
  store.addEventListener("change", syncRings);

  hooks.overlays.setLayer(<CameraLayer map={map} store={store} />);

  function open(id: string, at?: SavedWindow) {
    if (store.get(id)) {
      store.raise(id);
      return;
    }
    const cam = cameras.find((c) => c.id === id);
    if (!cam) return;
    // Restoring saved windows on load isn't the user opening one; leave the menu alone.
    if (!at) hooks.beforeOpen();
    store.open({
      cam,
      anchor: at
        ? { lng: at.lng, lat: at.lat }
        : { lng: cam.lng, lat: cam.lat },
      zoom: at?.z ?? map.getZoom(),
      width: at?.w || null,
      placed: Boolean(at),
    });
  }

  async function load() {
    try {
      const body = (await (await fetch("/api/cameras")).json()) as {
        cameras: CameraSummary[];
      };
      const first = cameras.length === 0;
      cameras = body.cameras;
      const hourAgo = Date.now() - 3_600_000;
      map.getSource<maplibregl.GeoJSONSource>("plow-cameras")?.setData({
        type: "FeatureCollection",
        features: cameras.map((c) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [c.lng, c.lat] },
          properties: {
            id: c.id,
            provider: c.provider,
            state: c.state,
            sighted: (c.last_sighting_at ?? 0) > hourAgo,
          },
        })),
      });
      syncRings();
      if (first) for (const saved of readSaved()) open(saved.id, saved);
    } catch {
      // Cameras are an extra; the map works without them.
    }
  }
  void load();
  window.setInterval(() => void load(), 5 * 60_000);

  map.on("click", "plow-cameras", (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") open(id);
  });
  map.on(
    "mouseenter",
    "plow-cameras",
    () => (map.getCanvas().style.cursor = "pointer"),
  );
  map.on(
    "mouseleave",
    "plow-cameras",
    () => (map.getCanvas().style.cursor = ""),
  );
}
