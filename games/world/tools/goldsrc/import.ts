// Local offline preview. Neither map entities nor their WAD paths are commands
// or filesystem lookups. Only explicit user-supplied archives are opened.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  bspPlayerProfile,
  decodeMipTexture,
  entityValue,
  findMipTexture,
  identifyBsp,
  parseBsp,
  parseWad,
  type ParsedFace,
  type ParsedWorld,
  type Vec3Tuple,
} from "@harrhy/worldview-renderer/core";
import { lights } from "./lights.ts";
import { mesh, point, type Finish } from "./mesh.ts";

function triple(value?: string): Vec3Tuple | undefined {
  const v = value?.trim().split(/\s+/).map(Number);
  if (v && v.length === 3 && v.every(Number.isFinite))
    return [v[0]!, v[1]!, v[2]!];
}
function vec(v: Vec3Tuple) {
  return "vec3(" + v.join(",") + ")";
}

function starts(world: ParsedWorld) {
  const classes = bspPlayerProfile(world.format).spawnClasses;
  const result: string[] = [];
  for (const e of world.entities) {
    if (!classes.has(entityValue(e, "classname")?.toLowerCase() ?? ""))
      continue;
    const origin = triple(entityValue(e, "origin"));
    if (!origin) continue;
    // The GoldSrc standing hull origin is 36 units above its feet.
    const [x, y, z] = point(origin);
    const angle =
      triple(entityValue(e, "angles"))?.[1] ??
      Number(entityValue(e, "angle") ?? 0);
    const yaw = Number.isFinite(angle) ? (angle + 180) % 360 : 180;
    result.push(
      'kind = "spawn" role = "player" pos = ' +
        vec([x, y - 36 / 32, z]) +
        " yaw = " +
        yaw,
    );
  }
  return result;
}

function archive(path: string) {
  const wad = parseWad(readFileSync(path));
  if (wad.version !== 3) throw Error("Expected WAD3: " + basename(path));
  return { name: basename(path), wad };
}
function texture(
  world: ParsedWorld,
  id: number,
  wads: ReturnType<typeof archive>[],
) {
  const m = world.materials[id]!;
  if (m.embeddedTexture)
    return { source: "embedded", bytes: m.embeddedTexture.data };
  for (const { name, wad } of wads) {
    const bytes = findMipTexture(wad, m.name);
    if (bytes) return { source: name, bytes };
  }
}

function surfaces(world: ParsedWorld, wads: ReturnType<typeof archive>[]) {
  const models = new Map<number, ParsedFace[]>();
  const images = new Map<number, ReturnType<typeof texture>>();
  const missing: string[] = [];
  const skip = { hidden: 0, tool: 0, sky: 0, water: 0 };
  for (const face of world.faces) {
    if (!world.models[face.modelIndex]!.visible) {
      skip.hidden++;
      continue;
    }
    if (face.kind === "tool" || face.kind === "sky" || face.kind === "water") {
      skip[face.kind]++;
      continue;
    }
    const list = models.get(face.modelIndex) ?? [];
    list.push(face);
    models.set(face.modelIndex, list);
    const id = face.materialIndex;
    if (images.has(id)) continue;
    const image = texture(world, id, wads);
    images.set(id, image);
    if (!image) missing.push(world.materials[id]!.name);
  }
  const references = world.wadReferences.map((w) => w.basename);
  if (missing.length)
    throw Error(
      "Missing textures " +
        JSON.stringify(missing) +
        ". Declared WADs " +
        JSON.stringify(references) +
        ". Pass WAD3 files explicitly.",
    );
  if (!models.size) throw Error("No visible static surfaces");
  return { models, images, skip, references };
}

function writeMaterials(
  dir: string,
  world: ParsedWorld,
  images: ReturnType<typeof surfaces>["images"],
) {
  const data = join(dir, "data");
  const finishes = new Map<number, Finish>();
  const materials = [];
  for (const [id, image] of images) {
    if (!image) throw Error("Unresolved texture");
    const { width, height, levels, alphaTest } = decodeMipTexture(image.bytes);
    const key = "gs_" + id;
    const path = "data/textures/" + key + ".png";
    execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-n",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgba",
        "-video_size",
        width + "x" + height,
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-update",
        "1",
        join(dir, path),
      ],
      { input: levels[0]!.rgba },
    );
    writeFileSync(
      join(data, "materials", key + ".fmat"),
      '// fbag format:mat version:1\n{ roles = ["wall","prop"] surface = "concrete" textures = { albedo = "' +
        path +
        '" } }\n',
      { flag: "wx" },
    );
    finishes.set(id, { key, width, height });
    materials.push({
      key,
      name: world.materials[id]!.name,
      source: image.source,
      width,
      height,
      alphaTest,
    });
  }
  return { materials, finishes };
}

function writeModels(
  dir: string,
  world: ParsedWorld,
  models: Map<number, ParsedFace[]>,
  finishes: Map<number, Finish>,
  brushes: string[],
) {
  let triangles = 0;
  for (const [id, faces] of models) {
    const model = world.models[id]!;
    const built = mesh(world, faces, finishes);
    if (!built.triangles) continue;
    triangles += built.triangles;
    const file = "data/models/gs_" + id + ".fbmd";
    writeFileSync(join(dir, file), built.data, { flag: "wx" });
    const e =
      model.entityIndex === null
        ? undefined
        : world.entities[model.entityIndex];
    const origin = e ? triple(entityValue(e, "origin")) : undefined;
    brushes.push(
      'kind = "model" model = "res://' +
        file +
        '" pos = ' +
        vec(origin ? point(origin) : [0, 0, 0]) +
        (model.collidable ? ' solid = true collision = "mesh"' : ""),
    );
  }
  if (!triangles) throw Error("No nondegenerate triangles");
  return triangles;
}

export function convert(input: string, output: string, archives: string[]) {
  const raw = readFileSync(input);
  if (identifyBsp(raw)?.format !== "goldsrc-bsp30")
    throw Error("Expected a standard GoldSrc BSP30 map");
  const world = parseBsp(raw);
  const wads = archives.map(archive);
  const { models, images, skip, references } = surfaces(world, wads);
  const illumination = lights(world.entities);
  const brushes = starts(world);
  const spawns = brushes.length;
  if (!spawns) throw Error("No supported player start in map");
  const dir = resolve(output);
  mkdirSync(dir);
  try {
    const template = resolve(import.meta.dirname, "../..");
    for (const path of [
      "game.fproj",
      "program/entry.odin",
      "program/game.kv3",
      "data",
    ]) {
      cpSync(join(template, path), join(dir, path), { recursive: true });
    }
    const data = join(dir, "data");
    mkdirSync(join(data, "maps/goldsrc"));
    mkdirSync(join(data, "textures"), { recursive: true });
    const { materials, finishes } = writeMaterials(dir, world, images);
    const triangles = writeModels(dir, world, models, finishes, brushes);
    const modelCount = brushes.length - spawns;
    brushes.push(...illumination.brushes);
    const map = [
      "// fbag format:map version:1",
      "{",
      '    world = { display_name = "GoldSrc" default_mode = "sandbox" enclosed = true',
      '        sky = { preset = "studio" ' +
        illumination.sun +
        " ambient_energy = 0.09 ambient_color = color(0.52,0.59,0.67,1) fog_density = 0 shadows = true }",
      "        bounds = { min = " +
        vec(point(world.bounds.min)) +
        " max = " +
        vec(point(world.bounds.max)) +
        " }",
      "    }",
      "    brushes = [",
      ...brushes.map((b, i) => "        { id = " + (i + 1) + " " + b + " }"),
      "    ]",
      "}",
      "",
    ];
    writeFileSync(join(data, "maps/goldsrc/map.fmap"), map.join("\n"));
    const report = {
      format: world.format,
      triangles,
      spawns,
      models: modelCount,
      lights: illumination.brushes.length,
      skip,
      references,
      materials,
      sourceHasLighting: world.hasLighting,
      warnings: world.warnings,
      wadWarnings: wads.flatMap(({ wad }) => wad.warnings),
    };
    writeFileSync(
      join(dir, "goldsrc.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    return report;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
if (import.meta.main) {
  try {
    const [input, output, ...wads] = process.argv.slice(2);
    if (!input || !output)
      throw Error(
        "usage: node import.ts MAP.bsp NEW_PROJECT [ARCHIVE.wad ...]",
      );
    const r = convert(input, output, wads);
    console.log(
      r.triangles,
      "triangles,",
      r.models,
      "models,",
      r.materials.length,
      "textures,",
      r.spawns,
      "spawns. See goldsrc.json for omissions. Preview with --map goldsrc.",
    );
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
