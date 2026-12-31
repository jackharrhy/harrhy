import {
  findBspLeaf,
  touchesVisibleLeaf,
  visibleWorldSet,
  type ParsedWorld,
  type Vec3Tuple,
} from "@harrhy/worldview-renderer/core";
import type {
  Frame,
  MeshDraw,
} from "../../../../../computer/hosts/web/src/protocol.ts";

export interface Span {
  model: number;
  face: number;
  end: number;
}
type Mesh = Frame["meshUploads"][number];

// Keep one draw per material. Fragmenting an index buffer into a separate
// draw per visible run more than doubles submissions in the Blackmesa atrium.
export function visibilityCache(
  world: ParsedWorld,
  batches: { draw: MeshDraw; mesh: Mesh; spans: Span[] }[],
) {
  const groups = batches.map(({ draw, mesh, spans }) => ({
    draw,
    mesh,
    spans,
    original: new Uint32Array(
      mesh.indices.buffer,
      mesh.indices.byteOffset,
      mesh.indexCount,
    ),
    active: new Uint32Array(mesh.indexCount),
  }));
  let previous: number | null | undefined;
  const visible: MeshDraw[] = [];
  const changed: Mesh[] = [];
  let triangles = 0;
  return (eye: Vec3Tuple, enabled = true) => {
    const leaf = enabled ? findBspLeaf(world.trace, eye) : null;
    changed.length = 0;
    if (previous !== leaf) {
      previous = leaf;
      const vis =
        leaf && leaf > 0
          ? visibleWorldSet(world.trace, world.visibility, eye)
          : null;
      const models =
        vis && world.trace
          ? world.models.map(
              (m, i) =>
                i === 0 ||
                touchesVisibleLeaf(world.trace!, vis.leaves, m.bounds),
            )
          : null;
      visible.length = 0;
      triangles = 0;
      for (const { draw, mesh, spans, original, active } of groups) {
        let start = 0,
          count = 0,
          dirty = false;
        const current = new Uint32Array(
          mesh.indices.buffer,
          mesh.indices.byteOffset,
          mesh.indexCount,
        );
        for (const { model, face, end } of spans) {
          if (!vis || (model ? models![model] : vis.faces[face])) {
            for (let i = start; i < end; i++) {
              const index = original[i]!;
              if (current[count] !== index) dirty = true;
              active[count++] = index;
            }
          }
          start = end;
        }
        if (!count) continue;
        if (dirty) {
          mesh.indices = new Uint8Array(active.buffer);
          changed.push(mesh);
        }
        draw.run!.geometry = [0, count, 0];
        visible.push(draw);
        triangles += count / 3;
      }
    }
    return { visible, changed, triangles, leaf };
  };
}
