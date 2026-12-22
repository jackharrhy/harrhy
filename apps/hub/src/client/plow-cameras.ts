/**
 * Highway & NTV cameras on the map (#23). Clicking a camera opens a small window
 * pinned to a spot on the map at the zoom it was opened: it pans and scales with
 * the map like anything drawn on it, drags to a new spot by its title, resizes
 * from the corner, and several can be open. A thin line ties each
 * window to its camera. Open windows survive a reload.
 */
import maplibregl from "maplibre-gl";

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

interface CameraDetail {
  frames: { at: number; url: string; plows: number }[];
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
.plow-cams { position: absolute; inset: 0; pointer-events: none; z-index: 3; overflow: hidden; }
.plow-cams svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.plow-cams line { stroke: #1f2933; stroke-opacity: 0.55; stroke-width: 1.5; }
.plow-cams circle { fill: #1f2933; fill-opacity: 0.7; }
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

/** Where a window's top-left corner sits on the map. Older saves held screen x/y. */
interface SavedWindow {
  id: string;
  /** The zoom at which the window shows at its natural size. */
  z?: number;
  lng?: number;
  lat?: number;
  x?: number;
  y?: number;
  w: number;
}

function readSaved(): SavedWindow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as unknown;
    return Array.isArray(raw)
      ? (raw as SavedWindow[]).filter(
          (w) =>
            typeof w?.id === "string" &&
            (Number.isFinite(w.lng) || Number.isFinite(w.x)),
        )
      : [];
  } catch {
    return [];
  }
}

function el<T extends HTMLElement = HTMLElement>(
  tag: string,
  props: Record<string, unknown> = {},
  ...children: Node[]
): T {
  const node = Object.assign(
    document.createElement(tag),
    props,
  ) as unknown as T;
  for (const c of children) node.appendChild(c);
  return node;
}

interface CameraWindow {
  readonly cam: CameraSummary;
  readonly root: HTMLElement;
  /** The window's top-left corner in map space; it pans and zooms with the map. */
  anchor: { lng: number; lat: number };
  /** Zoom at which it is drawn at natural size; it scales like the map around that. */
  zoom: number;
  scale: number;
  readonly line: SVGLineElement;
  readonly dot: SVGCircleElement;
  destroy(): void;
}

const SVG = "http://www.w3.org/2000/svg";
const MIN_SCALE = 0.15;

export function installCameras(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void },
): void {
  let cameras: CameraSummary[] = [];
  const windows = new Map<string, CameraWindow>();
  let top = 1;

  const style = document.createElement("style");
  style.textContent = CAM_CSS;
  document.head.appendChild(style);

  const layer = el("div", { className: "plow-cams" });
  const svg = document.createElementNS(SVG, "svg");
  layer.appendChild(svg);
  map.getContainer().appendChild(layer);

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

  function save() {
    const list: SavedWindow[] = [...windows.values()].map((w) => ({
      id: w.cam.id,
      lng: Number(w.anchor.lng.toFixed(6)),
      lat: Number(w.anchor.lat.toFixed(6)),
      z: Number(w.zoom.toFixed(3)),
      w: w.root.offsetWidth,
    }));
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(list));
    } catch {
      // Not remembered; the windows still work.
    }
  }

  function setOpenState(id: string, isOpen: boolean) {
    if (map.getSource("plow-cameras"))
      map.setFeatureState({ source: "plow-cameras", id }, { open: isOpen });
  }

  /** Keep a window inside the map and clear of the panel and the time dock. */
  function clamp(x: number, y: number, w: number, h: number) {
    const box = layer.getBoundingClientRect();
    let minY = 8;
    let maxX = box.width - w - 8;
    let maxY = box.height - h - 8;
    const panel = document
      .getElementById("plow-panel")
      ?.getBoundingClientRect();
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

  /** Redraw every leader line: from the camera to the nearest point of its window. */
  function drawLines() {
    const box = layer.getBoundingClientRect();
    for (const w of windows.values()) {
      const p = map.project([w.cam.lng, w.cam.lat]);
      const r = {
        l: w.root.offsetLeft,
        t: w.root.offsetTop,
        r: w.root.offsetLeft + w.root.offsetWidth * w.scale,
        b: w.root.offsetTop + w.root.offsetHeight * w.scale,
      };
      const onScreen =
        p.x >= 0 && p.y >= 0 && p.x <= box.width && p.y <= box.height;
      const inside = p.x >= r.l && p.x <= r.r && p.y >= r.t && p.y <= r.b;
      const show = onScreen && !inside && w.root.style.display !== "none";
      w.line.style.display = w.dot.style.display = show ? "" : "none";
      if (!show) continue;
      const x2 = Math.max(r.l, Math.min(p.x, r.r));
      const y2 = Math.max(r.t, Math.min(p.y, r.b));
      w.line.setAttribute("x1", String(p.x));
      w.line.setAttribute("y1", String(p.y));
      w.line.setAttribute("x2", String(x2));
      w.line.setAttribute("y2", String(y2));
      w.dot.setAttribute("cx", String(p.x));
      w.dot.setAttribute("cy", String(p.y));
    }
  }
  function position(w: CameraWindow) {
    const p = map.project([w.anchor.lng, w.anchor.lat]);
    // Same scale as the map: twice the size for every zoom level in.
    w.scale = 2 ** (map.getZoom() - w.zoom);
    // Too small to read: get out of the way until you zoom back in.
    w.root.style.display = w.scale < MIN_SCALE ? "none" : "";
    w.root.style.transform = `scale(${w.scale})`;
    w.root.style.left = `${Math.round(p.x)}px`;
    w.root.style.top = `${Math.round(p.y)}px`;
  }

  function positionAll() {
    for (const w of windows.values()) position(w);
    drawLines();
  }
  map.on("move", positionAll);
  map.on("resize", positionAll);

  function close(id: string) {
    const w = windows.get(id);
    if (!w) return;
    windows.delete(id);
    w.destroy();
    setOpenState(id, false);
    save();
  }

  async function playStream(cam: CameraSummary, video: HTMLVideoElement) {
    const { hls: src } = (await (await fetch(cam.stream!)).json()) as {
      hls?: string;
    };
    if (!src || !windows.has(cam.id)) return null;
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      void video.play().catch(() => undefined);
      return null;
    }
    const { default: Hls } = await import("hls.js");
    if (!Hls.isSupported() || !windows.has(cam.id)) return null;
    const player = new Hls({ lowLatencyMode: false });
    player.loadSource(src);
    player.attachMedia(video);
    void video.play().catch(() => undefined);
    return player;
  }

  function open(id: string, at?: SavedWindow) {
    const existing = windows.get(id);
    if (existing) {
      existing.root.style.zIndex = String(++top);
      return;
    }
    const cam = cameras.find((c) => c.id === id);
    if (!cam) return;
    hooks.beforeOpen();

    let timer: number | null = null;
    let player: { destroy(): void } | null = null;
    const credit = cam.provider === "gov_nl" ? "© Gov. of NL" : "NTV";
    const media: HTMLImageElement | HTMLVideoElement = cam.stream
      ? el<HTMLVideoElement>("video", {
          muted: true,
          playsInline: true,
          loop: true,
        })
      : el<HTMLImageElement>("img", {
          alt: `Latest view from the ${cam.name} camera`,
        });
    const when = el("span", {
      textContent: cam.state === "live" ? "Live" : cam.state,
    });
    const caption = el(
      "figcaption",
      {},
      el("span", {}, when, el("small", { textContent: credit })),
    );
    const scrub = el<HTMLInputElement>("input", {
      type: "range",
      min: "0",
      max: "0",
      value: "0",
      hidden: true,
    });
    scrub.setAttribute("aria-label", `Earlier frames from ${cam.name}`);
    caption.appendChild(scrub);
    const closeBtn = el<HTMLButtonElement>("button", {
      type: "button",
      textContent: "×",
      title: "Close",
    });
    closeBtn.setAttribute("aria-label", `Close ${cam.name}`);
    const header = el(
      "header",
      {
        title: [
          cam.name,
          cam.roadway && !cam.name.includes(cam.roadway) ? cam.roadway : null,
          cam.view,
        ]
          .filter(Boolean)
          .join(" · "),
      },
      el("strong", { textContent: cam.name }),
      closeBtn,
    );
    const root = el(
      "section",
      { className: "plow-cam" },
      header,
      el("figure", {}, media, caption),
    );
    root.setAttribute("aria-label", `${cam.name} camera`);
    root.style.zIndex = String(++top);
    if (at?.w) root.style.width = `${at.w}px`;
    layer.appendChild(root);

    const line = document.createElementNS(SVG, "line");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("r", "3");
    svg.appendChild(line);
    svg.appendChild(dot);

    // First placement: beside the camera and on screen. After that the window
    // lives at a map position, so it travels with the map like the camera does.
    const placed = Boolean(at);
    const place = () => {
      if (placed) return;
      const p = map.project([cam.lng, cam.lat]);
      const w = root.offsetWidth;
      const h = root.offsetHeight || w * 0.85;
      const box = layer.getBoundingClientRect();
      let x = p.x + 28;
      let y = p.y - h / 2;
      if (x + w > box.width - 8) x = p.x - 28 - w;
      // Don't stack exactly on another window.
      {
        const taken = (tx: number, ty: number) =>
          [...windows.values()].some(
            (o) =>
              o.root !== root &&
              Math.abs(o.root.offsetLeft - tx) < 12 &&
              Math.abs(o.root.offsetTop - ty) < 12,
          );
        for (let i = 0; i < 20 && taken(x, y); i++) {
          x += 18;
          y += 18;
        }
      }
      const c = clamp(x, y, w, h);
      win.anchor = map.unproject([c.x, c.y]);
      position(win);
      drawLines();
    };

    const saved =
      at && Number.isFinite(at.lng) && Number.isFinite(at.lat)
        ? { lng: at.lng!, lat: at.lat! }
        : at
          ? map.unproject([at.x ?? 0, at.y ?? 0])
          : { lng: cam.lng, lat: cam.lat };
    const win: CameraWindow = {
      cam,
      root,
      anchor: { lng: saved.lng, lat: saved.lat },
      zoom: at?.z ?? map.getZoom(),
      scale: 1,
      line,
      dot,
      destroy() {
        if (timer !== null) window.clearInterval(timer);
        player?.destroy();
        resize.disconnect();
        root.remove();
        line.remove();
        dot.remove();
      },
    };
    windows.set(id, win);
    setOpenState(id, true);
    position(win);
    place();
    drawLines();

    closeBtn.addEventListener("click", () => close(id));
    root.addEventListener("pointerdown", () => {
      root.style.zIndex = String(++top);
    });
    header.addEventListener("pointerdown", (e) => {
      if (e.target === closeBtn) return;
      header.setPointerCapture(e.pointerId);
      const start = {
        x: e.clientX,
        y: e.clientY,
        l: root.offsetLeft,
        t: root.offsetTop,
      };
      const move = (ev: PointerEvent) => {
        win.anchor = map.unproject([
          start.l + ev.clientX - start.x,
          start.t + ev.clientY - start.y,
        ]);
        position(win);
        drawLines();
      };
      const up = () => {
        header.removeEventListener("pointermove", move);
        header.removeEventListener("pointerup", up);
        header.removeEventListener("pointercancel", up);
        save();
      };
      header.addEventListener("pointermove", move);
      header.addEventListener("pointerup", up);
      header.addEventListener("pointercancel", up);
    });
    let resizeSave: number | null = null;
    const resize = new ResizeObserver(() => {
      drawLines();
      if (resizeSave !== null) window.clearTimeout(resizeSave);
      resizeSave = window.setTimeout(save, 300);
    });
    resize.observe(root);
    save();

    const liveSrc = () =>
      `${cam.live_image}?t=${Math.floor(Date.now() / 60_000)}`;
    if (cam.stream) {
      void playStream(cam, media as HTMLVideoElement)
        .then((p) => {
          if (windows.get(id) === win) player = p;
          else p?.destroy();
        })
        .catch(() => (when.textContent = "Stream unavailable"));
    } else if (cam.live_image) {
      (media as HTMLImageElement).src = liveSrc();
      timer = window.setInterval(() => {
        if (Number(scrub.value) >= Number(scrub.max))
          (media as HTMLImageElement).src = liveSrc();
      }, 60_000);
    }
    if (cam.stream || !cam.archived) return;

    // Archived provincial cameras: scrub back through the last day.
    void (async () => {
      try {
        const detail = (await (
          await fetch(`/api/cameras/${encodeURIComponent(id)}?hours=24`)
        ).json()) as CameraDetail;
        if (windows.get(id) !== win || detail.frames.length < 2) return;
        scrub.hidden = false;
        scrub.max = String(detail.frames.length);
        scrub.value = String(detail.frames.length);
        scrub.addEventListener("input", () => {
          const i = Number(scrub.value);
          const frame = detail.frames[i];
          if (!frame) {
            (media as HTMLImageElement).src = liveSrc();
            when.textContent = "Live";
            return;
          }
          (media as HTMLImageElement).src = frame.url;
          when.replaceChildren(TIME.format(frame.at));
          if (frame.plows) {
            when.append(" ");
            when.appendChild(el("mark", { textContent: "plow" }));
          }
        });
      } catch {
        // The live view still works without the archive.
      }
    })();
  }

  async function load() {
    try {
      const body = (await (await fetch("/api/cameras")).json()) as {
        cameras: CameraSummary[];
      };
      const first = cameras.length === 0;
      cameras = body.cameras;
      const hourAgo = Date.now() - 3_600_000;
      (map.getSource("plow-cameras") as maplibregl.GeoJSONSource).setData({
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
      for (const id of windows.keys()) setOpenState(id, true);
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
