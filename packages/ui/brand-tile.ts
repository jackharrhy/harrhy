/**
 * A brand as an SVG app tile: a diagonal gradient of the brand colour with a
 * top sheen, a light inner border and a dark outer edge, and the emoji with a
 * soft shadow. Used for favicons; the studio (`pnpm brand`) draws the same tile
 * to canvas for the home-screen PNGs.
 */
export function brandTileSvg(brand: { emoji: string; color: string }): string {
  const c = brand.color;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(c, 0.16)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.14)}"/></linearGradient><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".14"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="d" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-opacity=".18"/></filter></defs><rect width="100" height="100" rx="22" fill="url(#g)"/><rect width="100" height="100" rx="22" fill="url(#s)"/><rect x="3.5" y="3.5" width="93" height="93" rx="19" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="2.5"/><rect x="1" y="1" width="98" height="98" rx="21" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="2"/><text x="50" y="54" dy=".33em" text-anchor="middle" font-size="64" filter="url(#d)">${brand.emoji}</text></svg>`;
}

/** Mix `#rrggbb` toward white (t > 0) or black (t < 0). */
function shade(hex: string, t: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const target = t > 0 ? 255 : 0;
  const k = Math.abs(t);
  return `#${[16, 8, 0]
    .map((s) => Math.round(((n >> s) & 255) + (target - ((n >> s) & 255)) * k))
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}
