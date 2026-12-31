import {
  entityValue,
  parseGoldSrcSprite,
  spriteReference,
  traceWorldSegment,
  type ParsedWorld,
  type Vec3Tuple,
} from "@harrhy/worldview-renderer/core";
import type { MeshDraw } from "../../../../../computer/hosts/web/src/protocol.ts";
import { Part, point } from "../mesh.ts";
import type { Camera } from "./preview.ts";

function triple(value: string | undefined): Vec3Tuple | undefined {
  const v = value?.trim().split(/\s+/).map(Number);
  if (v?.length === 3 && v.every(Number.isFinite)) return [v[0]!, v[1]!, v[2]!];
}

// GoldSrc mode 3 is a glare with a visibility ray and constant angular
// size. No-dissipation (renderfx 14) leaves the world-space size intact.
export function glare(distance: number, fixed: boolean) {
  if (fixed) return { scale: 1, alpha: 1 };
  return {
    scale: distance / 200,
    alpha: Math.max(0.05, Math.min(1, 19000 / (distance * distance))),
  };
}

export function glowVisible(
  trace: ParsedWorld["trace"],
  eye: Vec3Tuple,
  origin: Vec3Tuple,
  distance: number,
) {
  if (distance <= 8) return true;
  const t = 8 / distance;
  const end: Vec3Tuple = [
    origin[0] + (eye[0] - origin[0]) * t,
    origin[1] + (eye[1] - origin[1]) * t,
    origin[2] + (eye[2] - origin[2]) * t,
  ];
  return !traceWorldSegment(trace, eye, end).blocked;
}

export function createGlows(
  world: ParsedWorld,
  files: ReadonlyMap<string, Uint8Array>,
  addMesh: (part: Part) => number,
  upload: (w: number, h: number, data: Uint8Array) => number,
  blank: number,
) {
  const assets = new Map<string, { meshId: number; texId: number }>();
  const missing = new Set<string>();
  const lights: {
    origin: Vec3Tuple;
    scale: number;
    opacity: number;
    fixed: boolean;
    draw: MeshDraw;
    instance: Float32Array;
  }[] = [];
  for (const entity of world.entities) {
    const value = (key: string) => entityValue(entity, key);
    const kind = value("classname");
    if (
      (kind !== "env_glow" && kind !== "env_sprite") ||
      Number(value("rendermode")) !== 3
    )
      continue;
    if (
      kind === "env_sprite" &&
      value("targetname") &&
      !(Number(value("spawnflags")) & 1)
    )
      continue;
    const origin = triple(value("origin")),
      ref = spriteReference(value("model") ?? "");
    if (!ref || !origin) continue;
    let asset = assets.get(ref.basename);
    if (!asset) {
      const file = files.get(ref.basename);
      if (!file) {
        missing.add(ref.basename);
        continue;
      }
      const sprite = parseGoldSrcSprite(file);
      if (
        sprite.orientation !== 2 ||
        sprite.frames.length !== 1 ||
        sprite.frames[0]!.frames.length !== 1
      ) {
        throw Error(
          "Expected single-frame view-parallel glow: " + ref.basename,
        );
      }
      const {
        width,
        height,
        origin: [x, y],
        rgba,
      } = sprite.frames[0]!.frames[0]!;
      const part = new Part();
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        part.vertices.push(
          -(x + width * u) / 32,
          (y - height * v) / 32,
          0,
          0,
          0,
          -1,
          u,
          v,
        );
      }
      part.indices.push(0, 2, 1, 0, 3, 2);
      asset = { meshId: addMesh(part), texId: upload(width, height, rgba) };
      assets.set(ref.basename, asset);
    }
    const instance = new Float32Array(12);
    instance.set(point(origin));
    const color = triple(value("rendercolor"));
    const tint = new Uint8ClampedArray(instance.buffer, 40, 4);
    tint.set(color?.some(Boolean) ? color : [255, 255, 255]);
    tint[3] = 255;
    const draw: MeshDraw = {
      ...asset,
      view: null,
      sceneLighting: [],
      indices: null,
      count: 1,
      instances: new Uint8Array(instance.buffer),
      flags: 64 | 8 | 16,
      layerMask: 1,
      run: {
        program: 1,
        indirect: false,
        samplers: [3, 0],
        inputs: [blank, 0],
        args: [0, 0, 2, 1],
      },
    };
    const amount = Number(value("renderamt") ?? 0),
      scale = Number(value("scale") ?? 1);
    if (!Number.isFinite(amount) || !Number.isFinite(scale) || amount <= 0)
      continue;
    lights.push({
      origin,
      scale: scale || 1,
      opacity: Math.min(amount / 255, 1),
      fixed: Number(value("renderfx")) === 14,
      draw,
      instance,
    });
  }
  function append(camera: Camera, draws: MeshDraw[]) {
    const { position: eye, yaw, pitch } = camera;
    const cy = Math.cos(yaw / 2),
      sy = Math.sin(yaw / 2),
      cp = Math.cos(pitch / 2),
      sp = Math.sin(pitch / 2);
    for (const l of lights) {
      const dx = l.origin[0] - eye[0],
        dy = l.origin[1] - eye[1],
        dz = l.origin[2] - eye[2];
      const dist = Math.hypot(dx, dy, dz);
      if (
        (dx * Math.cos(yaw) + dy * Math.sin(yaw)) * Math.cos(pitch) +
          dz * Math.sin(pitch) <=
          0 ||
        !glowVisible(world.trace, eye, l.origin, dist)
      )
        continue;
      const { scale, alpha } = glare(dist, l.fixed);
      l.instance.set([-cy * sp, sy * cp, sy * sp, cy * cp], 3);
      l.instance.fill(l.scale * scale, 7, 10);
      l.draw.run!.args[3] = alpha * l.opacity;
      draws.push(l.draw);
    }
  }
  return { append, missing: [...missing], count: lights.length };
}
