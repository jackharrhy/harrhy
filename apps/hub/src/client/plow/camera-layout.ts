/** Geometry for camera windows pinned to the map, kept free of the DOM and MapLibre. */

interface Point {
  readonly x: number;
  readonly y: number;
}

/** A screen box relative to the viewport, as `getBoundingClientRect()` returns it. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Below this a window is too small to read and is hidden until you zoom back in. */
export const MIN_SCALE = 0.15;

/** Same scale as the map around the zoom it was opened at: twice the size per zoom level in. */
export function windowScale(zoom: number, openZoom: number): number {
  return 2 ** (zoom - openZoom);
}

/**
 * The leader line from a camera at `cam` to the nearest point of the window's
 * (scaled) rectangle, or null when it shouldn't show: the camera is off the
 * map, under the window, or the window is hidden.
 */
export function leaderLine(
  cam: Point,
  win: { left: number; top: number; right: number; bottom: number },
  map: { width: number; height: number },
  hidden: boolean,
): { x1: number; y1: number; x2: number; y2: number } | null {
  const onScreen =
    cam.x >= 0 && cam.y >= 0 && cam.x <= map.width && cam.y <= map.height;
  const inside =
    cam.x >= win.left &&
    cam.x <= win.right &&
    cam.y >= win.top &&
    cam.y <= win.bottom;
  if (!onScreen || inside || hidden) return null;
  return {
    x1: cam.x,
    y1: cam.y,
    x2: Math.max(win.left, Math.min(cam.x, win.right)),
    y2: Math.max(win.top, Math.min(cam.y, win.bottom)),
  };
}

/**
 * Keeps a `w`×`h` window at layer position (`x`, `y`) inside the map with an
 * 8px margin, clear of the panel (a bar across the top on phones, a column on
 * the right on desktop) and of a dock spanning the bottom.
 */
export function clampWindow(
  layer: Box,
  x: number,
  y: number,
  w: number,
  h: number,
  panel?: Box | null,
  dock?: Box | null,
): Point {
  const across = panel && panel.width > 0 && panel.width >= layer.width / 2;
  const panelBottom = panel ? panel.top + panel.height - layer.top : 0;
  const minY = across ? panelBottom + 8 : 8;
  let maxY = layer.height - h - 8;
  if (dock && dock.height > 0 && dock.width >= layer.width / 2)
    maxY = Math.min(maxY, dock.top - layer.top - h - 8);
  const top = Math.round(Math.max(minY, Math.min(y, maxY)));
  let maxX = layer.width - w - 8;
  // Beside the column only matters where the window ends up, not where it was asked to go.
  if (panel && panel.width > 0 && !across && top < panelBottom)
    maxX = Math.min(maxX, panel.left - layer.left - w - 8);
  return { x: Math.round(Math.max(8, Math.min(x, maxX))), y: top };
}

/**
 * Where a new window first goes: right of its camera (left if that runs off
 * the map), vertically centred on it, stepped diagonally off any window already
 * sitting at that spot.
 */
export function placeBeside(
  cam: Point,
  w: number,
  h: number,
  layerWidth: number,
  taken: (x: number, y: number) => boolean,
): Point {
  let x = cam.x + 28;
  let y = cam.y - h / 2;
  if (x + w > layerWidth - 8) x = cam.x - 28 - w;
  for (let i = 0; i < 20 && taken(x, y); i++) {
    x += 18;
    y += 18;
  }
  return { x, y };
}

/** A window's top-left corner on the map, its natural-size zoom, and its width. */
export interface SavedWindow {
  id: string;
  lng: number;
  lat: number;
  z: number;
  w: number;
}

/** Saved windows from storage; anything malformed is dropped. */
export function parseSavedWindows(raw: unknown): SavedWindow[] {
  try {
    const list =
      typeof raw === "string" ? (JSON.parse(raw) as unknown) : (raw ?? []);
    if (!Array.isArray(list)) return [];
    return (list as Partial<SavedWindow>[]).flatMap((w) =>
      typeof w?.id === "string" &&
      Number.isFinite(w.lng) &&
      Number.isFinite(w.lat) &&
      Number.isFinite(w.z)
        ? [
            {
              id: w.id,
              lng: w.lng!,
              lat: w.lat!,
              z: w.z!,
              // 0 means "default width".
              w: Number.isFinite(w.w) && w.w! > 0 ? w.w! : 0,
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}
