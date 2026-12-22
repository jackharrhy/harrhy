/** Highway & NTV cameras on the map: icons, live view, archive scrubber, plow sightings (#23). */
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
  credit: string;
  frames: { at: number; url: string; plows: number }[];
  sightings: {
    at: number;
    vehicle: string;
    type: string;
    distance_m: number;
  }[];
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

/** One entry per pass: the same truck seen on consecutive frames within 15 minutes. */
function groupPasses(sightings: CameraDetail["sightings"]) {
  const passes: (CameraDetail["sightings"][number] & {
    frames: number;
    last: number;
  })[] = [];
  for (const s of sightings.toSorted((a, b) => b.at - a.at)) {
    const pass = passes.find(
      (p) => p.vehicle === s.vehicle && p.at - s.at <= 15 * 60_000,
    );
    if (pass) {
      pass.frames += 1;
      pass.at = s.at;
      if (s.distance_m < pass.distance_m) pass.distance_m = s.distance_m;
    } else {
      passes.push({ ...s, frames: 1, last: s.at });
    }
  }
  return passes;
}

const POPUP_CSS = `
.plow-cam-popup .maplibregl-popup-content {
  padding: 0; overflow: hidden; border-radius: 0; background: #fff; color: #1f2933;
  border: 1px solid #d9dde1; box-shadow: 0 1px 3px rgb(0 0 0 / 0.18); font: 13px/1.4 system-ui, sans-serif;
}
.plow-cam-popup .maplibregl-popup-tip { border-top-color: #d9dde1; border-bottom-color: #d9dde1; }
.plow-cam-popup .maplibregl-popup-close-button {
  color: #fff; font-size: 20px; width: 28px; height: 28px; right: 0; top: 0; z-index: 2;
  background: rgb(0 0 0 / 0.5); border-radius: 0;
}
.plow-cam { width: min(86vw, 340px); }
.plow-cam img, .plow-cam video { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: #e5e7eb; }
.plow-cam video { aspect-ratio: 16 / 9; background: #111; }
.plow-cam .body { padding: 8px 10px 10px; display: grid; gap: 6px; }
.plow-cam strong { font-size: 14px; }
.plow-cam .muted { color: #5f6b76; font-size: 12px; }
.plow-cam input[type=range] { width: 100%; accent-color: #1d4ed8; margin: 0; }
.plow-cam .passes { display: flex; flex-wrap: wrap; gap: 4px; }
.plow-cam .passes button {
  border: 1px solid #d4a514; background: #fef9e7; color: #6b4e00;
  border-radius: 0; padding: 2px 8px; font: inherit; font-size: 12px; cursor: pointer;
}
`;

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

export function installCameras(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void },
): { close(): void } {
  let cameras: CameraSummary[] = [];
  let openId: string | null = null;
  let popup: maplibregl.Popup | null = null;
  let refreshTimer: number | null = null;
  let hls: { destroy(): void } | null = null;

  const style = document.createElement("style");
  style.textContent = POPUP_CSS;
  document.head.appendChild(style);

  for (const [provider, color] of Object.entries(COLORS)) {
    map.addImage(`camera-${provider}`, cameraIcon(color), { pixelRatio: 2 });
  }
  map.addSource("plow-cameras", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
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

  async function load() {
    try {
      const body = (await (await fetch("/api/cameras")).json()) as {
        cameras: CameraSummary[];
      };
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
    } catch {
      // Cameras are an extra; the map works without them.
    }
  }
  void load();
  window.setInterval(() => void load(), 5 * 60_000);

  function stopMedia() {
    if (refreshTimer !== null) window.clearInterval(refreshTimer);
    refreshTimer = null;
    hls?.destroy();
    hls = null;
  }

  function close() {
    openId = null;
    stopMedia();
    const p = popup;
    popup = null;
    p?.remove();
  }

  async function playStream(
    cam: CameraSummary,
    video: HTMLVideoElement,
    meta: HTMLElement,
  ) {
    try {
      const { hls: src } = (await (await fetch(cam.stream!)).json()) as {
        hls?: string;
      };
      if (!src || openId !== cam.id) return;
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
      } else {
        const { default: Hls } = await import("hls.js");
        if (!Hls.isSupported() || openId !== cam.id) return;
        const player = new Hls({ lowLatencyMode: false });
        player.loadSource(src);
        player.attachMedia(video);
        hls = player;
      }
      void video.play().catch(() => undefined);
    } catch {
      meta.textContent += " · stream unavailable right now";
    }
  }

  async function open(id: string) {
    const cam = cameras.find((c) => c.id === id);
    if (!cam) return;
    close();
    hooks.beforeOpen();
    openId = id;

    const meta = el("span", {
      className: "muted",
      textContent: [
        cam.roadway && !cam.name.includes(cam.roadway) ? cam.roadway : null,
        cam.view,
        cam.state === "live" ? null : cam.state,
        cam.provider === "gov_nl" ? "© Government of NL" : "NTV",
      ]
        .filter(Boolean)
        .join(" · "),
    });
    const label = el<HTMLSpanElement>("span", { className: "muted" });
    const scrub = el<HTMLInputElement>("input", {
      type: "range",
      min: "0",
      max: "0",
      value: "0",
      hidden: true,
    });
    scrub.setAttribute("aria-label", "Earlier frames");
    const passes = el("div", { className: "passes" });
    const passesLabel = el<HTMLSpanElement>("span", {
      className: "muted",
      textContent: "Plows spotted here",
      hidden: true,
    });
    const media: HTMLImageElement | HTMLVideoElement = cam.stream
      ? el<HTMLVideoElement>("video", {
          muted: true,
          playsInline: true,
          controls: true,
        })
      : el<HTMLImageElement>("img", {
          alt: `Latest view from the ${cam.name} camera`,
        });
    const root = el(
      "div",
      { className: "plow-cam" },
      media,
      el(
        "div",
        { className: "body" },
        el("strong", { textContent: cam.name }),
        meta,
        scrub,
        label,
        passesLabel,
        passes,
      ),
    );

    popup = new maplibregl.Popup({
      className: "plow-cam-popup",
      maxWidth: "none",
      offset: 16,
      focusAfterOpen: false,
    })
      .setLngLat([cam.lng, cam.lat])
      .setDOMContent(root)
      .addTo(map);
    const mine = popup;
    // Pan so the whole popup (it opens above the camera) fits on screen; it grows as
    // the image and plow passes load, so check again then.
    const fit = () => {
      if (popup !== mine) return;
      const height = mine.getElement()?.offsetHeight ?? 0;
      const room = map.project([cam.lng, cam.lat]).y - height - 24;
      if (room < 0) map.panBy([0, room], { duration: 300 });
    };
    media.addEventListener("load", fit, { once: true });
    media.addEventListener("loadedmetadata", fit, { once: true });
    requestAnimationFrame(fit);
    popup.on("close", () => {
      if (popup === mine) {
        openId = null;
        stopMedia();
        popup = null;
      }
    });

    const liveSrc = () =>
      `${cam.live_image}?t=${Math.floor(Date.now() / 60_000)}`;
    if (cam.stream) {
      void playStream(cam, media as HTMLVideoElement, meta);
    } else if (cam.live_image) {
      (media as HTMLImageElement).src = liveSrc();
      refreshTimer = window.setInterval(() => {
        if (Number(scrub.value) >= Number(scrub.max))
          (media as HTMLImageElement).src = liveSrc();
      }, 60_000);
    }

    try {
      const detail = (await (
        await fetch(`/api/cameras/${encodeURIComponent(id)}?hours=24`)
      ).json()) as CameraDetail;
      if (openId !== id) return;
      const showFrame = (i: number) => {
        const frame = detail.frames[i];
        if (!frame || media instanceof HTMLVideoElement) return;
        media.src = frame.url;
        label.textContent = `${TIME.format(frame.at)}${frame.plows ? ` · plow nearby` : ""}`;
      };
      if (detail.frames.length > 1 && !cam.stream) {
        scrub.hidden = false;
        scrub.max = String(detail.frames.length);
        scrub.value = String(detail.frames.length);
        label.textContent = "Live · drag for the last day";
        scrub.addEventListener("input", () => {
          const i = Number(scrub.value);
          if (i >= detail.frames.length && cam.live_image) {
            (media as HTMLImageElement).src = liveSrc();
            label.textContent = "Live";
          } else showFrame(i);
        });
      }
      for (const s of groupPasses(detail.sightings).slice(0, 4)) {
        const btn = el("button", {
          type: "button",
          textContent: `${TIME.format(s.at)} · ${s.vehicle.split(" (")[0]}`,
          title: `${s.vehicle}, ${s.distance_m} m away${s.frames > 1 ? `, ${s.frames} frames` : ""}`,
        });
        btn.addEventListener("click", () => {
          const idx = detail.frames.findIndex((f) => f.at === s.at);
          if (idx >= 0) {
            scrub.value = String(idx);
            showFrame(idx);
          }
        });
        passes.appendChild(btn);
        passesLabel.hidden = false;
      }
      requestAnimationFrame(fit);
    } catch {
      // The live view still works without the archive.
    }
  }

  map.on("click", "plow-cameras", (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === "string") void open(id);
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

  return { close };
}
