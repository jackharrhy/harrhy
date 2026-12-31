import type { App, Bytes } from "./protocol.ts";

type Panel = { port: number; id: string; state: number[] };
type Rack = { panels: Panel[]; layout: number[] };

function slab(bytes: number[]) {
  return (
    Array.isArray(bytes) &&
    bytes.length > 0 &&
    bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  );
}

// Local carts own their FGS1 state even when they have no output pins.
// Never checkpoint a foreign pane or an imported display.
export function localPanel(app: App) {
  return (
    !app.surface &&
    !app.workspace?.length &&
    app.id !== "stitch" &&
    !(app.flags & 32)
  );
}

// A profile contains the same layout and per-panel FGS1 records as native.
// The child list is resolved against this boot's catalog before any launch.
export function readRack(
  key: string,
  apps: App[],
  ports: number,
): Rack | undefined {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const rack: Rack = JSON.parse(raw);
  const seen = new Set<number>();
  if (!slab(rack.layout) || !Array.isArray(rack.panels))
    throw Error("Invalid patch layout");
  for (const panel of rack.panels) {
    if (
      !Number.isInteger(panel.port) ||
      panel.port < 0 ||
      panel.port >= ports ||
      seen.has(panel.port) ||
      !slab(panel.state) ||
      !apps.some((app) => app.id === panel.id && localPanel(app))
    )
      throw Error("Invalid or unavailable patch panel");
    seen.add(panel.port);
  }
  return rack;
}

export function storeRack(key: string, layout: Bytes, panels: Panel[]) {
  const json = JSON.stringify({ layout: Array.from(layout), panels });
  if (localStorage.getItem(key) !== json) localStorage.setItem(key, json);
}
