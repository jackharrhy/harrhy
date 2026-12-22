/** Highway & NTV cameras on the map: icons, live view, archive scrubber, plow sightings (#23). */
import type maplibregl from "maplibre-gl";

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

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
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

export function installCameras(
  map: maplibregl.Map,
  hooks: { beforeOpen(): void; setSheet(expanded: boolean): void },
): { close(): void } {
  let cameras: CameraSummary[] = [];
  let openId: string | null = null;
  let refreshTimer: number | null = null;
  let hls: { destroy(): void } | null = null;
  const image = $<HTMLImageElement>("plow-camera-image");
  const video = $<HTMLVideoElement>("plow-camera-video");
  const scrub = $<HTMLInputElement>("plow-camera-scrub");
  let onScrub: (() => void) | null = null;
  scrub.addEventListener("input", () => onScrub?.());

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
    paint: {
      "circle-radius": 18,
      "circle-color": "#facc15",
      "circle-opacity": 0.35,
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
      "icon-opacity": ["case", ["==", ["get", "state"], "offline"], 0.4, 1],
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

  const toggle = document.getElementById(
    "plow-show-cameras",
  ) as HTMLInputElement | null;
  const setVisible = (on: boolean) => {
    for (const layer of ["plow-cameras", "plow-camera-sighted"]) {
      map.setLayoutProperty(layer, "visibility", on ? "visible" : "none");
    }
    if (!on) close();
  };
  toggle?.addEventListener("change", () => setVisible(toggle.checked));

  function stopMedia() {
    onScrub = null;
    if (refreshTimer !== null) window.clearInterval(refreshTimer);
    refreshTimer = null;
    hls?.destroy();
    hls = null;
    video.pause();
    video.removeAttribute("src");
    video.hidden = true;
    image.hidden = true;
  }

  function close() {
    openId = null;
    stopMedia();
    $("plow-camera").hidden = true;
  }
  $("plow-camera-close").addEventListener("click", close);

  async function playStream(cam: CameraSummary) {
    try {
      const { hls: src } = (await (await fetch(cam.stream!)).json()) as {
        hls?: string;
      };
      if (!src || openId !== cam.id) return;
      video.hidden = false;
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
      $("plow-camera-meta").textContent += " · stream unavailable right now";
    }
  }

  function showFrame(detail: CameraDetail, index: number) {
    const frame = detail.frames[index];
    if (!frame) return;
    image.hidden = false;
    image.src = frame.url;
    $("plow-camera-scrub-label").textContent =
      `${TIME.format(frame.at)}${frame.plows ? ` · ${frame.plows} plow${frame.plows > 1 ? "s" : ""} nearby` : ""}`;
  }

  async function open(id: string) {
    const cam = cameras.find((c) => c.id === id);
    if (!cam) return;
    hooks.beforeOpen();
    stopMedia();
    openId = id;
    $("plow-camera").hidden = false;
    $("plow-camera-name").textContent = cam.name;
    $("plow-camera-meta").textContent = [
      cam.roadway && !cam.name.includes(cam.roadway) ? cam.roadway : null,
      cam.view,
      cam.state === "live" ? null : cam.state,
      cam.provider === "gov_nl" ? "© Government of NL" : "NTV",
      cam.provider === "gov_nl" && !cam.archived ? "live only" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    $("plow-camera-archive").hidden = true;
    $("plow-camera-sightings-wrap").hidden = true;
    hooks.setSheet(false);

    if (cam.stream) {
      void playStream(cam);
    } else if (cam.live_image) {
      const showLive = () => {
        image.hidden = false;
        image.src = `${cam.live_image}?t=${Math.floor(Date.now() / 60_000)}`;
      };
      showLive();
      refreshTimer = window.setInterval(() => {
        if (Number(scrub.value) >= Number(scrub.max)) showLive();
      }, 60_000);
      image.alt = `Latest view from the ${cam.name} camera`;
    }

    try {
      const detail = (await (
        await fetch(`/api/cameras/${encodeURIComponent(id)}?hours=24`)
      ).json()) as CameraDetail;
      if (openId !== id) return;
      if (detail.frames.length > 1) {
        $("plow-camera-archive").hidden = false;
        scrub.max = String(detail.frames.length);
        scrub.value = String(detail.frames.length);
        $("plow-camera-scrub-label").textContent =
          `Live · ${detail.frames.length} frames from the last day`;
        onScrub = () => {
          const i = Number(scrub.value);
          if (i >= detail.frames.length && cam.live_image) {
            image.src = `${cam.live_image}?t=${Math.floor(Date.now() / 60_000)}`;
            $("plow-camera-scrub-label").textContent = "Live";
          } else showFrame(detail, i);
        };
      }
      if (detail.sightings.length) {
        $("plow-camera-sightings-wrap").hidden = false;
        $("plow-camera-sightings").replaceChildren(
          ...groupPasses(detail.sightings)
            .slice(0, 8)
            .map((s) => {
              const li = document.createElement("li");
              const btn = document.createElement("button");
              btn.type = "button";
              btn.textContent = `${TIME.format(s.at)} · ${s.vehicle} · ${s.distance_m} m away${s.frames > 1 ? ` · ${s.frames} frames` : ""}`;
              btn.addEventListener("click", () => {
                const idx = detail.frames.findIndex((f) => f.at === s.at);
                if (idx >= 0) {
                  scrub.value = String(idx);
                  showFrame(detail, idx);
                }
              });
              li.appendChild(btn);
              return li;
            }),
        );
      }
    } catch {
      // Live view still works without the archive.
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
