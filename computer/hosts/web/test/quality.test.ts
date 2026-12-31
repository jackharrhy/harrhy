import { expect, test } from "vitest";
import { sessionCore } from "../src/session.ts";
import { viewerQuality } from "../src/quality.ts";

test("quality belongs to one 3D viewer and survives desktop focus", () => {
  const device = { features: new Set() } as unknown as GPUDevice;
  const viewer = viewerQuality(sessionCore(), device);
  const other = viewerQuality(sessionCore(), device);
  const size = () => Array.from(viewer.size(1920, 1080));
  const click = (y: number) => {
    for (const kind of [1, 2])
      expect(
        viewer.input(
          {
            type: "ptr",
            x: 120,
            y,
            kind,
            buttons: kind === 1 ? 1 : 0,
            dx: 0,
            dy: 0,
            wx: 0,
            wy: 0,
          },
          1920,
          1080,
        ),
      ).toBe(true);
  };
  expect(viewer.core.quality_auto()).toBe(1);
  expect(viewer.sample()).toBeUndefined();
  expect(size()).toEqual([1920, 1080]);
  viewer.scene(true);
  viewer.release();
  click(38);
  click(115);
  expect(size()).toEqual([1280, 720]);
  expect(Array.from(other.size(1920, 1080))).toEqual([1920, 1080]);
  viewer.scene(false);
  expect(viewer.core.quality_layout(1920, 1080)).toBe(0);
  expect(
    viewer.input({ type: "key", code: 41, state: 1, mods: 0 }, 1920, 1080),
  ).toBe(false);
  viewer.scene(true);
  expect(size()).toEqual([1280, 720]);
  viewer.release();
  click(38);
  click(78);
  expect(size()).toEqual([1920, 1080]);
  for (let i = 0; i < 6; i++) viewer.core.quality_sample(1920, 1080, 20);
  expect(size()).toEqual([1760, 990]);
});
