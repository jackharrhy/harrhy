import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  makeBsp,
  makeMipTexture,
  makeWad,
} from "../../../../packages/maps-renderer/__tests__/fixtures.ts";
import { convert } from "./import.ts";
import { Part } from "./mesh.ts";
import { parseBsp, BSP_VERTEX_STRIDE } from "@harrhy/worldview-renderer/core";

function sample(t: TestContext, embedded: boolean, reverse = false) {
  const dir = mkdtempSync(join(tmpdir(), "gs-map-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, "test.bsp"),
    out = join(dir, "world"),
    wad = join(dir, "input.wad");
  const texture = makeMipTexture(30, embedded ? "{grate" : "brick");
  const bsp = makeBsp({
    textureRecords: [texture],
    embeddedTexture: embedded,
    entityText:
      '{"classname" "worldspawn" "wad" "C:\\maps\\input.wad"}\n' +
      '{"classname" "info_player_deathmatch" "origin" "8 8 36" "angles" "0 90 0"}\n' +
      '{"classname" "light" "origin" "32 64 96" "_light" "255 128 0 100"}\n' +
      '{"classname" "light" "origin" "0 0 0" "spawnflags" "1"}\n' +
      '{"classname" "light_spot" "origin" "128 0 0" "pitch" "-90" "_cone2" "38"}\n' +
      '{"classname" "light_environment" "angle" "40" "pitch" "-60" "_light" "255 255 255 255"}\n' +
      '{"classname" "info_player_coop" "origin" "0 8 36"}\0',
  });
  const bytes = new DataView(bsp.buffer);
  const lump = (i: number) => bytes.getUint32(4 + i * 8, true);
  bytes.setFloat32(lump(1) + 8, 1, true);
  bytes.setUint16(lump(7) + 2, Number(reverse), true);
  writeFileSync(input, bsp);
  writeFileSync(wad, makeWad(3, texture, "BRICK"));
  return { input, out, wad };
}
function alpha(out: string) {
  const pixels = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-i",
    join(out, "data/textures/gs_0.png"),
    "-pix_fmt",
    "rgba",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  return pixels[16 * 16 * 4 - 1];
}
test("BSP30 file with an external texture and both deathmatch and cooperative starts", (t) => {
  const { input, out, wad } = sample(t, false);
  assert.throws(
    () => convert(input, out, []),
    /Missing textures.*brick.*input.wad/,
  );
  assert.equal(existsSync(out), false);
  const result = convert(input, out, [wad]);
  assert.equal(result.spawns, 2);
  assert.equal(result.triangles, 2);
  assert.equal(result.materials[0]?.source, "input.wad");
  assert.equal(alpha(out), 255);
  const file = join(out, "data/maps/goldsrc/map.fmap");
  const map = readFileSync(file, "utf8");
  assert.match(map, /pos = vec3\(0.25,0,0.25\) yaw = 270/);
  assert.match(map, /solid = true collision = "mesh"/);
  assert.equal(result.lights, 2);
  assert.match(map, /sun_energy = 1 .*sun_yaw = 40 sun_pitch = 60/);
  assert.match(
    map,
    /pos = vec3\(2,3,1\) light_type = "omni" color = color\(1\.00000,0\.50196,0\.00000,1\) energy = 4 .*shadows = true/,
  );
  assert.match(map, /light_type = "spot" rot = vec3\(90,0,0\) spot_angle = 38/);
  assert.throws(() => convert(input, out, [wad]), /EEXIST/);
  assert.equal(readFileSync(file, "utf8"), map);
});
test("embedded masked texture, signed back plane, axis conversion and UVs", (t) => {
  const { input, out, wad } = sample(t, true, true);
  const result = convert(input, out, [wad]);
  assert.equal(result.materials[0]?.source, "embedded");
  assert.equal(alpha(out), 0);
  const bytes = readFileSync(join(out, "data/models/gs_0.fbmd"));
  assert.equal(bytes.toString("ascii", 0, 4), "FBMD");
  const start = 20 + bytes.readUInt32LE(12);
  const v = (i: number, j: number) => bytes.readFloatLE(start + 36 * i + 4 * j);
  assert.equal(v(0, 4), -1);
  assert.equal(v(1, 2), 0.5);
  assert.equal(v(1, 6), 1);
  assert.equal(v(2, 7), 1);
  const idx = start + 4 * 36;
  assert.deepEqual(
    Array.from({ length: 7 }, (_, i) => bytes.readUInt32LE(idx + 4 * i)),
    [6, 0, 2, 1, 0, 3, 2],
  );
});
test("reject other families before creating a project", (t) => {
  const { input, out } = sample(t, true);
  writeFileSync(input, makeBsp({ version: 29 }));
  assert.throws(() => convert(input, out, []), /BSP30/);
  assert.equal(existsSync(out), false);
});

test("lightmap coordinates survive the standard 36-byte mesh upload", (t) => {
  const { input } = sample(t, true);
  const world = parseBsp(readFileSync(input));
  const face = world.faces[0]!;
  const first = world.indices[face.firstIndex]!;
  const page = { width: 283, height: 2048 };
  const part = new Part();
  world.vertices[first * BSP_VERTEX_STRIDE + 5] = 132.5;
  world.vertices[first * BSP_VERTEX_STRIDE + 6] = 1637.5;
  part.add(world, face, { key: "test", width: 16, height: 16 }, page);
  const upload = part.upload(1);
  assert.equal(upload.vertices.length, upload.vertexCount * 36);
  const vertex = new DataView(upload.vertices.buffer);
  for (const [offset, size, expected] of [
    [32, page.width, 132.5],
    [34, page.height, 1637.5],
  ] as const) {
    const decoded = (vertex.getUint16(offset, true) * size) / 65535;
    assert.ok(Math.abs(decoded - expected) <= size / (2 * 65535));
  }
});

test("off-plane T-junction with zero projected area leaves the remaining triangle intact", (t) => {
  const { input } = sample(t, true);
  const world = parseBsp(readFileSync(input));
  const face = world.faces[0]!;
  const b = world.indices[face.firstIndex + 1]!;
  world.vertices.set([8, 8, 0.00001], b * BSP_VERTEX_STRIDE);
  const part = new Part();
  part.add(world, face, { key: "test", width: 16, height: 16 });
  assert.equal(part.upload(1).indexCount, 3);
});
