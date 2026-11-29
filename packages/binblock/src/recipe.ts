import { referenceAlphaMap } from "./alpha-maps.js";
import {
  BinSurface,
  fill,
  linearGradient,
  radialGradient,
  type QuarterTurns,
} from "./surface.js";

export type TextureGroup =
  | "hall"
  | "street"
  | "systems-garden"
  | "surf"
  | "shared";

export type LayerBlend = "over" | "mask";

export type BinblockLayer =
  | {
      kind: "fill";
      color: string;
      opacity?: number;
      blend?: LayerBlend;
    }
  | {
      kind: "image";
      src: string;
      opacity?: number;
      rotate?: QuarterTurns;
      tint?: string;
      tintAmount?: number;
      blend?: LayerBlend;
    }
  | {
      kind: "alpha-map";
      map: number;
      opacity?: number;
      rotate?: QuarterTurns;
      color?: string;
      blend?: LayerBlend;
    }
  | {
      kind: "linear-gradient";
      angle: number;
      from: string;
      to: string;
      opacity?: number;
      blend?: LayerBlend;
    }
  | {
      kind: "radial-gradient";
      inner: string;
      outer: string;
      opacity?: number;
      blend?: LayerBlend;
    };

export interface TextureRecipe {
  id: string;
  label: string;
  group: TextureGroup;
  size: 32 | 64 | 128;
  wadName?: string;
  streetTile?: string;
  layers: BinblockLayer[];
}

export interface TexturePack {
  version: 1;
  textures: TextureRecipe[];
}

export type ImageLoader = (
  src: string,
  size: number,
) => Promise<BinSurface | null> | BinSurface | null;

const VALID_GROUPS = new Set<TextureGroup>([
  "hall",
  "street",
  "systems-garden",
  "surf",
  "shared",
]);

function normalizeTurns(value: unknown): QuarterTurns {
  return value === 90 || value === 180 || value === 270 ? value : 0;
}

function clampOpacity(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : 1;
}

export function parseTexturePack(raw: unknown): TexturePack | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.textures)) return null;
  const textures: TextureRecipe[] = [];
  const seen = new Set<string>();

  for (const item of obj.textures.slice(0, 256)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const t = item as Record<string, unknown>;
    const id = typeof t.id === "string" ? t.id.trim() : "";
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || seen.has(id)) continue;
    const label =
      typeof t.label === "string" && t.label.trim()
        ? t.label.trim().slice(0, 80)
        : id;
    const group = VALID_GROUPS.has(t.group as TextureGroup)
      ? (t.group as TextureGroup)
      : "shared";
    const size = t.size === 32 || t.size === 128 ? t.size : 64;
    const wadName =
      typeof t.wadName === "string" &&
      /^[A-Z0-9_]{1,15}$/.test(t.wadName.trim())
        ? t.wadName.trim()
        : undefined;
    const streetTile =
      typeof t.streetTile === "string" && t.streetTile.trim()
        ? t.streetTile.trim().slice(0, 48)
        : undefined;
    const rawLayers = Array.isArray(t.layers) ? t.layers : [];
    const layers: BinblockLayer[] = [];

    for (const rl of rawLayers.slice(0, 24)) {
      if (!rl || typeof rl !== "object" || Array.isArray(rl)) continue;
      const l = rl as Record<string, unknown>;
      const blend: LayerBlend = l.blend === "mask" ? "mask" : "over";
      const opacity = clampOpacity(l.opacity);
      if (l.kind === "fill" && typeof l.color === "string") {
        layers.push({ kind: "fill", color: l.color.trim(), opacity, blend });
      } else if (
        l.kind === "image" &&
        typeof l.src === "string" &&
        l.src.startsWith("/")
      ) {
        layers.push({
          kind: "image",
          src: l.src.trim(),
          opacity,
          rotate: normalizeTurns(l.rotate),
          ...(typeof l.tint === "string" && l.tint.trim()
            ? { tint: l.tint.trim(), tintAmount: clampOpacity(l.tintAmount) }
            : {}),
          blend,
        });
      } else if (l.kind === "alpha-map" && typeof l.map === "number") {
        layers.push({
          kind: "alpha-map",
          map: Math.max(0, Math.min(17, Math.trunc(l.map))),
          opacity,
          rotate: normalizeTurns(l.rotate),
          ...(typeof l.color === "string" && l.color.trim()
            ? { color: l.color.trim() }
            : {}),
          blend,
        });
      } else if (
        l.kind === "linear-gradient" &&
        typeof l.from === "string" &&
        typeof l.to === "string"
      ) {
        layers.push({
          kind: "linear-gradient",
          angle:
            typeof l.angle === "number" && Number.isFinite(l.angle)
              ? l.angle
              : 180,
          from: l.from.trim(),
          to: l.to.trim(),
          opacity,
          blend,
        });
      } else if (
        l.kind === "radial-gradient" &&
        typeof l.inner === "string" &&
        typeof l.outer === "string"
      ) {
        layers.push({
          kind: "radial-gradient",
          inner: l.inner.trim(),
          outer: l.outer.trim(),
          opacity,
          blend,
        });
      }
    }

    seen.add(id);
    textures.push({
      id,
      label,
      group,
      size,
      ...(wadName ? { wadName } : {}),
      ...(streetTile ? { streetTile } : {}),
      layers,
    });
  }

  return { version: 1, textures };
}

export async function renderTextureRecipe(
  recipe: TextureRecipe,
  loadImage?: ImageLoader,
): Promise<BinSurface> {
  const size = recipe.size;
  let acc = new BinSurface(size, size);

  for (const layer of recipe.layers) {
    let surface: BinSurface | null = null;
    if (layer.kind === "fill") {
      surface = fill(layer.color, size);
    } else if (layer.kind === "image") {
      const loaded = loadImage ? await loadImage(layer.src, size) : null;
      if (loaded) {
        surface = loaded.resize(size, size);
        if (layer.rotate) surface = surface.rotate(layer.rotate);
        if (layer.tint)
          surface = surface.tint(layer.tint, layer.tintAmount ?? 1);
      }
    } else if (layer.kind === "alpha-map") {
      surface = referenceAlphaMap(layer.map, size);
      if (layer.color) surface = surface.rgb(layer.color);
      if (layer.rotate) surface = surface.rotate(layer.rotate);
    } else if (layer.kind === "linear-gradient") {
      surface = linearGradient(layer.angle, layer.from, layer.to, size);
    } else if (layer.kind === "radial-gradient") {
      surface = radialGradient(layer.inner, layer.outer, size);
    }

    if (!surface) continue;
    if (layer.opacity !== undefined && layer.opacity < 1) {
      surface = surface.opacity(layer.opacity);
    }
    acc = layer.blend === "mask" ? acc.mask(surface) : acc.over(surface);
  }

  return acc;
}
