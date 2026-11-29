import assert from "node:assert/strict";
import test from "node:test";
import {
  fill,
  linearGradient,
  parseTexturePack,
  radialGradient,
  referenceAlphaMap,
  renderTextureRecipe,
} from "../dist/index.js";

test("fill, gradients, and all 18 reference alpha maps produce deterministic RGBA8 surfaces", () => {
  const red = fill("#ff0000", 32);
  assert.equal(red.width, 32);
  assert.equal(red.height, 32);
  assert.deepEqual([...red.data.subarray(0, 4)], [255, 0, 0, 255]);

  for (let i = 0; i < 18; i++) {
    const m = referenceAlphaMap(i, 64);
    assert.equal(m.width, 64);
    assert.equal(m.height, 64);
    const expectedRgb = i < 9 ? 0 : 255;
    assert.equal(m.data[0], expectedRgb);
  }

  // Border map (8) has full alpha on edge and zero in center
  const border = referenceAlphaMap(8, 64);
  assert.equal(border.data[3], 255);
  assert.equal(border.data[(32 * 64 + 32) * 4 + 3], 0);

  const lg = linearGradient(180, "#ffffff", "#000000", 32);
  assert.ok(lg.data[0]! > lg.data[(31 * 32) * 4]!);

  const rg = radialGradient("#ffffff", "#000000", 32);
  assert.ok(rg.data[(16 * 32 + 16) * 4]! > rg.data[0]!);
});

test("parseTexturePack validates schema and renderTextureRecipe composites fill + alpha-map + image layers", async () => {
  const parsed = parseTexturePack({
    version: 1,
    textures: [
      {
        id: "hall-brick-bevel",
        label: "Hall Brick Bevel",
        group: "hall",
        size: 64,
        wadName: "HALL_BRICK",
        layers: [
          { kind: "fill", color: "#6e3222" },
          { kind: "alpha-map", map: 15, opacity: 0.3 },
          { kind: "alpha-map", map: 8, opacity: 0.5 },
        ],
      },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed.textures.length, 1);

  const out = await renderTextureRecipe(parsed.textures[0]!);
  assert.equal(out.width, 64);
  assert.equal(out.height, 64);
  // Edge pixel is darker than center because of black border alpha-map 8
  assert.ok(out.data[0]! < out.data[(32 * 64 + 32) * 4]!);
});
