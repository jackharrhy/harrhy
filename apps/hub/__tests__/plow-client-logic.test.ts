import assert from "node:assert/strict";
import test from "node:test";
import { ageHours, ago } from "../src/client/plow-ago.ts";
import {
  clampWindow,
  leaderLine,
  MIN_SCALE,
  parseSavedWindows,
  placeBeside,
  windowScale,
} from "../src/client/plow-camera-layout.ts";
import {
  extendTail,
  glide,
  trailLines,
  trimTail,
  type Coord,
} from "../src/client/plow-trail.ts";
import { property } from "./random.ts";

// 11:30 a.m. in St. John's (UTC-3:30), Tuesday 22 December 2026.
const NOW = Date.UTC(2026, 11, 22, 15, 0);
const MIN = 60_000;

test("report ages read as St. John's wall-clock times", () => {
  assert.equal(ago(NOW - 5 * MIN, NOW), "5 min ago (11:25 a.m.)");
  assert.equal(ago(NOW - 10_000, NOW), "1 min ago (11:29 a.m.)");
  assert.equal(ago(NOW - 2 * 60 * MIN, NOW), "2 hrs ago (9:30 a.m.)");
  assert.equal(ago(NOW - 61 * MIN, NOW), "1 hr ago (10:29 a.m.)");
  assert.equal(ago(NOW - 13 * 60 * MIN, NOW), "13 hrs ago (Mon 10:30 p.m.)");
  assert.equal(ago(NOW - 49 * 60 * MIN, NOW), "2 days ago (Sun 10:30 a.m.)");
  assert.equal(
    ago(NOW - 10 * 24 * 60 * MIN, NOW),
    "10 days ago (Dec 12, 11:30 a.m.)",
  );
  // Same UTC day, but already the next day in St. John's: name the weekday.
  assert.equal(
    ago(Date.UTC(2026, 11, 23, 1, 0), Date.UTC(2026, 11, 23, 3, 45)),
    "3 hrs ago (Tue 9:30 p.m.)",
  );
  assert.equal(ageHours(NOW - 90 * MIN, NOW), 1.5);
  for (const missing of [null, undefined, 0, "", "x", -5])
    assert.equal(ageHours(missing, NOW), 99, "no usable time counts as stale");
});

/** "5 min ago (…)" back to minutes. */
function minutesIn(text: string) {
  const [, n, unit] = /^(\d+) (min|hr|hrs|days) ago \(/.exec(text)!;
  return (
    Number(n) *
    ({ min: 1, hr: 60, hrs: 60, days: 1440 } as const)[unit as "min"]
  );
}

test("relative ages stay within rounding of the true age and never go backwards", async () => {
  await property(400, (r) => {
    const ages = Array.from({ length: 8 }, () =>
      r.float(0, 30 * 1440),
    ).toSorted((a, b) => a - b);
    let previous = 0;
    for (const age of ages) {
      const text = ago(NOW - age * MIN, NOW);
      const shown = minutesIn(text);
      const tolerance =
        shown < 60 ? 0.5 : shown < 48 * 60 ? 30.5 : 12 * 60 + 30.5;
      assert.ok(
        Math.abs(shown - Math.max(1, age)) <= tolerance,
        `${age} min shown as ${text}`,
      );
      assert.ok(shown >= previous, `${text} after ${previous} min`);
      previous = shown;
      const hours = Math.round(Math.max(1, Math.round(age)) / 60);
      assert.equal(
        /\(\w{3} \d{1,2}, /.test(text),
        hours >= 168,
        `${text}: dated only after a week`,
      );
    }
  });
});

test("camera windows scale with the map and hide when too small to read", async () => {
  assert.equal(windowScale(12, 12), 1);
  await property(300, (r) => {
    const open = r.float(4, 18);
    const zoom = r.float(0, 22);
    assert.ok(
      Math.abs(windowScale(zoom + 1, open) / windowScale(zoom, open) - 2) <
        1e-9,
    );
    const hidden = windowScale(zoom, open) < MIN_SCALE;
    // log2(1 / 0.15) ≈ 2.74: about three zoom levels out from where it was opened.
    assert.equal(hidden, open - zoom > Math.log2(1 / MIN_SCALE));
  });
});

test("the leader line runs from the camera to the nearest point of its window", async () => {
  await property(500, (r) => {
    const map = { width: r.int(300, 1600), height: r.int(300, 1000) };
    const left = r.float(-200, map.width);
    const top = r.float(-200, map.height);
    const win = {
      left,
      top,
      right: left + r.float(20, 600),
      bottom: top + r.float(20, 500),
    };
    const cam = {
      x: r.float(-100, map.width + 100),
      y: r.float(-100, map.height + 100),
    };
    const hidden = r.bool(0.1);
    const line = leaderLine(cam, win, map, hidden);
    const onScreen =
      cam.x >= 0 && cam.y >= 0 && cam.x <= map.width && cam.y <= map.height;
    const under =
      cam.x >= win.left &&
      cam.x <= win.right &&
      cam.y >= win.top &&
      cam.y <= win.bottom;
    assert.equal(line === null, hidden || !onScreen || under);
    if (!line) return;
    assert.deepEqual([line.x1, line.y1], [cam.x, cam.y]);
    assert.ok(
      line.x2 >= win.left &&
        line.x2 <= win.right &&
        line.y2 >= win.top &&
        line.y2 <= win.bottom,
    );
    const length = Math.hypot(line.x2 - cam.x, line.y2 - cam.y);
    for (let i = 0; i < 20; i++) {
      const px = r.float(win.left, win.right);
      const py = r.float(win.top, win.bottom);
      assert.ok(
        length <= Math.hypot(px - cam.x, py - cam.y) + 1e-9,
        "no point of the window is closer",
      );
    }
  });
});

test("windows are clamped on screen, clear of the panel and dock, and clamping is stable", async () => {
  await property(500, (r) => {
    const layer = {
      left: r.int(0, 50),
      top: r.int(0, 50),
      width: r.int(900, 1800),
      height: r.int(600, 1100),
    };
    const w = r.int(150, 300);
    const h = r.int(120, 260);
    const phone = r.bool(0.3);
    const panel = r.bool(0.8)
      ? phone
        ? {
            left: layer.left,
            top: layer.top,
            width: layer.width,
            height: r.int(40, 120),
          }
        : {
            left: layer.left + layer.width - r.int(220, 360),
            top: layer.top + 8,
            width: r.int(200, 340),
            height: r.int(100, 500),
          }
      : null;
    const dock = r.bool(0.7)
      ? {
          left: layer.left,
          top: layer.top + layer.height - 80,
          width: layer.width,
          height: r.int(40, 70),
        }
      : null;
    const x = r.float(-500, layer.width + 500);
    const y = r.float(-500, layer.height + 500);
    const at = clampWindow(layer, x, y, w, h, panel, dock);
    assert.ok(Number.isInteger(at.x) && Number.isInteger(at.y));
    assert.ok(at.x >= 8 && at.x + w <= layer.width - 8, "inside horizontally");
    assert.ok(at.y >= 8 && at.y + h <= layer.height - 8, "inside vertically");
    if (panel && phone)
      assert.ok(
        at.y >= panel.top + panel.height - layer.top + 8,
        "below the phone panel",
      );
    if (panel && !phone && at.y < panel.top + panel.height - layer.top)
      assert.ok(
        at.x + w + 8 <= panel.left - layer.left,
        "left of the desktop panel",
      );
    if (dock) assert.ok(at.y + h + 8 <= dock.top - layer.top, "above the dock");
    assert.deepEqual(
      clampWindow(layer, at.x, at.y, w, h, panel, dock),
      at,
      "already-clamped windows stay put",
    );
  });
});

test("new windows open beside their camera and step off windows already there", async () => {
  await property(300, (r) => {
    const cam = { x: r.float(0, 1200), y: r.float(0, 800) };
    const w = r.int(150, 300);
    const h = r.int(120, 260);
    const layerWidth = r.int(600, 1600);
    const spots = Array.from({ length: r.int(0, 5) }, (_, i) => ({
      x: cam.x + 28 + 18 * i,
      y: cam.y - h / 2 + 18 * i,
    }));
    const taken = (x: number, y: number) =>
      spots.some((s) => Math.abs(s.x - x) < 12 && Math.abs(s.y - y) < 12);
    const at = placeBeside(cam, w, h, layerWidth, taken);
    assert.ok(!taken(at.x, at.y), "not on top of another window");
    const free = placeBeside(cam, w, h, layerWidth, () => false);
    assert.equal(free.y, cam.y - h / 2, "vertically centred on the camera");
    assert.ok(
      free.x > cam.x || free.x + w < cam.x,
      "beside the camera, never over it",
    );
  });
});

test("saved windows survive junk in storage", async () => {
  const saved = [{ id: "nl511:7", lng: -52.9, lat: 47.5, z: 11.25, w: 300 }];
  assert.deepEqual(parseSavedWindows(JSON.stringify(saved)), saved);
  await property(400, (r) => {
    const raw = r.bool(0.2)
      ? r.string(30, '[]{}",:0aw')
      : JSON.stringify(r.junk(["id", "lng", "lat", "z", "w"]));
    for (const w of parseSavedWindows(raw)) {
      assert.equal(typeof w.id, "string");
      assert.ok([w.lng, w.lat, w.z].every(Number.isFinite));
      assert.ok(Number.isFinite(w.w) && w.w >= 0);
    }
  });
});

const near = (
  r: { float(lo: number, hi: number): number },
  c: Coord,
): Coord => [c[0] + r.float(-0.004, 0.004), c[1] + r.float(-0.004, 0.004)];

/** Drops consecutive repeats (a truck that didn't move). */
const distinct = (path: readonly Coord[]) =>
  path.filter((c, i) => i === 0 || String(c) !== String(path[i - 1]));

test("a gliding truck's trail ends at the truck even when the server already has its next point", () => {
  const a: Coord = [-52.7, 47.56];
  const b: Coord = [-52.701, 47.561];
  const c: Coord = [-52.702, 47.562];
  // The truck is gliding from b to c, and a refresh just returned a route ending at c.
  const recorded = [[a, b, c]];
  const tail = trimTail([c], c);
  assert.deepEqual(tail, []);
  const tip = glide(b, c, 0.5);
  const [line] = trailLines(recorded, tail, true, tip);
  assert.deepEqual(
    line,
    [a, b, tip],
    "the line stops at the truck instead of running to c and back",
  );
});

test("simulated live updates, refreshes and animation frames never draw the trail past the truck", async () => {
  await property(300, (r) => {
    const truth: Coord[] = [[r.float(-53, -52), r.float(47, 48)]];
    let recorded: Coord[][] = [];
    let tail: Coord[] = [];
    let gliding = false;
    let from: Coord | undefined;
    /** Animation progress since the last update; frames only move it forward. */
    let k = 1;
    let polled = 0;
    let target = truth[0]!;
    for (let step = 0; step < 40; step++) {
      const roll = r.next();
      if (roll < 0.45) {
        // A live position: stays put sometimes, occasionally jumps across town.
        from = target;
        k = 0;
        target = r.bool(0.2)
          ? target
          : r.bool(0.05)
            ? [target[0] + 0.5, target[1]]
            : near(r, target);
        truth.push(target);
        const next = extendTail(tail, recorded.at(-1)?.at(-1), target);
        if (next) {
          tail = next;
          gliding = true;
        }
      } else if (roll < 0.6) {
        // The server's copy only grows: it has everything up to some recent poll.
        polled = r.int(Math.max(polled, truth.length - 3), truth.length - 1);
        const upTo = polled;
        const route = truth.slice(0, upTo + 1);
        recorded = route.length > 1 ? [route] : [];
        tail = trimTail(tail, recorded.at(-1)?.at(-1));
      } else {
        k = r.bool(0.3) ? 1 : r.float(k, 1);
        const tip = glide(from, target, k);
        if (k >= 1) gliding = false;
        const lines = trailLines(recorded, tail, gliding, tip);
        const line = lines.at(-1);
        if (!line) {
          assert.equal(recorded.length, 0);
          continue;
        }
        assert.deepEqual(
          line.at(-1),
          tip,
          "the trail ends where the truck is drawn",
        );
        const moving = tip[0] !== target[0] || tip[1] !== target[1];
        if (moving && line.length > 1)
          assert.notDeepEqual(
            line.at(-2),
            target,
            "and never runs ahead to where it is heading",
          );
        if (!gliding && recorded.length)
          assert.deepEqual(
            distinct(line),
            distinct(truth),
            "once the truck arrives, the trail is its whole route: nothing lost, nothing doubled",
          );
      }
    }
  });
});

test("gliding eases along the straight line and snaps big jumps", async () => {
  await property(300, (r) => {
    const from: Coord = [r.float(-53, -52), r.float(47, 48)];
    const to = near(r, from);
    const k1 = r.float(0, 1);
    const k2 = r.float(k1, 1);
    const p1 = glide(from, to, k1);
    const p2 = glide(from, to, k2);
    const t = (p: Coord) =>
      Math.abs(to[0] - from[0]) > Math.abs(to[1] - from[1])
        ? (p[0] - from[0]) / (to[0] - from[0])
        : (p[1] - from[1]) / (to[1] - from[1]);
    assert.ok(
      t(p1) >= -1e-9 && t(p1) <= t(p2) + 1e-9 && t(p2) <= 1 + 1e-9,
      "moves forward along the segment",
    );
    assert.deepEqual(glide(from, to, 1), to);
    assert.deepEqual(
      glide(from, [from[0] + 0.03, from[1]], k1),
      [from[0] + 0.03, from[1]],
      "jumps snap",
    );
    assert.deepEqual(
      glide(undefined, to, k1),
      to,
      "new vehicles appear in place",
    );
  });
});
