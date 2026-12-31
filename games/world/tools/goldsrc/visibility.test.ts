import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeBsp,
  makeSprite,
} from "../../../../packages/maps-renderer/__tests__/fixtures.ts";
import {
  parseBsp,
  touchesVisibleLeaf,
  visibleWorldSet,
} from "@harrhy/worldview-renderer/core";
import { visibilityCache } from "./viewer/visibility.ts";
import { createGlows, glare, glowVisible } from "./viewer/glow.ts";
import type { MeshDraw } from "../../../../computer/hosts/web/src/protocol.ts";

const world = parseBsp(makeBsp({ visibility: true, faceCopies: 2 }));

test("brush bounds can straddle the x=8 split with their center in solid", () => {
  const vis = visibleWorldSet(world.trace, world.visibility, [20, 0, 0])!;
  assert.deepEqual([...vis.faces], [1, 0]);
  const touches = (x: number) =>
    touchesVisibleLeaf(world.trace!, vis.leaves, {
      min: [-10, 0, 0],
      max: [x, 1, 1],
    });
  assert.equal(touches(10), true);
  assert.equal(touches(0), false);
  assert.equal(
    touchesVisibleLeaf(world.trace!, new Uint8Array([0]), {
      min: [9, 0, 0],
      max: [12, 1, 1],
    }),
    false,
  );
});

test("a mixed batch compacts once per leaf and restores its indices when visibility is unavailable", () => {
  const indices = new Uint32Array([3, 4, 5, 0, 1, 2]);
  const mesh = {
    id: 1,
    firstVertex: null,
    vertexCount: 6,
    indexCount: 6,
    vertices: new Uint8Array(216),
    indices: new Uint8Array(indices.buffer),
  };
  const draw = { run: {} } as MeshDraw;
  const select = visibilityCache(world, [
    {
      mesh,
      draw,
      spans: [
        { model: 0, face: 1, end: 3 },
        { model: 0, face: 0, end: 6 },
      ],
    },
  ]);
  for (let i = 0; i < 2; i++) {
    const a = select([12, 0, 0]);
    assert.equal(a.triangles, 1);
    assert.equal(a.changed.length, 1);
    assert.deepEqual(draw.run!.geometry, [0, 3, 0]);
    assert.deepEqual(
      [...new Uint32Array(mesh.indices.buffer).slice(0, 3)],
      [0, 1, 2],
    );
    assert.equal(select([15, 0, 0]).changed.length, 0);
    assert.equal(select([0, 0, 0]).triangles, 2);
    assert.deepEqual(new Uint32Array(mesh.indices.buffer), indices);
  }
  assert.equal(select([15, 0, 0], false).triangles, 2);
});

test("glare dims with distance, respects no-dissipation and allows an eight-unit surface tolerance", () => {
  assert.deepEqual(glare(200, false), { alpha: 0.475, scale: 1 });
  assert.deepEqual(glare(1000, true), { alpha: 1, scale: 1 });
  assert.equal(glowVisible(world.trace, [20, 0, 0], [6, 0, 0], 14), true);
  assert.equal(glowVisible(world.trace, [20, 0, 0], [-10, 0, 0], 30), false);
});

test("the glow draw uses the supplied sprite, faces the camera and disappears behind a wall", () => {
  const entities = ["24 0 0", "-10 0 0"].map((origin) => ({
    classname: "env_glow",
    model: "sprites/Glow.spr",
    rendercolor: "240 87 161",
    renderamt: "240",
    rendermode: "3",
    origin,
  }));
  const glows = createGlows(
    { ...world, entities },
    new Map([["glow.spr", makeSprite({ textureFormat: 1 })]]),
    () => 1,
    () => 2,
    3,
  );
  assert.equal(glows.count, 2);
  const draws: MeshDraw[] = [];
  const cam = {
    position: [12, 0, 0] as const,
    yaw: 0,
    pitch: 0,
    fieldOfView: 68,
  };
  glows.append(cam, draws);
  assert.equal(draws.length, 1);
  assert.equal(draws[0]!.texId, 2);
  assert.deepEqual(
    Array.from(draws[0]!.instances.subarray(40, 44)),
    [240, 87, 161, 255],
  );
  draws.length = 0;
  glows.append({ ...cam, yaw: Math.PI }, draws);
  assert.equal(draws.length, 0);
});
