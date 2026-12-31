import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type ObjectInfo = {
  feature: number;
  group: string;
  nv: number;
  nf: number;
  storey: number;
  datum: number;
};
type Feature = { id: string; kind: string; name: string; osm_type: string };
// glTF +Y up, in metres. The survey mesh is packed east, north, elevation.
export function exportScene(
  folder: string,
  source: string,
  destination: string,
) {
  const read = (name: string) => readFileSync(join(folder, name));
  const objects: ObjectInfo[] = JSON.parse(String(read("site.objects")));
  const features: Feature[] = JSON.parse(String(read("site.json")));
  const raw = read("site.mesh");
  const views: {
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target: number;
  }[] = [];
  const accessors: object[] = [],
    nodes: object[] = [],
    meshes: object[] = [],
    chunks: Buffer[] = [];
  const palette: {
    name: string;
    tint: number[];
    roughness: number;
    metallic: number;
  }[] = JSON.parse(String(read("site.palette")));
  const materials: object[] = [];
  const slots = new Map<string, number>();
  const indicesByFinish = palette.map(({ name, tint, roughness, metallic }) => {
    const prior = slots.get(name);
    if (prior !== undefined) return prior;
    const linear = tint.map((v) =>
      v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
    );
    slots.set(name, materials.length);
    materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [...linear, 1],
        metallicFactor: metallic,
        roughnessFactor: roughness,
      },
    });
    return materials.length - 1;
  });
  let offset = 0,
    length = 0;
  function store(
    data: Buffer,
    accessor: {
      type: string;
      componentType: number;
      count: number;
      min?: number[];
      max?: number[];
    },
  ) {
    const bufferView =
      views.push({
        buffer: 0,
        byteOffset: length,
        byteLength: data.length,
        target: accessor.type === "VEC3" ? 34962 : 34963,
      }) - 1;
    chunks.push(data);
    length += data.length;
    return accessors.push({ bufferView, ...accessor }) - 1;
  }
  for (const obj of objects) {
    const vertices = Buffer.alloc(obj.nv * 12),
      min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < obj.nv; i++, offset += 12) {
      const xyz = [
        raw.readFloatLE(offset),
        raw.readFloatLE(offset + 8),
        -raw.readFloatLE(offset + 4),
      ];
      for (let k = 0; k < 3; k++) {
        vertices.writeFloatLE(xyz[k], i * 12 + k * 4);
        min[k] = Math.min(min[k], xyz[k]);
        max[k] = Math.max(max[k], xyz[k]);
      }
    }
    const POSITION = store(vertices, {
      componentType: 5126,
      count: obj.nv,
      type: "VEC3",
      min,
      max,
    });
    const byMaterial = new Map<number, number[]>();
    for (let i = 0; i < obj.nf; i++, offset += 24) {
      const [a, b, c, d, slot] = [0, 4, 8, 12, 16].map((j) =>
        raw.readUInt32LE(offset + j),
      );
      if (Math.max(a, b, c, d) >= obj.nv || indicesByFinish[slot] === undefined)
        throw Error("Invalid survey mesh");
      const id = indicesByFinish[slot];
      const indices = byMaterial.get(id) ?? [];
      indices.push(a, b, c);
      if (c !== d) indices.push(a, c, d);
      byMaterial.set(id, indices);
    }
    const primitives = Array.from(byMaterial, ([material, ids]) => ({
      material,
      attributes: { POSITION },
      indices: store(Buffer.from(new Uint32Array(ids).buffer), {
        type: "SCALAR",
        count: ids.length,
        componentType: 5125,
      }),
    }));
    const f = features[obj.feature],
      name = [f?.name || f?.id, obj.group].filter(Boolean).join(" ");
    const mesh = meshes.push({ name, primitives }) - 1;
    nodes.push({
      mesh,
      name,
      extras: {
        layer: obj.group,
        source: f?.osm_type,
        featureId: f?.id,
        storey: obj.storey,
        datum: obj.datum,
      },
    });
  }
  if (offset !== raw.length) throw Error("Unexpected trailing mesh bytes");
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: "2.0", generator: "Harrhy Atlas", copyright: source },
      scene: 0,
      scenes: [{ nodes: nodes.map((_, i) => i) }],
      nodes,
      meshes,
      materials,
      buffers: [{ byteLength: length }],
      bufferViews: views,
      accessors,
    }),
  );
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4, 32);
  const header = Buffer.alloc(20),
    bin = Buffer.alloc(8);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + pad.length + length, 8);
  header.writeUInt32LE(json.length + pad.length, 12);
  header.write("JSON", 16);
  bin.writeUInt32LE(length);
  bin.write("BIN\0", 4);
  writeFileSync(
    destination,
    Buffer.concat([header, json, pad, bin, ...chunks]),
  );
}
