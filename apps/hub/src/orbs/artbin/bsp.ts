import {
  identifyBsp,
  normalizeGameAssetPath,
  parseBsp,
  planWorldAssets,
  type BspFormat,
  type BspIdentification,
  type BspWarning,
  type WorldAssetPlan,
  type WorldSkyboxSuffix,
} from "@harrhy/worldview-renderer/core";
import type { ArtbinFileRow } from "./store.ts";

export type ModelFormat = "md2" | "md5mesh" | "ase" | "obj" | "gltf" | "glb";

export type ArtbinAssetCandidate = {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly folder_id?: string;
  readonly mime_type?: string;
  readonly kind?: string;
  readonly has_preview?: number | boolean;
};

export interface BspDependencyManifest {
  readonly format: BspFormat;
  readonly version: BspIdentification["version"];
  readonly warnings: readonly BspWarning[];
  readonly assets: WorldAssetPlan;
}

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
  readonly path?: string;
}

export interface ResolvedModelViewerAssets {
  readonly format: ModelFormat | null;
  readonly mtlUrl?: string;
  readonly textureUrl?: string;
  readonly availableTextures: ModelTextureOption[];
  readonly animUrls: string[];
  readonly resourceMap: Record<string, string>;
}

const PROVIDED_ASSET_ROOT = "_provided";

function isProvidedRootSegment(segment: string | undefined): boolean {
  const lower = segment?.toLowerCase();
  return lower === PROVIDED_ASSET_ROOT || lower === "provided";
}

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
  query?: "preview=1" | "decode=1",
): string {
  const base = `/media/${encodeURIComponent(file.id)}/${encodeURIComponent(file.name)}`;
  return query ? `${base}?${query}` : base;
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
  const provided = isProvidedRootSegment(candidateDirectory[0]);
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
      const provided = isProvidedRootSegment(pathParts(candidatePath)[0]);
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

function scopeCollectionFiles(
  targetPath: string,
  allFiles: readonly ArtbinAssetCandidate[],
  excludeId?: string,
): ArtbinAssetCandidate[] {
  const collection = pathParts(targetPath)[0]?.toLowerCase();
  return allFiles.filter((file) => {
    if (excludeId && file.id === excludeId) return false;
    const root = pathParts(file.path)[0]?.toLowerCase();
    return root === collection || isProvidedRootSegment(root);
  });
}

export function resolveSiblingPaletteFile(
  assetPath: string,
  allFiles: readonly ArtbinAssetCandidate[],
): ArtbinAssetCandidate | null {
  const scoped = scopeCollectionFiles(assetPath, allFiles);
  const palettes = scoped.filter(
    (f) => pathBasename(f.name).toLowerCase() === "palette.lmp",
  );
  if (palettes.length === 0) return null;
  const gfxPalettes = palettes.filter((f) =>
    /\/gfx\/palette\.lmp$/i.test(`/${normalizePath(f.path)}`),
  );
  const gfxSelected = selectBspAsset(assetPath, gfxPalettes);
  const anySelected = selectBspAsset(assetPath, palettes);
  if (
    gfxSelected &&
    anySelected &&
    assetScore(assetPath, gfxSelected.path) >=
      assetScore(assetPath, anySelected.path)
  ) {
    return gfxSelected;
  }
  return anySelected;
}

export function resolveSiblingWalColormapFile(
  assetPath: string,
  allFiles: readonly ArtbinAssetCandidate[],
): ArtbinAssetCandidate | null {
  const scoped = scopeCollectionFiles(assetPath, allFiles);
  const colormaps = scoped.filter(
    (f) => pathBasename(f.name).toLowerCase() === "colormap.pcx",
  );
  if (colormaps.length === 0) return null;
  const picsColormaps = colormaps.filter((f) =>
    /\/pics\/colormap\.pcx$/i.test(`/${normalizePath(f.path)}`),
  );
  return selectBspAsset(
    assetPath,
    picsColormaps.length > 0 ? picsColormaps : colormaps,
  );
}

function resolveFromPlan(
  bspFile: ArtbinAssetCandidate,
  plan: WorldAssetPlan,
  scopedFiles: readonly ArtbinAssetCandidate[],
  format?: BspFormat | null,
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

  let paletteAsset = plan.palette ? resolved(plan.palette.candidates) : null;
  if (!paletteAsset && plan.palette) {
    paletteAsset =
      format === "quake2-bsp38"
        ? resolveSiblingWalColormapFile(bspFile.path, scopedFiles)
        : resolveSiblingPaletteFile(bspFile.path, scopedFiles);
    const primaryKey = plan.palette.candidates[0];
    if (paletteAsset && primaryKey && !gameAssetUrls[primaryKey]) {
      gameAssetUrls[primaryKey] = artbinMediaUrl(paletteAsset);
    }
  }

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
    paletteAsset = resolveSiblingWalColormapFile(bspFile.path, scopedFiles);
    if (paletteAsset) {
      gameAssetUrls["pics/colormap.pcx"] = artbinMediaUrl(paletteAsset);
    }
  } else if (
    format === "quake-bsp29" ||
    format === "quake-bsp2" ||
    format === null
  ) {
    paletteAsset = resolveSiblingPaletteFile(bspFile.path, scopedFiles);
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSafeAssetPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return normalizeGameAssetPath(value) === value;
  } catch {
    return false;
  }
}

function hasAssetCandidates(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Array.isArray(value.candidates) &&
    value.candidates.every(isSafeAssetPath)
  );
}

function isBspFormatVersionPair(
  format: unknown,
  version: unknown,
): format is BspFormat {
  return (
    (format === "quake-bsp29" && version === 29) ||
    (format === "quake-bsp2" && version === "BSP2") ||
    (format === "goldsrc-bsp30" && version === 30) ||
    (format === "quake2-bsp38" && version === 38)
  );
}

export function parseBspDependencyManifest(
  rawJson: string,
): BspDependencyManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    !isBspFormatVersionPair(parsed.format, parsed.version) ||
    !Array.isArray(parsed.warnings) ||
    !isRecord(parsed.assets)
  ) {
    return null;
  }
  const assets = parsed.assets;
  if (
    assets.palette !== null &&
    (!hasAssetCandidates(assets.palette) || assets.palette.kind !== "palette")
  ) {
    return null;
  }
  if (
    !Array.isArray(assets.wads) ||
    !assets.wads.every((w) => hasAssetCandidates(w) && w.kind === "wad") ||
    !Array.isArray(assets.textures) ||
    !assets.textures.every(
      (t) =>
        isRecord(t) &&
        t.kind === "texture" &&
        Array.isArray(t.imageCandidates) &&
        t.imageCandidates.every(isSafeAssetPath) &&
        Array.isArray(t.walCandidates) &&
        t.walCandidates.every(isSafeAssetPath),
    ) ||
    (assets.skybox !== null &&
      (!isRecord(assets.skybox) ||
        assets.skybox.kind !== "skybox" ||
        !Array.isArray(assets.skybox.faces) ||
        !assets.skybox.faces.every(
          (face) =>
            hasAssetCandidates(face) &&
            ["rt", "bk", "lf", "ft", "up", "dn"].includes(
              face.suffix as string,
            ),
        ))) ||
    !Array.isArray(assets.sprites) ||
    !assets.sprites.every(
      (s) =>
        hasAssetCandidates(s) &&
        s.kind === "sprite" &&
        isRecord(s.reference) &&
        isSafeAssetPath(s.reference.normalizedPath),
    ) ||
    !Array.isArray(assets.sounds) ||
    !assets.sounds.every(
      (s) =>
        hasAssetCandidates(s) &&
        s.kind === "sound" &&
        isRecord(s.reference) &&
        isSafeAssetPath(s.reference.normalizedPath),
    )
  ) {
    return null;
  }
  return parsed as unknown as BspDependencyManifest;
}

export function resolveBspManifestAssets(
  bspFile: ArtbinAssetCandidate,
  manifest: BspDependencyManifest,
  allFiles: readonly ArtbinAssetCandidate[],
): ResolvedBspViewerAssets {
  const scopedFiles = scopeCollectionFiles(bspFile.path, allFiles, bspFile.id);
  return {
    format: manifest.format,
    ...resolveFromPlan(bspFile, manifest.assets, scopedFiles, manifest.format),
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
  const scopedFiles = scopeCollectionFiles(bspFile.path, allFiles, bspFile.id);

  if (bspHeaderBytes && identification) {
    try {
      const world = parseBsp(bspHeaderBytes);
      const plan = planWorldAssets(world);
      return {
        format: world.format,
        ...resolveFromPlan(bspFile, plan, scopedFiles, world.format),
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

function resolveModelTextureUrl(file: ArtbinAssetCandidate): string | null {
  const ext = fileExtension(file.name);
  if (WEB_TEXTURE_EXTENSIONS.has(ext)) {
    return artbinMediaUrl(file);
  }
  if (file.has_preview) {
    return artbinMediaUrl(file, "preview=1");
  }
  if (ext === "tga" || ext === "wal") {
    return artbinMediaUrl(file, "decode=1");
  }
  return null;
}

function isNonDiffuseMapName(stem: string): boolean {
  return (
    /(?:^|[_.-])(?:normal|nrm|norm|local|bump|spec|specular|glow|emit|emissive|ao|occlusion|height|disp|rough|roughness|metal|metallic)$/i.test(
      stem,
    ) || /_[nslh]$/i.test(stem)
  );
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
  const modelDir = pathDirname(modelFile.path).toLowerCase();
  const siblings = folderFiles.filter((file) => file.id !== modelFile.id);

  const isSameDir = (file: ArtbinAssetCandidate) =>
    pathDirname(file.path).toLowerCase() === modelDir;

  // Build resource lookup map so Three.js MTLLoader & GLTFLoader resolve relative URIs
  // (e.g. `map_Kd crate.png`, `textures/albedo.tga`, `scene.bin`) against `/media/:id/:name`.
  const resourceMap: Record<string, string> = {};
  const orderedSiblings = siblings.toSorted((a, b) => {
    const aNear = isSameDir(a) ? 0 : 1;
    const bNear = isSameDir(b) ? 0 : 1;
    return aNear - bNear || a.path.localeCompare(b.path);
  });
  const modelDirPrefix = modelDir ? `${modelDir}/` : "";
  for (const file of orderedSiblings) {
    const texUrl = resolveModelTextureUrl(file);
    const resolvedUrl = texUrl ?? artbinMediaUrl(file);
    const normPath = normalizePath(file.path).toLowerCase();
    if (modelDirPrefix && normPath.startsWith(modelDirPrefix)) {
      const rel = normPath.slice(modelDirPrefix.length);
      if (rel && !resourceMap[rel]) {
        resourceMap[rel] = resolvedUrl;
      }
    }
    const baseLower = pathBasename(file.name).toLowerCase();
    if (baseLower && !resourceMap[baseLower]) {
      resourceMap[baseLower] = resolvedUrl;
    }
  }

  // Resolve .mtl companion (primarily for .obj), preferring same directory
  let mtlUrl: string | undefined;
  const mtlFiles = orderedSiblings.filter(
    (file) => fileExtension(file.name) === "mtl",
  );
  if (mtlFiles.length > 0) {
    const exactSameDir = mtlFiles.find(
      (file) => isSameDir(file) && fileStem(file.name) === stem,
    );
    const exactAny = mtlFiles.find((file) => fileStem(file.name) === stem);
    const sameDirMtls = mtlFiles.filter(isSameDir);
    const chosenMtl =
      exactSameDir ??
      exactAny ??
      (sameDirMtls.length === 1
        ? sameDirMtls[0]
        : mtlFiles.length === 1
          ? mtlFiles[0]
          : undefined);
    if (chosenMtl) {
      mtlUrl = artbinMediaUrl(chosenMtl);
    }
  }

  // Resolve available renderable textures (including .tga / .wal / has_preview game textures)
  const textureCandidates = siblings
    .flatMap((file) => {
      const url = resolveModelTextureUrl(file);
      if (!url) return [];
      const candidateStem = fileStem(file.name);
      const nonDiffuse = isNonDiffuseMapName(candidateStem);
      const dirPenalty = isSameDir(file) ? 0 : 10;
      let baseRank = 3;
      if (candidateStem === stem) baseRank = 0;
      else if (
        candidateStem === `${stem}_d` ||
        candidateStem === `${stem}_diffuse` ||
        candidateStem.startsWith(stem) ||
        stem.startsWith(candidateStem)
      ) {
        baseRank = 1;
      } else if (
        candidateStem === "skin" ||
        candidateStem === "skin0" ||
        candidateStem === "skin1" ||
        candidateStem === "default" ||
        candidateStem === "diffuse" ||
        candidateStem === "albedo"
      ) {
        baseRank = 2;
      }
      const rank = baseRank + (nonDiffuse ? 20 : 0) + dirPenalty;
      return [{ file, url, rank }];
    })
    .toSorted(
      (a, b) => a.rank - b.rank || a.file.name.localeCompare(b.file.name),
    );

  const availableTextures: ModelTextureOption[] = textureCandidates.map(
    ({ file, url }) => ({
      name: file.name,
      url,
      path: file.path,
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
    resourceMap,
  };
}
