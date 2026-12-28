import maplibregl from "maplibre-gl";
import maplibreCss from "maplibre-gl/dist/maplibre-gl.css?inline";
import { MAP_KIT_MAPLIBRE_CSS } from "../../views/map-kit/styles.ts";

const POSITRON_STYLE_URL =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

let baseCssInjected = false;

function injectMapKitStyles(extraCss = ""): void {
  if (baseCssInjected) return;
  baseCssInjected = true;
  const style = document.createElement("style");
  style.textContent = maplibreCss + MAP_KIT_MAPLIBRE_CSS + extraCss;
  document.head.appendChild(style);
}

export function isWebGlContextError(err: unknown): boolean {
  const msg =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /webgl|webglcontextcreationerror|GL_VENDOR\s*=\s*Disabled/i.test(msg);
}

export function renderWebGlFallback(
  container: HTMLElement,
  label = "This interactive map",
): void {
  const box = document.createElement("div");
  box.setAttribute("role", "status");
  box.style.cssText =
    "display:flex;align-items:center;justify-content:center;height:100%;width:100%;padding:24px;box-sizing:border-box;background:#f2efe9;color:#1f2933;font:14px/1.5 system-ui,-apple-system,sans-serif;text-align:center;";
  const inner = document.createElement("div");
  inner.style.cssText =
    "max-width:420px;padding:18px 20px;background:#ffffff;border:1px solid #d9dde1;";
  const title = document.createElement("strong");
  title.textContent = "WebGL is unavailable";
  title.style.cssText = "display:block;margin-bottom:6px;font-size:15px;";
  const body = document.createElement("p");
  body.textContent = `${label} requires WebGL. Enable hardware acceleration or WebGL in your browser settings and reload.`;
  body.style.cssText = "margin:0;color:#5f6b76;";
  inner.appendChild(title);
  inner.appendChild(body);
  box.appendChild(inner);
  container.textContent = "";
  container.appendChild(box);
}

export function createMapKitMap(
  container: HTMLElement,
  options: {
    center: [number, number];
    zoom: number;
    extraCss?: string;
  },
): maplibregl.Map | null {
  injectMapKitStyles(options.extraCss);
  let map: maplibregl.Map;
  try {
    map = new maplibregl.Map({
      container,
      style: POSITRON_STYLE_URL,
      center: options.center,
      zoom: options.zoom,
    });
  } catch (err) {
    if (isWebGlContextError(err)) {
      renderWebGlFallback(container, "map.harrhy.xyz");
      return null;
    }
    throw err;
  }
  // Controls sit top-left / bottom-left since the Map Kit drawer floats top-right.
  map.addControl(new maplibregl.NavigationControl(), "top-left");
  map.addControl(
    new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }),
    "bottom-left",
  );
  return map;
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function addSvgImage(
  map: maplibregl.Map,
  name: string,
  svg: string,
  w: number,
  h: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (map.hasImage(name)) {
      resolve();
      return;
    }
    const img = new Image(w * 2, h * 2);
    img.addEventListener(
      "load",
      () => {
        if (!map.hasImage(name)) {
          map.addImage(name, img, { pixelRatio: 2 });
        }
        resolve();
      },
      { once: true },
    );
    img.addEventListener("error", () => resolve(), { once: true });
    img.src = svgToDataUrl(svg);
  });
}

/** Harmonious transit-green shades so overlapping Metrobus routes stay distinct. */
const METROBUS_GREENS = [
  "#15803d",
  "#047857",
  "#166534",
  "#0f766e",
  "#3f6212",
  "#059669",
  "#14532d",
  "#4d7c0f",
] as const;

export function metrobusRouteGreen(num: string): string {
  const n = Number.parseInt(num, 10);
  const slot = Number.isFinite(n) ? Math.abs(n) : 0;
  return METROBUS_GREENS[slot % METROBUS_GREENS.length]!;
}

/** Synchronous 2x Retina route-number shield drawn directly onto canvas. */
export function addRouteShieldCanvas(
  map: maplibregl.Map,
  rawNum: string,
  color?: string,
): void {
  const num = rawNum.trim().slice(0, 4);
  if (!num) return;
  const id = `sym-route-${num}`;
  if (map.hasImage(id)) return;
  const scale = 2;
  const w = num.length <= 1 ? 22 : num.length === 2 ? 28 : 34;
  const h = 18;
  const canvas = document.createElement("canvas");
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(scale, scale);
  ctx.fillStyle = color || metrobusRouteGreen(num);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.rect(1, 1, w - 2, h - 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font =
    "700 10.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(num, w / 2, h / 2 + 0.5);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  map.addImage(id, imgData, { pixelRatio: scale });
}

/**
 * Directional navigation arrow matching Where the Plow's moving vehicle glyph.
 * Points North (0 deg); rotate with MapLibre `icon-rotate` + `icon-rotation-alignment: "map"`.
 */
export function addDirectionalArrowCanvas(
  map: maplibregl.Map,
  id: string,
  color: string,
  parked = false,
): void {
  if (map.hasImage(id)) return;
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.translate(size / 2, size / 2);
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(11, 13);
  ctx.lineTo(0, 7);
  ctx.lineTo(-11, 13);
  ctx.closePath();
  ctx.fillStyle = parked ? "#ffffff" : color;
  ctx.globalAlpha = parked ? 0.85 : 1;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = parked ? color : "#0b1220";
  ctx.stroke();
  map.addImage(id, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

/**
 * Directional bus pointer (filled circle with forward heading nose) in the route's green shade.
 * Ringed in orange (#ea580c) when running 5+ minutes late. Points North (0 deg).
 */
export function addDirectionalBusCanvas(
  map: maplibregl.Map,
  id: string,
  color: string,
  late = false,
  directional = true,
): void {
  if (map.hasImage(id)) return;
  const size = 44;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.translate(size / 2, size / 2);
  if (directional) {
    // Teardrop / compass pointer facing North
    ctx.beginPath();
    ctx.moveTo(0, -19);
    ctx.lineTo(9.5, -5);
    ctx.arc(0, 2, 11.5, -0.58, Math.PI + 0.58, false);
    ctx.closePath();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = late ? 3.5 : 2;
  ctx.strokeStyle = late ? "#ea580c" : "#0b1220";
  ctx.stroke();
  // Crisp white center pip so the vehicle body reads cleanly over dark green routes
  ctx.beginPath();
  ctx.arc(0, directional ? 2 : 0, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  map.addImage(id, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
}
