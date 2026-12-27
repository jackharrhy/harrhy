import type { BspFormat } from "@harrhy/worldview-renderer/core";

export type SkyboxSide = "rt" | "bk" | "lf" | "ft" | "up" | "dn";

export type BspViewerProps = {
  bspUrl: string;
  paletteUrl?: string;
  wadUrls?: string[];
  walkabilityUrl?: string;
  format?: BspFormat | null;
  gameAssets?: Record<string, string>;
  skybox?: Partial<Record<SkyboxSide, string>>;
  sprites?: Record<string, string>;
  sounds?: Record<string, string>;
  height?: number;
};

export type ModelFormat = "md2" | "md5mesh" | "ase" | "obj" | "gltf" | "glb";

export type ModelViewerProps = {
  modelUrl: string;
  textureUrl?: string;
  textures?: Array<{ name: string; url: string; path?: string }>;
  mtlUrl?: string;
  animUrls?: string[];
  resourceMap?: Record<string, string>;
  format: ModelFormat;
  height?: number;
};
