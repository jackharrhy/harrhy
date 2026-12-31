// Static BSP viewer. The browser host receives the same GPU resources and
// mesh draws as a cartridge. No game installation or source map is modified.
import {
  LightstyleState,
  LIGHTSTYLE_FRAMERATE,
  buildLightmapPage,
  decodeMipTexture,
  findMipTexture,
  parseBsp,
  parseWad,
  type ParsedWorld,
  type Vec3Tuple,
} from "@harrhy/worldview-renderer/core";
import { visibilityCache, type Span } from "./visibility.ts";
import { createGlows } from "./glow.ts";
import { Part, point } from "../mesh.ts";
import {
  gpuDisplay,
  requestGpuDevice,
} from "../../../../../computer/hosts/web/src/gpu.ts";
import type {
  Frame,
  MeshDraw,
} from "../../../../../computer/hosts/web/src/protocol.ts";

export interface Camera {
  position: Vec3Tuple;
  yaw: number;
  pitch: number;
  fieldOfView: number;
}

export function cameraFor({ position, yaw, pitch, fieldOfView }: Camera) {
  return {
    pos: [...point(position)],
    yaw: Math.PI + yaw,
    pitch,
    roll: 0,
    nearZ: 1 / 32,
    farZ: 65536 / 32,
    fovDeg: fieldOfView,
  };
}

export interface PreviewOptions {
  sprites?: ReadonlyMap<string, Uint8Array>;
  lighting?: "computerjack" | "xash";
}

function scene(
  world: ParsedWorld,
  archives: Uint8Array[],
  options: PreviewOptions,
) {
  const xash = options.lighting === "xash";
  // Xash3D's default OpenGL path corrects the palette before filtering.
  const palette = Uint8Array.from(
    { length: 256 },
    (_, i) => 255 * (i / 255) ** (2 / 2.5),
  );
  if (world.format !== "goldsrc-bsp30") throw Error("Expected GoldSrc BSP30");
  const wads = archives.map((data) => parseWad(data));
  const rgbaUploads: Frame["rgbaUploads"] = [];
  const meshUploads: Frame["meshUploads"] = [];
  const batches: Parameters<typeof visibilityCache>[1] = [];
  function upload(w: number, h: number, rgba: Uint8Array, mipmaps = false) {
    const id = rgbaUploads.length + 1;
    rgbaUploads.push({
      id,
      w,
      h,
      rgba: new Uint8Array(rgba),
      mipmaps,
      replace: false,
    });
    return id;
  }
  const fallback = world.hasLighting ? 0 : 255;
  const blank = upload(
    1,
    1,
    new Uint8Array([fallback, fallback, fallback, 255]),
  );
  const styles = new LightstyleState();
  function tickStyles(time: number) {
    styles.update(time);
    // The normal style "m" is 12 * 22 in Xash, with an 8-bit fixed point scale.
    if (xash)
      for (let i = 0; i < styles.intensities.length; i++)
        styles.intensities[i]! *= 264 / 256;
  }
  tickStyles(0);
  let lastFrame = 0;
  const pixels = (page: ParsedWorld["lightmapPages"][number]) =>
    buildLightmapPage(page, world.lightmapBytesPerTexel, styles.intensities);
  const pages = world.lightmapPages.map((page) =>
    upload(page.width, page.height, pixels(page)),
  );
  const animated = world.lightmapPages.filter((p) =>
    p.lightmaps.some((l) => l.styles.some((s) => s !== 0)),
  );
  function update(time: number) {
    const tick = Math.floor(time * LIGHTSTYLE_FRAMERATE);
    if (!animated.length || tick === lastFrame) return [];
    lastFrame = tick;
    tickStyles(time);
    return animated.map((page) => {
      const id = pages[page.index]!;
      const image = rgbaUploads[id - 1]!;
      image.rgba = new Uint8Array(pixels(page));
      return { ...image, replace: false };
    });
  }
  const textures = new Map<
    number,
    { key: string; width: number; height: number; id: number }
  >();
  const groups = new Map<
    string,
    {
      part: Part;
      spans: Span[];
      texId: number;
      pageId: number;
      masked: boolean;
      mode: number;
      opacity: number;
    }
  >();
  for (const face of world.faces) {
    if (
      !world.models[face.modelIndex]!.visible ||
      (face.kind !== "opaque" && face.kind !== "alpha-test")
    )
      continue;
    const id = face.materialIndex;
    const material = world.materials[id]!;
    let finish = textures.get(id);
    if (!finish) {
      let source = material.embeddedTexture?.data;
      for (const wad of wads) {
        if (source) break;
        source = findMipTexture(wad, material.name);
      }
      if (!source) throw Error("Missing WAD texture " + material.name);
      const { width, height, levels } = decodeMipTexture(source);
      if (xash && face.kind !== "alpha-test") {
        const rgba = levels[0]!.rgba;
        for (let i = 0; i < rgba.length; i++)
          if (i % 4 !== 3) rgba[i] = palette[rgba[i]!]!;
      }
      finish = {
        key: material.name,
        width,
        height,
        id: upload(width, height, levels[0]!.rgba, true),
      };
      textures.set(id, finish);
    }
    const index = face.lightmap.pageIndex;
    const pageId = index < 0 ? blank : pages[index]!;
    const model = world.models[face.modelIndex]!;
    const mode = model.renderMode;
    const key = [
      id,
      pageId,
      mode,
      mode && mode !== 4 ? face.modelIndex : 0,
    ].join("/");
    let group = groups.get(key);
    if (!group) {
      group = {
        part: new Part(),
        spans: [],
        texId: finish.id,
        pageId,
        masked: mode === 4 || face.kind === "alpha-test",
        mode,
        opacity: model.renderAmount / 255,
      };
      groups.set(key, group);
    }
    group.part.add(world, face, finish, world.lightmapPages[index]);
    group.spans.push({
      model: face.modelIndex,
      face: face.sourceIndex,
      end: group.part.indices.length,
    });
  }
  const identity = new Float32Array([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0]);
  new Uint32Array(identity.buffer)[10] = 0xffffffff;
  const centers = new Map<number, number[]>();
  for (const {
    part,
    spans,
    texId,
    pageId,
    masked,
    mode,
    opacity,
  } of groups.values()) {
    if (!part.indices.length) continue;
    const meshId = meshUploads.length + 1;
    const mesh = part.upload(meshId);
    meshUploads.push(mesh);
    const blend = mode === 5 ? 8 : mode === 2 || mode === 3 ? 4 : 0;
    if (blend) {
      const center = [0, 0, 0];
      for (let i = 0; i < part.vertices.length; i += 8)
        for (let j = 0; j < 3; j++) center[j] += part.vertices[i + j]!;
      centers.set(
        meshId,
        center.map((x) => (x * 8) / part.vertices.length),
      );
    }
    batches.push({
      mesh,
      spans,
      draw: {
        meshId,
        texId,
        view: null,
        sceneLighting: [],
        indices: null,
        count: 1,
        instances: new Uint8Array(identity.buffer),
        flags: 3 | 64 | blend,
        layerMask: 1,
        run: {
          program: 1,
          indirect: false,
          samplers: [3, 0],
          inputs: [pageId, 0],
          args: [
            +masked,
            0,
            Number(!!blend),
            blend ? opacity : xash ? 4 / 3 : 2,
          ],
        },
      },
    });
  }
  const visibility = visibilityCache(world, batches);
  const glows = createGlows(
    world,
    options.sprites ?? new Map(),
    (part) => meshUploads.push(part.upload(meshUploads.length + 1)),
    upload,
    blank,
  );
  function sort(meshDraws: MeshDraw[], position: Vec3Tuple) {
    const eye = point(position);
    const distance = (draw: MeshDraw) =>
      centers.get(draw.meshId)?.reduce((d, x, i) => d + (x - eye[i]!) ** 2, 0);
    meshDraws.sort(
      (a, b) => (distance(b) ?? Infinity) - (distance(a) ?? Infinity),
    );
  }
  return { meshUploads, batches, rgbaUploads, sort, update, visibility, glows };
}

export async function createPreview(
  canvas: HTMLCanvasElement,
  bsp: Uint8Array,
  wads: Uint8Array[],
  read: (file: string) => Promise<string>,
  options: PreviewOptions = {},
) {
  const world = parseBsp(bsp);
  const { meshUploads, batches, rgbaUploads, sort, update, visibility, glows } =
    scene(world, wads, options);
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw Error("WebGPU adapter unavailable");
  const device = await requestGpuDevice(adapter);
  let fault: Error | undefined;
  device.onuncapturederror = (e) => {
    fault ??= Error(e.error.message);
  };
  const screen = canvas.getContext("webgpu")!;
  screen.configure({
    device,
    format: "rgba8unorm",
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    alphaMode: "opaque",
  });
  const display = await gpuDisplay(device, "rgba8unorm", read);
  const target = display.createChildTarget();
  await target.installPrograms([
    { label: "GoldSrc lightmap", inputs: 1, code: await read("goldsrc.wgsl") },
  ]);
  let first = true;
  return {
    world,
    stats: {
      triangles: meshUploads.reduce((n, m) => n + m.indexCount / 3, 0),
      draws: batches.length,
      glows: glows.count,
      missingGlows: glows.missing,
      pages: world.lightmapPages.length,
      textures: rgbaUploads.length - world.lightmapPages.length - 1,
    },
    async draw(camera: Camera, lightingOnly = false, time = 0, pvs = true) {
      const animated = update(time);
      const { visible, changed, leaf, triangles } = visibility(
        camera.position,
        pvs,
      );
      const meshDraws = visible.slice();
      sort(meshDraws, camera.position);
      for (const draw of meshDraws) draw.run!.args[1] = Number(lightingOnly);
      if (!lightingOnly) glows.append(camera, meshDraws);
      const frame = {
        camera: cameraFor(camera),
        meshDraws,
        meshUploads: first ? meshUploads : changed,
        rgbaUploads: first ? rgbaUploads : animated,
      } satisfies Pick<
        Frame,
        "camera" | "meshDraws" | "meshUploads" | "rgbaUploads"
      >;
      const { width, height } = canvas;
      const surface = target.drawFrame(frame as Frame, width, height, 1, {
        clearRgba8: 0xff000000,
      });
      if (!surface) throw Error("No ComputerJack frame");
      first = false;
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture(
        { texture: surface.tex },
        { texture: screen.getCurrentTexture() },
        [width, height],
      );
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      if (fault) throw fault;
      return {
        leaf,
        triangles,
        draws: visible.length,
        glows: meshDraws.length - visible.length,
        uploads: frame.meshUploads.length,
      };
    },
    destroy() {
      target.destroy();
      screen.unconfigure();
      device.destroy();
    },
  };
}
