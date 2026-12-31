// FBMD v1 matches computer/engine/compiler/model.odin. BSP face normals
// survive material sorting and let us correct winding even on split planes.
import {
  BSP_VERTEX_STRIDE,
  type ParsedFace,
  type ParsedWorld,
  type Vec3Tuple,
} from "@harrhy/worldview-renderer/core";

export function point([x, y, z]: Vec3Tuple): Vec3Tuple {
  return [y / 32, z / 32, x / 32];
}
export interface Finish {
  key: string;
  width: number;
  height: number;
}

function position(world: ParsedWorld, index: number): Vec3Tuple {
  const v = world.vertices,
    i = index * BSP_VERTEX_STRIDE;
  return [v[i]!, v[i + 1]!, v[i + 2]!];
}
function difference(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export class Part {
  // Only the lightmapped viewer needs UV2. FBMD finish meshes retain white vertex tint.
  private uv2: number[] = [];
  vertices: number[] = [];
  indices: number[] = [];
  add(
    world: ParsedWorld,
    face: ParsedFace,
    finish: Finish,
    page?: { width: number; height: number },
  ) {
    const first = face.firstIndex;
    const start = world.indices[first]!;
    const origin = position(world, start);
    const base = this.vertices.length / 8;
    // Worldview emits a contiguous vertex run per face and a triangle fan.
    // Split edges on that fan can be collinear.
    const normal = face.normal;
    const before = this.indices.length;
    for (let k = first; k < first + face.indexCount; k += 3) {
      const b = world.indices[k + 1]!,
        c = world.indices[k + 2]!;
      const n = cross(
        difference(position(world, b), origin),
        difference(position(world, c), origin),
      );
      if (Math.hypot(...n) === 0) continue;
      if (!normal || Math.hypot(...normal) === 0)
        throw Error("Missing plane normal on face " + face.sourceIndex);
      const dot = n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2];
      // T-junction splits can be off-plane by a few ulps. Their 3D cross
      // product survives even though their area on the BSP plane is zero.
      if (dot === 0) continue;
      this.indices.push(
        base,
        base + (dot > 0 ? b : c) - start,
        base + (dot > 0 ? c : b) - start,
      );
    }
    if (this.indices.length === before || !normal) return;
    const [nx, ny, nz] = normal;
    const length = Math.hypot(...normal);
    for (let j = 0; j < face.indexCount / 3 + 2; j++) {
      const i = (start + j) * BSP_VERTEX_STRIDE;
      if (page) {
        const u = Math.round((65535 * world.vertices[i + 5]!) / page.width);
        const v = Math.round((65535 * world.vertices[i + 6]!) / page.height);
        if (!(u >= 0 && u <= 65535 && v >= 0 && v <= 65535))
          throw Error("Invalid lightmap coordinates");
        this.uv2.push((u | (v << 16)) >>> 0);
      }
      this.vertices.push(
        ...point(position(world, start + j)),
        ny / length,
        nz / length,
        nx / length,
        world.vertices[i + 3]! / finish.width,
        world.vertices[i + 4]! / finish.height,
      );
    }
  }
  upload(id: number) {
    const vertexCount = this.vertices.length / 8;
    const words = new Float32Array(vertexCount * 9);
    const bits = new Uint32Array(words.buffer);
    for (let i = 0; i < vertexCount; i++) {
      for (let k = 0; k < 8; k++) words[9 * i + k] = this.vertices[8 * i + k]!;
      bits[9 * i + 8] = this.uv2[i] ?? 0xffffffff;
    }
    return {
      id,
      vertexCount,
      indexCount: this.indices.length,
      firstVertex: null,
      vertices: new Uint8Array(words.buffer),
      indices: new Uint8Array(Uint32Array.from(this.indices).buffer),
    };
  }
  encode(key: string): Buffer {
    const bytes = (36 * this.vertices.length) / 8;
    const out = Buffer.alloc(12 + key.length + bytes + 4 * this.indices.length);
    let cursor = out.writeUInt32LE(key.length);
    cursor += out.write(key, cursor, "ascii");
    cursor = out.writeUInt32LE(bytes, cursor);
    for (let i = 0; i < this.vertices.length; i += 8) {
      for (let j = 0; j < 8; j++)
        cursor = out.writeFloatLE(this.vertices[i + j]!, cursor);
      cursor = out.writeUInt32LE(0xffffffff, cursor);
    }
    cursor = out.writeUInt32LE(this.indices.length, cursor);
    for (const index of this.indices) cursor = out.writeUInt32LE(index, cursor);
    return out;
  }
}

export function mesh(
  world: ParsedWorld,
  faces: ParsedFace[],
  finishes: Map<number, Finish>,
) {
  const parts = new Map<string, Part>();
  for (const face of faces) {
    const finish = finishes.get(face.materialIndex)!;
    const part = parts.get(finish.key) ?? new Part();
    part.add(world, face, finish);
    parts.set(finish.key, part);
  }
  const chunks: Buffer[] = [];
  let triangles = 0;
  for (const [key, part] of parts) {
    if (!part.indices.length) continue;
    triangles += part.indices.length / 3;
    chunks.push(part.encode(key));
  }
  const header = Buffer.alloc(12);
  header.write("FBMD");
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(chunks.length, 8);
  return { data: Buffer.concat([header, ...chunks]), triangles };
}
