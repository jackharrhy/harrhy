// Brand studio: a local page for picking an emoji and a colour for every site,
// app, Orb, worker, bucket and upstream. The Lean brand list is the source of
// truth (formal/HarrhyFormal/Data/Brand.lean); saving rewrites its `b ...`
// lines, writes home-screen PNGs the browser renders, and reruns
// `mise run formal` so the generated `brand.gen.ts` files follow.
//
//   pnpm brand    → http://localhost:4300

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LEAN = `${ROOT}formal/HarrhyFormal/Data/Brand.lean`;
const ICONS = `${ROOT}apps/hub/public/brand`;
// Telemetry is its own worker with its own static assets.
const iconDir = (slug) =>
  slug === "telemetry" ? `${ROOT}apps/telemetry/public/brand` : ICONS;
const PORT = Number(process.env.BRAND_PORT ?? 4300);

const LINE = /b "([^"]+)" "([^"]*)" "([^"]*)" "(#[0-9a-fA-F]{6})"/g;
const SAFE = /^[^"\\\n]*$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

function readBrands() {
  const src = readFileSync(LEAN, "utf8");
  const siteBlock = src.slice(
    src.indexOf("def siteBrands"),
    src.indexOf("def nodeBrands"),
  );
  return [...src.matchAll(LINE)].map(([, id, label, emoji, color]) => ({
    id,
    label,
    emoji,
    color,
    site: siteBlock.includes(`b "${id}"`),
  }));
}

function writeBrands(changes) {
  let src = readFileSync(LEAN, "utf8");
  for (const c of changes) {
    if (![c.label, c.emoji].every((v) => typeof v === "string" && SAFE.test(v)))
      throw new Error(
        `${c.id}: labels and emojis can't contain quotes or backslashes`,
      );
    if (!c.emoji.trim()) throw new Error(`${c.id}: pick an emoji`);
    if (!HEX.test(c.color)) throw new Error(`${c.id}: colour must be #rrggbb`);
    const re = new RegExp(
      `b "${c.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" "[^"]*" "[^"]*" "#[0-9a-fA-F]{6}"`,
    );
    if (!re.test(src)) throw new Error(`${c.id}: not in Brand.lean`);
    src = src.replace(
      re,
      `b "${c.id}" "${c.label}" "${c.emoji.trim()}" "${c.color.toLowerCase()}"`,
    );
  }
  writeFileSync(LEAN, src);
}

function regen() {
  return new Promise((resolve) => {
    const child = spawn("mise", ["run", "formal"], { cwd: ROOT });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) =>
      resolve({
        ok: code === 0 && !/error:/.test(out),
        log: out.split("\n").slice(-12).join("\n"),
      }),
    );
  });
}

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

const json = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(PAGE);
    }
    if (req.method === "GET" && url.pathname === "/brands")
      return json(res, 200, readBrands());
    if (req.method === "POST" && url.pathname === "/brands") {
      writeBrands(JSON.parse((await body(req)).toString("utf8")));
      return json(res, 200, { ok: true });
    }
    const icon = /^\/icons\/(([a-z0-9-]+)-(?:64|180|512))\.png$/.exec(
      url.pathname,
    );
    if (req.method === "POST" && icon) {
      const dir = iconDir(icon[2]);
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/${icon[1]}.png`, await body(req));
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/regen")
      return json(res, 200, await regen());
    json(res, 404, { error: "not found" });
  } catch (err) {
    json(res, 400, { error: err instanceof Error ? err.message : String(err) });
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`brand studio: http://localhost:${PORT}`);
});

const PAGE = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brand studio</title>
<style>
  :root { color-scheme: light; font-family: ui-sans-serif, system-ui, sans-serif; }
  body { margin: 0; background: #f6f5f2; color: #1c1917; }
  header { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center;
    padding: 12px 20px; background: #fffdf9ee; border-bottom: 1px solid #e7e5e4; backdrop-filter: blur(6px); }
  header h1 { font-size: 16px; margin: 0 auto 0 0; }
  header .hint { font-size: 12px; color: #78716c; }
  button { font: inherit; font-size: 13px; padding: 6px 14px; border-radius: 8px; border: 1px solid #d6d3d1;
    background: #fff; cursor: pointer; }
  button.primary { background: #1c1917; color: #fff; border-color: #1c1917; }
  button:disabled { opacity: .5; cursor: default; }
  main { padding: 8px 20px 60px; max-width: 1400px; margin: 0 auto; }
  h2 { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: #78716c; margin: 28px 0 10px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
  .card { background: #fff; border: 1px solid #e7e5e4; border-radius: 12px; padding: 12px; display: grid;
    grid-template-columns: 72px 1fr; gap: 12px; align-items: start; }
  .warn { font-size: 11px; color: #b45309; }
  .card.dirty { border-color: #1c1917; box-shadow: 0 0 0 1px #1c1917; }
  .tile { width: 72px; height: 72px; display: block; }
  .fields { display: grid; gap: 6px; min-width: 0; overflow: hidden; }
  .id { font: 11px ui-monospace, monospace; color: #78716c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row { display: flex; gap: 6px; align-items: center; }
  input[type=text] { font: inherit; font-size: 13px; padding: 4px 6px; border: 1px solid #d6d3d1; border-radius: 6px; min-width: 0; }
  input.emoji { width: 3.2em; text-align: center; font-size: 18px; }
  input.label { flex: 1; width: 0; }
  input[type=color] { width: 34px; height: 30px; padding: 0; border: 1px solid #d6d3d1; border-radius: 6px; background: none; }
  input.hex { width: 6.5em; font-family: ui-monospace, monospace; font-size: 12px; }
  .previews { display: flex; gap: 8px; align-items: center; margin-top: 2px; }
  .tab { display: flex; gap: 6px; align-items: center; padding: 3px 10px 3px 8px; border-radius: 8px 8px 0 0;
    background: #e7e5e4; font-size: 12px; max-width: 150px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .node { font: 600 10px ui-monospace, monospace; padding: 4px 8px; border-radius: 6px; border: 1.5px solid; border-left-width: 5px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 160px; }
  #status { font-size: 12px; color: #57534e; white-space: pre-wrap; }
  #status.err { color: #b91c1c; }
</style>
</head>
<body>
<header>
  <h1>Brand studio</h1>
  <span class="hint">⌃⌘Space opens the emoji picker</span>
  <span id="status"></span>
  <button id="icons">Render icons</button>
  <button id="save" class="primary" disabled>Save &amp; regenerate</button>
</header>
<main id="main"></main>
<script>
const GROUPS = [
  ["Sites & apps (favicons + home-screen icons)", (b) => b.site],
  ["Orbs", (b) => b.id.startsWith("do:")],
  ["Workers & edge", (b) => ["edge", "hub"].includes(b.id)],
  ["Storage", (b) => b.id.startsWith("r2:")],
  ["Upstreams", (b) => b.id.startsWith("ext:") || b.id.startsWith("atproto:")],
];
const ICON_SIZES = [64, 180, 512];
const slug = (id) => id.replace(/[^a-z0-9]+/gi, "-");
let brands = [];
const original = new Map();
const dirty = new Set();
const $ = (s, el = document) => el.querySelector(s);
const status = (text, err = false) => { const s = $("#status"); s.textContent = text; s.className = err ? "err" : ""; };

function render() {
  const main = $("#main");
  main.innerHTML = "";
  for (const [title, test] of GROUPS) {
    const items = brands.filter((b) => test(b) && !GROUPS.slice(0, GROUPS.findIndex((g) => g[0] === title)).some((g) => g[1](b)));
    if (!items.length) continue;
    const h = document.createElement("h2"); h.textContent = title; main.append(h);
    const grid = document.createElement("div"); grid.className = "grid"; main.append(grid);
    for (const b of items) grid.append(card(b));
  }
}

function card(b) {
  const el = document.createElement("div");
  el.className = "card";
  el.innerHTML = \`
    <img class="tile" alt="">
    <div class="fields">
      <div class="id"></div>
      <div class="row"><input class="emoji" type="text"><input class="label" type="text"></div>
      <div class="row"><input type="color"><input class="hex" type="text" maxlength="7"></div>
      <div class="previews"><span class="tab"></span><span class="node"></span></div>
      <div class="warn"></div>
    </div>\`;
  const [emoji, label, color, hex] = ["input.emoji", "input.label", "input[type=color]", "input.hex"].map((s) => $(s, el));
  $(".id", el).textContent = b.id;
  emoji.value = b.emoji; label.value = b.label; color.value = b.color; hex.value = b.color;
  const paint = () => {
    $(".tile", el).src = drawTile(b, 144, { rounded: true }).toDataURL();
    const tab = $(".tab", el);
    const fav = document.createElement("img");
    fav.src = drawTile(b, 32, { rounded: true }).toDataURL();
    fav.width = fav.height = 16;
    tab.replaceChildren(fav, " " + b.label);
    const n = $(".node", el);
    n.textContent = b.emoji + " " + b.label;
    n.style.borderColor = b.color;
    n.style.background = "linear-gradient(135deg, color-mix(in srgb, " + b.color + " 16%, #fff), color-mix(in srgb, " + b.color + " 5%, #fff) 70%)";
    const share = lowContrastShare(b.emoji, b.color);
    $(".warn", el).textContent = share > 0.35 ? "Low contrast: " + Math.round(share * 100) + "% of the emoji blends into the colour" : "";
    const o = original.get(b.id);
    const changed = o.emoji !== b.emoji || o.label !== b.label || o.color !== b.color;
    changed ? dirty.add(b.id) : dirty.delete(b.id);
    el.classList.toggle("dirty", changed);
    $("#save").disabled = dirty.size === 0;
  };
  emoji.oninput = () => { b.emoji = emoji.value.trim(); paint(); };
  label.oninput = () => { b.label = label.value; paint(); };
  color.oninput = () => { b.color = color.value; hex.value = color.value; paint(); };
  hex.oninput = () => { if (/^#[0-9a-f]{6}$/i.test(hex.value)) { b.color = hex.value.toLowerCase(); color.value = b.color; paint(); } };
  paint();
  return el;
}

const EMOJI_FONT = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = ([r, g, b], [r2, g2, b2], t) =>
  "rgb(" + [r + (r2 - r) * t, g + (g2 - g) * t, b + (b2 - b) * t].map(Math.round).join(",") + ")";
/** WCAG relative luminance, 0 (black) to 1 (white). */
function luminance([r, g, b]) {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** sRGB → OKLab, so "how different do these look" is a plain distance. */
function oklab([r, g, b]) {
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  [r, g, b] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808667423 * s,
  ];
}

/**
 * Share of the emoji's visible pixels that look nearly the same as the tile
 * colour (OKLab distance under 0.1, lightness and hue together). Above ~35%
 * the emoji starts to melt into its tile.
 */
const lowContrastCache = new Map();
function lowContrastShare(emoji, hex) {
  const key = emoji + hex;
  if (lowContrastCache.has(key)) return lowContrastCache.get(key);
  const ink = emojiInk(emoji);
  const d = ink.canvas.getContext("2d", { willReadFrequently: true }).getImageData(ink.x, ink.y, ink.w, ink.h).data;
  const bg = oklab(rgb(hex));
  let low = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (d[i + 3] < 160) continue;
    n++;
    const p = oklab([d[i], d[i + 1], d[i + 2]]);
    if (Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) < 0.1) low++;
  }
  const share = n ? low / n : 0;
  lowContrastCache.set(key, share);
  return share;
}

/** The emoji drawn large, with the bounding box of its visible pixels. */
const inkCache = new Map();
function emojiInk(emoji) {
  if (inkCache.has(emoji)) return inkCache.get(emoji);
  const N = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = N;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.font = Math.round(N * 0.6) + "px " + EMOJI_FONT;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(emoji, N / 2, N / 2);
  const d = g.getImageData(0, 0, N, N).data;
  let x0 = N, y0 = N, x1 = -1, y1 = -1;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if (d[(y * N + x) * 4 + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  const ink = x1 < 0 ? { canvas, x: 0, y: 0, w: N, h: N } : { canvas, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  inkCache.set(emoji, ink);
  return ink;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/**
 * The home-screen tile: a diagonal gradient of the brand colour with a top
 * sheen and an inner border, and the emoji with a soft shadow. Matches
 * brandTileSvg in packages/ui, which draws the favicons.
 * PNGs are full-bleed (iOS and Android round the corners themselves); the
 * inner border follows their ~22% corner so it sits right after masking.
 */
function drawTile(b, size, { rounded = false } = {}) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const base = rgb(b.color);
  const radius = size * 0.2237;
  if (rounded) { roundRect(g, 0, 0, size, size, radius); g.clip(); }

  const bg = g.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, mix(base, [255, 255, 255], 0.16));
  bg.addColorStop(0.55, b.color);
  bg.addColorStop(1, mix(base, [0, 0, 0], 0.14));
  g.fillStyle = bg;
  g.fillRect(0, 0, size, size);

  const sheen = g.createLinearGradient(0, 0, 0, size * 0.6);
  sheen.addColorStop(0, "rgba(255,255,255,0.14)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = sheen;
  g.fillRect(0, 0, size, size * 0.6);

  const inset = size * 0.035;
  g.lineWidth = Math.max(1, size * 0.022);
  g.strokeStyle = "rgba(255,255,255,0.3)";
  roundRect(g, inset, inset, size - inset * 2, size - inset * 2, radius - inset);
  g.stroke();
  if (rounded) {
    g.lineWidth = Math.max(1, size * 0.02);
    g.strokeStyle = "rgba(0,0,0,0.12)";
    roundRect(g, 0, 0, size, size, radius);
    g.stroke();
  }

  // Draw the emoji's ink, not its text box: glyphs sit at different heights
  // and widths inside their em square, so centre and size by the pixels.
  const ink = emojiInk(b.emoji);
  // Fit the longest side, but cap by area so compact, square emoji don't
  // look heavier than long thin ones.
  const scale = Math.min((size * 0.66) / Math.max(ink.w, ink.h), (size * 0.56) / Math.sqrt(ink.w * ink.h));
  const w = ink.w * scale, h = ink.h * scale;
  g.shadowColor = "rgba(0,0,0,0.18)";
  g.shadowBlur = size * 0.05;
  g.shadowOffsetY = size * 0.02;
  g.imageSmoothingQuality = "high";
  g.drawImage(ink.canvas, ink.x, ink.y, ink.w, ink.h, (size - w) / 2, (size - h) / 2, w, h);
  return c;
}

function png(b, size) {
  return new Promise((r) => drawTile(b, size).toBlob(r, "image/png"));
}

async function post(path, body, type = "application/json") {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": type }, body });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

$("#save").onclick = async () => {
  const changed = brands.filter((b) => dirty.has(b.id));
  $("#save").disabled = true;
  $("#icons").disabled = true;
  try {
    status("Saving " + changed.length + "…");
    await post("/brands", JSON.stringify(changed));
    // Every site's home-screen icons, so new and renamed ones are never missing.
    for (const b of brands.filter((x) => x.site)) {
      for (const size of ICON_SIZES) await post("/icons/" + slug(b.id) + "-" + size + ".png", await png(b, size), "image/png");
    }
    status("Regenerating (mise run formal)…");
    const r = await post("/regen", "{}");
    if (!r.ok) throw new Error(r.log);
    for (const b of changed) original.set(b.id, { ...b });
    dirty.clear();
    render();
    status("Saved " + changed.length + " and regenerated. Rebuild the hub to see it locally.");
    $("#icons").disabled = false;
  } catch (err) {
    status(String(err.message || err), true);
    $("#save").disabled = false;
    $("#icons").disabled = false;
  }
};

$("#icons").onclick = async () => {
  $("#icons").disabled = true;
  try {
    for (const b of brands.filter((x) => x.site))
      for (const size of ICON_SIZES) await post("/icons/" + slug(b.id) + "-" + size + ".png", await png(b, size), "image/png");
    status("Rendered home-screen icons for " + brands.filter((x) => x.site).length + " sites.");
  } catch (err) {
    status(String(err.message || err), true);
  }
  $("#icons").disabled = false;
};

(async () => {
  brands = await (await fetch("/brands")).json();
  for (const b of brands) original.set(b.id, { ...b });
  render();
})();
</script>
</body>
</html>`;
