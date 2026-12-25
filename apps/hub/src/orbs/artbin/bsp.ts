import {
  identifyBsp,
  parseBsp,
  planWorldAssets,
  type BspFormat,
  type WorldAssetPlan,
  type WorldSkyboxSuffix,
} from "@harrhy/worldview-renderer/core";
import type { ArtbinFileRow } from "./store.ts";

export type ModelFormat = "md2" | "md5mesh" | "ase" | "obj" | "gltf" | "glb";

export type ArtbinAssetCandidate = Pick<
  ArtbinFileRow,
  "id" | "name" | "path"
> & {
  readonly folder_id?: string;
  readonly mime_type?: string;
  readonly kind?: string;
};

export interface ResolvedBspViewerAssets {
  readonly format: BspFormat | null;
  readonly wadUrls: string[];
  readonly paletteUrl?: string;
  readonly skyboxUrls: Partial<Record<WorldSkyboxSuffix, string>>;
  readonly spriteUrls: Record<string, string>;
  readonly soundUrls: Record<string, string>;
  readonly gameAssetUrls: Record<string, string>;
}

interface ModelTextureOption {
  readonly name: string;
  readonly url: string;
}

export interface ResolvedModelViewerAssets {
  readonly format: ModelFormat | null;
  readonly mtlUrl?: string;
  readonly textureUrl?: string;
  readonly availableTextures: ModelTextureOption[];
  readonly animUrls: string[];
}

const PROVIDED_ASSET_ROOT = "_provided";

const MODEL_FORMAT_MAP: Readonly<Record<string, ModelFormat>> = {
  md2: "md2",
  md5mesh: "md5mesh",
  ase: "ase",
  obj: "obj",
  gltf: "gltf",
  glb: "glb",
};

const WEB_TEXTURE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "avif",
]);

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

function pathParts(path: string): string[] {
  return normalizePath(path).split("/").filter(Boolean);
}

function pathDirname(path: string): string {
  const parts = pathParts(path);
  parts.pop();
  return parts.join("/");
}

function pathBasename(path: string): string {
  const parts = pathParts(path);
  return parts[parts.length - 1] ?? "";
}

function fileExtension(filename: string): string {
  const base = pathBasename(filename);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

function fileStem(filename: string): string {
  const base = pathBasename(filename);
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
}

function artbinMediaUrl(
  file: Pick<ArtbinAssetCandidate, "id" | "name">,
): string {
  return `/media/${encodeURIComponent(file.id)}/${encodeURIComponent(file.name)}`;
}

export function getModelFormat(filename: string): ModelFormat | null {
  const ext = fileExtension(filename);
  return MODEL_FORMAT_MAP[ext] ?? null;
}

function providedGameScore(
  bspPath: readonly string[],
  candidatePath: readonly string[],
): number {
  const bspSegments = new Set(bspPath.map((segment) => segment.toLowerCase()));
  const candidateSegments = new Set(
    candidatePath.map((segment) => segment.toLowerCase()),
  );
  const families = [
    { map: ["cstrike"], provided: "cstrike" },
    { map: ["id1", "quake"], provided: "quake" },
    { map: ["baseq2", "quake2"], provided: "quake2" },
    {
      map: ["valve", "gearbox", "tfc", "dmc", "ricochet", "goldsrc"],
      provided: "goldsrc",
    },
  ];
  return families.some(
    (family) =>
      candidateSegments.has(family.provided) &&
      family.map.some((segment) => bspSegments.has(segment)),
  )
    ? 50
    : 0;
}

function assetScore(bspPath: string, candidatePath: string): number {
  const bspDirectory = pathParts(pathDirname(bspPath));
  const candidateDirectory = pathParts(pathDirname(candidatePath));
  const provided = candidateDirectory[0]?.toLowerCase() === PROVIDED_ASSET_ROOT;
  let common = 0;
  while (
    common < bspDirectory.length &&
    common < candidateDirectory.length &&
    bspDirectory[common]!.toLowerCase() ===
      candidateDirectory[common]!.toLowerCase()
  ) {
    common += 1;
  }

  // Nearby assets must share their top-level imported collection. Curated assets are the fallback.
  if (common === 0) {
    return provided
      ? 100 + providedGameScore(bspDirectory, candidateDirectory)
      : -1;
  }
  const distance = bspDirectory.length + candidateDirectory.length - common * 2;
  return 1_000 + common * 100 - distance;
}

function selectBspAsset<T extends Pick<ArtbinAssetCandidate, "path">>(
  bspPath: string,
  candidates: readonly T[],
): T | null {
  let selected: T | null = null;
  let selectedScore = -1;
  for (const candidate of candidates) {
    const score = assetScore(bspPath, candidate.path);
    if (score > selectedScore) {
      selected = candidate;
      selectedScore = score;
    }
  }
  return selected;
}

function resolveFirstCandidate(
  bspPath: string,
  logicalPaths: readonly string[],
  candidates: readonly ArtbinAssetCandidate[],
): ArtbinAssetCandidate | null {
  for (const logicalPath of logicalPaths) {
    const normalized = normalizePath(logicalPath).toLowerCase();
    const targetBase = pathBasename(normalized);
    const matches = candidates.filter((candidate) => {
      const candidatePath = normalizePath(candidate.path).toLowerCase();
      const provided = pathParts(candidatePath)[0] === PROVIDED_ASSET_ROOT;
      return (
        candidatePath === normalized ||
        candidatePath.endsWith(`/${normalized}`) ||
        (provided && pathBasename(candidatePath) === targetBase)
      );
    });
    const selected = selectBspAsset(bspPath, matches);
    if (selected) return selected;
  }
  return null;
}

function resolveFromPlan(
  bspFile: ArtbinAssetCandidate,
  plan: WorldAssetPlan,
  scopedFiles: readonly ArtbinAssetCandidate[],
): Omit<ResolvedBspViewerAssets, "format"> {
  const resolved = (paths: readonly string[]) =>
    resolveFirstCandidate(bspFile.path, paths, scopedFiles);

  const gameAssetCandidates = [
    ...(plan.palette?.candidates ?? []),
    ...plan.textures.flatMap((asset) => [
      ...asset.imageCandidates,
      ...asset.walCandidates,
    ]),
    ...(plan.skybox?.faces.flatMap((face) => face.candidates) ?? []),
  ];

  const gameAssetUrls: Record<string, string> = {};
  for (const logicalPath of gameAssetCandidates) {
    const asset = resolved([logicalPath]);
    if (asset) {
      gameAssetUrls[logicalPath] = artbinMediaUrl(asset);
    }
  }

  const skyboxUrls: Partial<Record<WorldSkyboxSuffix, string>> = {};
  if (plan.skybox) {
    for (const face of plan.skybox.faces) {
      const asset = resolved(face.candidates);
      if (asset) skyboxUrls[face.suffix] = artbinMediaUrl(asset);
    }
  }

  const spriteUrls: Record<string, string> = {};
  for (const entry of plan.sprites) {
    const asset = resolved(entry.candidates);
    if (asset) {
      spriteUrls[entry.reference.normalizedPath] = artbinMediaUrl(asset);
    }
  }

  const soundUrls: Record<string, string> = {};
  for (const entry of plan.sounds) {
    const asset = resolved(entry.candidates);
    if (asset) {
      soundUrls[entry.reference.normalizedPath] = artbinMediaUrl(asset);
    }
  }

  const paletteAsset = plan.palette ? resolved(plan.palette.candidates) : null;
  const wadUrls: string[] = [];
  const seenWadIds = new Set<string>();
  for (const entry of plan.wads) {
    const asset = resolved(entry.candidates);
    if (asset && !seenWadIds.has(asset.id)) {
      seenWadIds.add(asset.id);
      wadUrls.push(artbinMediaUrl(asset));
    }
  }

  return {
    wadUrls,
    ...(paletteAsset ? { paletteUrl: artbinMediaUrl(paletteAsset) } : {}),
    skyboxUrls,
    spriteUrls,
    soundUrls,
    gameAssetUrls,
  };
}

function resolveHeuristicSiblingAssets(
  bspFile: ArtbinAssetCandidate,
  format: BspFormat | null,
  scopedFiles: readonly ArtbinAssetCandidate[],
): Omit<ResolvedBspViewerAssets, "format"> {
  const wadCandidates = scopedFiles
    .filter((f) => fileExtension(f.name) === "wad")
    .map((f) => ({ file: f, score: assetScore(bspFile.path, f.path) }))
    .filter((entry) => entry.score >= 0)
    .toSorted(
      (a, b) => b.score - a.score || a.file.name.localeCompare(b.file.name),
    );

  const wadUrls = wadCandidates.map((entry) => artbinMediaUrl(entry.file));

  let paletteAsset: ArtbinAssetCandidate | null = null;
  const gameAssetUrls: Record<string, string> = {};

  if (format === "quake2-bsp38") {
    const colormaps = scopedFiles.filter(
      (f) => pathBasename(f.name).toLowerCase() === "colormap.pcx",
    );
    const picsColormaps = colormaps.filter((f) =>
      /\/pics\/colormap\.pcx$/i.test(`/${normalizePath(f.path)}`),
    );
    paletteAsset = selectBspAsset(
      bspFile.path,
      picsColormaps.length > 0 ? picsColormaps : colormaps,
    );
    if (paletteAsset) {
      gameAssetUrls["pics/colormap.pcx"] = artbinMediaUrl(paletteAsset);
    }
  } else if (
    format === "quake-bsp29" ||
    format === "quake-bsp2" ||
    format === null
  ) {
    const palettes = scopedFiles.filter(
      (f) => pathBasename(f.name).toLowerCase() === "palette.lmp",
    );
    paletteAsset = selectBspAsset(bspFile.path, palettes);
    if (paletteAsset) {
      gameAssetUrls["gfx/palette.lmp"] = artbinMediaUrl(paletteAsset);
    }
  }

  return {
    wadUrls,
    ...(paletteAsset ? { paletteUrl: artbinMediaUrl(paletteAsset) } : {}),
    skyboxUrls: {},
    spriteUrls: {},
    soundUrls: {},
    gameAssetUrls,
  };
}

/**
 * Pure-TS BSP format & sibling asset resolver.
 * Accepts full BSP bytes (for exact `planWorldAssets` resolution), header bytes
 * (for format identification + heuristic sibling resolution), or no bytes.
 */
export function resolveBspViewerAssets(
  bspFile: ArtbinAssetCandidate,
  allFiles: readonly ArtbinAssetCandidate[],
  bspHeaderBytes?: Uint8Array,
): ResolvedBspViewerAssets {
  const identification = bspHeaderBytes ? identifyBsp(bspHeaderBytes) : null;
  const format = identification?.format ?? null;

  const bspCollection = pathParts(bspFile.path)[0]?.toLowerCase();
  const scopedFiles = allFiles.filter((file) => {
    if (file.id === bspFile.id) return false;
    const root = pathParts(file.path)[0]?.toLowerCase();
    return root === bspCollection || root === PROVIDED_ASSET_ROOT;
  });

  if (bspHeaderBytes && identification) {
    try {
      const world = parseBsp(bspHeaderBytes);
      const plan = planWorldAssets(world);
      return {
        format: world.format,
        ...resolveFromPlan(bspFile, plan, scopedFiles),
      };
    } catch {
      // Header-only buffer or truncated BSP: fall back to heuristic sibling matching.
    }
  }

  return {
    format,
    ...resolveHeuristicSiblingAssets(bspFile, format, scopedFiles),
  };
}

/**
 * Pure-TS sibling asset resolver for 3D models (`.obj`, `.glb`, `.gltf`, `.md2`, `.ase`, `.md5mesh`).
 */
export function resolveModelViewerAssets(
  modelFile: ArtbinAssetCandidate,
  folderFiles: readonly ArtbinAssetCandidate[],
): ResolvedModelViewerAssets {
  const format = getModelFormat(modelFile.name);
  const stem = fileStem(modelFile.name);
  const siblings = folderFiles.filter((file) => file.id !== modelFile.id);

  // Resolve .mtl companion (primarily for .obj)
  let mtlUrl: string | undefined;
  const mtlFiles = siblings.filter(
    (file) => fileExtension(file.name) === "mtl",
  );
  if (mtlFiles.length > 0) {
    const exactMtl = mtlFiles.find((file) => fileStem(file.name) === stem);
    const chosenMtl =
      exactMtl ?? (mtlFiles.length === 1 ? mtlFiles[0] : undefined);
    if (chosenMtl) {
      mtlUrl = artbinMediaUrl(chosenMtl);
    }
  }

  // Resolve available web-renderable textures
  const textureCandidates = siblings
    .filter((file) => WEB_TEXTURE_EXTENSIONS.has(fileExtension(file.name)))
    .map((file) => {
      const candidateStem = fileStem(file.name);
      let rank = 3;
      if (candidateStem === stem) rank = 0;
      else if (
        candidateStem.startsWith(stem) ||
        stem.startsWith(candidateStem)
      ) {
        rank = 1;
      } else if (
        candidateStem === "skin" ||
        candidateStem === "diffuse" ||
        candidateStem === "albedo"
      ) {
        rank = 2;
      }
      return { file, rank };
    })
    .toSorted(
      (a, b) => a.rank - b.rank || a.file.name.localeCompare(b.file.name),
    );

  const availableTextures: ModelTextureOption[] = textureCandidates.map(
    ({ file }) => ({
      name: file.name,
      url: artbinMediaUrl(file),
    }),
  );

  const textureUrl =
    format === "glb" || format === "gltf"
      ? undefined
      : availableTextures[0]?.url;

  // Resolve .md5anim animations for MD5 skeletal meshes
  const animUrls =
    format === "md5mesh"
      ? siblings
          .filter((file) => fileExtension(file.name) === "md5anim")
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map((file) => artbinMediaUrl(file))
      : [];

  return {
    format,
    ...(mtlUrl ? { mtlUrl } : {}),
    ...(textureUrl ? { textureUrl } : {}),
    availableTextures,
    animUrls,
  };
}
