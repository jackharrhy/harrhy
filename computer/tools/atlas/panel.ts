import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readdirSync,
  statSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { download, pixel } from "./survey.ts";
type Generate = (
  name: string,
  lat: number,
  lon: number,
  size: number,
) => Promise<{ path: string; dir: string }>;
const tiles = resolve("target/atlas-tiles");
async function tile(z: number, x: number, y: number) {
  const n = 2 ** z;
  if (y < 0 || y >= n) return;
  x = (x + n) % n;
  const path = join(tiles, [z, x, y].join("-") + ".png");
  if (!existsSync(path) || Date.now() - statSync(path).mtimeMs > 604800000) {
    const png = await download(
      "https://tile.openstreetmap.org/" + [z, x, y].join("/") + ".png",
    );
    writeFileSync(path, png);
  }
  return loadImage(path);
}
export async function panel(
  generate: Generate,
  open: (name: string) => Promise<void>,
  maps: string,
) {
  const session = mkdtempSync(resolve("target/atlas-session-"));
  mkdirSync(tiles, { recursive: true });
  const file = (n: string) => join(session, n);
  const events = file("events");
  writeFileSync(events, "");
  writeFileSync(
    file("boot.kv3"),
    '{ program = "stitch" route = "/tiles/atlas" }',
  );
  const saved = () =>
    existsSync(maps)
      ? readdirSync(maps)
          .filter(
            (n) =>
              /^[\w-]+$/.test(n) &&
              existsSync(join(maps, n, "survey.json")) &&
              existsSync(join(maps, n, "map.fmap")),
          )
          .sort(
            (a, b) =>
              statSync(join(maps, b)).mtimeMs - statSync(join(maps, a)).mtimeMs,
          )
      : [];
  let lat = 47.56055,
    lon = -52.7112,
    size = 320,
    z = 17,
    dirty = true,
    busy = false,
    status = "",
    recent = saved(),
    selected = 0;
  let down: number[] | undefined,
    closed = false;
  const canvas = createCanvas(960, 576),
    ctx = canvas.getContext("2d");
  const cx = 344,
    cy = 288;
  const ink = "#142e36",
    green = "#11695c",
    muted = "#506269",
    paper = "#f7f8f4";
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  function text(
    x: number,
    y: number,
    s: string,
    sz = 15,
    color = ink,
    bold = false,
  ) {
    ctx.fillStyle = color;
    ctx.font = (bold ? "bold " : "") + sz + "px Arial";
    ctx.fillText(s, x, y);
  }
  const span = () =>
    (size * 2 ** z) / (156543.033928 * Math.cos((lat * Math.PI) / 180));
  function showSurvey() {
    const metadata = JSON.parse(
      readFileSync(join(maps, recent[selected], "survey.json"), "utf8"),
    );
    if (
      !Number.isFinite(metadata.lat) ||
      !Number.isFinite(metadata.lon) ||
      !Number.isFinite(metadata.size)
    )
      return;
    lat = metadata.lat;
    lon = metadata.lon;
    size = metadata.size;
    z = 19;
    while (z > 2 && span() > 506) z--;
  }
  if (recent.length) showSurvey();
  let view = "";
  const map = createCanvas(688, 576),
    base = map.getContext("2d");
  async function paint() {
    dirty = false;
    const [px, py] = pixel(lat, lon, z),
      edge = span();
    const current = [lat, lon, z].join(",");
    if (current !== view) {
      view = current;
      base.fillStyle = "#d6ddd9";
      base.fillRect(0, 0, 688, 576);
      for (
        let i = Math.floor((px - cx) / 256);
        i <= Math.floor((px + cx) / 256);
        i++
      )
        for (
          let j = Math.floor((py - cy) / 256);
          j <= Math.floor((py + cy) / 256);
          j++
        ) {
          try {
            const image = await tile(z, i, j);
            if (image)
              base.drawImage(
                image,
                Math.round(cx + i * 256 - px),
                Math.round(cy + j * 256 - py),
              );
          } catch {
            status = "Map tile unavailable";
          }
        }
    }
    ctx.drawImage(map, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 688, 576);
    ctx.clip();
    ctx.fillStyle = "#122e3966";
    ctx.beginPath();
    ctx.rect(0, 0, 688, 576);
    ctx.rect(cx - edge / 2, cy - edge / 2, edge, edge);
    ctx.fill("evenodd");
    ctx.strokeStyle = green;
    ctx.lineWidth = 3;
    ctx.strokeRect(cx - edge / 2, cy - edge / 2, edge, edge);
    for (const i of [-1, 1])
      for (const j of [-1, 1])
        box(cx + (i * edge) / 2 - 6, cy + (j * edge) / 2 - 6, 12, 12, green);
    box(cx - 8, cy - 1, 16, 2, ink);
    box(cx - 1, cy - 8, 2, 16, ink);
    ctx.restore();
    box(14, 16, 42, 84, ink);
    text(28, 45, "+", 23, paper);
    text(28, 86, "−", 23, paper);
    box(0, 548, 688, 28, ink);
    text(
      14,
      567,
      "Click to centre   /   Drag to pan   /   Scroll to zoom",
      13,
      paper,
    );
    text(471, 567, "© OpenStreetMap contributors", 13, paper);
    box(688, 0, 272, 576, paper);
    text(708, 44, "Atlas", 29, ink, true);
    text(882, 42, "WORLD", 13, green, true);
    text(708, 90, "SURVEY WIDTH", 12, muted, true);
    box(708, 104, 232, 44, "#e3ebe6");
    text(725, 133, "−", 23);
    text(790, 133, size + " m", 18, ink, true);
    text(910, 133, "+", 23);
    text(708, 183, lat.toFixed(6) + "°,  " + lon.toFixed(6) + "°", 15);
    text(708, 213, "OSM roads and building parts", 14, muted);
    text(708, 236, "Overture building infill", 14, muted);
    text(708, 259, "LiDAR or coarse terrain", 14, muted);
    box(708, 285, 232, 44, busy || edge > 552 ? muted : green);
    text(
      724,
      313,
      busy ? "Importing…" : edge > 552 ? "Zoom out to fit" : "Create World map",
      16,
      paper,
      true,
    );
    text(709, 353, status.slice(0, 31), 13, muted);
    box(708, 378, 232, 1, "#ccd6ce");
    text(708, 409, "SAVED SURVEYS", 12, muted, true);
    if (recent.length) {
      text(711, 447, "‹", 22);
      text(741, 445, recent[selected].slice(0, 21), 15, ink, true);
      text(927, 447, "›", 22);
      box(708, 468, 232, 44, ink);
      text(726, 496, "Open in World editor", 16, paper, true);
    } else text(708, 449, "No surveys saved yet", 14, muted);
    if (recent.length) text(708, 552, "Show Blender file  ↗", 14, green, true);
    writeFileSync(file("temp"), ctx.getImageData(0, 0, 960, 576).data);
    renameSync(file("temp"), file("panel"));
    if (process.env.ATLAS_CAPTURE)
      writeFileSync(
        resolve("target/atlas-panel.png"),
        canvas.toBuffer("image/png"),
      );
  }
  function event([kind, x, y, wheel]: number[]) {
    if (busy) return;
    if (kind === 1) {
      down = [x, y];
      return;
    }
    if (kind === 4) {
      down = undefined;
      return;
    }
    const zoom = (d: number) => {
      z = Math.max(2, Math.min(19, z + d));
    };
    if (wheel && x < 688) {
      zoom(wheel);
      dirty = true;
      return;
    }
    if (kind !== 2 || !down) return;
    const [u, v] = down;
    down = undefined;
    dirty = true;
    status = "";
    if (u < 688) {
      if (u >= 14 && u < 56 && v >= 16 && v <= 100) zoom(v < 58 ? 1 : -1);
      else if (
        Math.abs(Math.abs(u - cx) - span() / 2) < 15 &&
        Math.abs(Math.abs(v - cy) - span() / 2) < 15
      )
        size = Math.max(
          16,
          4 *
            Math.round(
              (Math.max(Math.abs(x - cx), Math.abs(y - cy)) * size) /
                span() /
                2,
            ),
        );
      else {
        const [a, b] = pixel(lat, lon, z),
          k = 128 * 2 ** z,
          drag = Math.hypot(x - u, y - v) > 5;
        lon = (((a + (drag ? u - x : u - cx)) / (2 * k) + 1) % 1) * 360 - 180;
        lat = Math.max(
          -80,
          Math.min(
            84,
            (Math.atan(
              Math.sinh(Math.PI * (1 - (b + (drag ? v - y : v - cy)) / k)),
            ) *
              180) /
              Math.PI,
          ),
        );
      }
    } else if (u >= 708 && u <= 940) {
      if (v >= 104 && v <= 148)
        size = Math.max(
          16,
          4 * Math.round((size * (u > 825 ? 1.25 : 0.8)) / 4),
        );
      if (v >= 285 && v <= 329 && span() <= 552) {
        const id = "atlas-" + Date.now();
        busy = true;
        generate(id, lat, lon, size)
          .then(() => {
            recent = saved();
            selected = recent.indexOf(id);
            status = "Saved map and Blender GLB";
          })
          .catch((err) => {
            console.error(err);
            status = "Import failed. See terminal.";
          })
          .finally(() => {
            busy = false;
            dirty = true;
          });
      }
      if (recent.length && v >= 416 && v <= 459) {
        selected =
          (selected + recent.length + (u < 824 ? -1 : 1)) % recent.length;
        showSurvey();
      }
      if (recent.length && v >= 525) {
        const dir = join(maps, recent[selected]),
          glb = join(dir, "atlas.glb");
        const [cmd, ...args] =
          process.platform === "darwin"
            ? ["open", "-R", glb]
            : process.platform === "win32"
              ? ["explorer.exe", dir]
              : ["xdg-open", dir];
        spawn(cmd, args).on("error", () => {
          status = "Could not reveal file";
          dirty = true;
        });
      }
      if (recent.length && v >= 468 && v <= 512)
        open(recent[selected]).catch((err) => {
          console.error(err);
          status = "Could not open player";
          dirty = true;
        });
    }
  }
  try {
    await paint();
    const capture = process.env.ATLAS_CAPTURE;
    const child = spawn(
      resolve("target/desktop/player"),
      ["--boot", file("boot.kv3"), ...(capture ? ["--headless", "40"] : [])],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          ATLAS_SESSION: session,
          // The picker opens one local pane with no restorable rack.
          COMPUTER_STITCH_PROFILE: "",
          ...(capture ? { COMPUTER_CAPTURE_BGRA: resolve(capture) } : {}),
        },
      },
    );
    let error: Error | undefined;
    child.once("error", (e) => {
      closed = true;
      error = e;
    });
    child.once("exit", (code) => {
      closed = true;
      if (code) error = Error("Stitch exited " + code);
    });
    let offset = 0;
    while (!closed) {
      if (statSync(events).size > offset) {
        const input = readFileSync(events, "utf8");
        const end = input.lastIndexOf("\n") + 1;
        for (const line of input.slice(offset, end).split("\n"))
          if (line) event(line.split(" ").map(Number));
        offset = end;
      }
      if (dirty) await paint();
      await pause(32);
    }
    if (error) throw error;
  } finally {
    rmSync(session, { recursive: true, force: true });
  }
}
