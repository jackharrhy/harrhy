import { detectMimeType as detectStandardMimeType } from "remix/mime";

export const ARTBIN_FILE_KINDS = [
  "texture",
  "model",
  "audio",
  "map",
  "archive",
  "config",
  "other",
] as const;

export type ArtbinFileKind = (typeof ARTBIN_FILE_KINDS)[number];

const KIND_EXTENSIONS: Record<
  Exclude<ArtbinFileKind, "other">,
  readonly string[]
> = {
  texture: [
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "tga",
    "bmp",
    "pcx",
    "wal",
    "vtf",
    "dds",
    "svg",
    "avif",
    "tif",
    "tiff",
    "exr",
    "hdr",
  ],
  model: [
    "gltf",
    "glb",
    "obj",
    "mtl",
    "fbx",
    "md2",
    "md3",
    "mdl",
    "md5mesh",
    "md5anim",
    "ase",
    "lwo",
    "iqm",
    "blend",
    "stl",
    "dae",
    "ply",
  ],
  audio: [
    "wav",
    "mp3",
    "ogg",
    "oga",
    "opus",
    "flac",
    "m4a",
    "aac",
    "aiff",
    "aif",
    "mid",
    "midi",
  ],
  map: ["bsp", "map", "vmf", "rmf"],
  archive: [
    "pk3",
    "pk4",
    "pak",
    "wad",
    "zip",
    "7z",
    "rar",
    "tar",
    "gz",
    "tgz",
    "bz2",
    "xz",
    "zst",
  ],
  config: [
    "cfg",
    "txt",
    "md",
    "json",
    "xml",
    "ini",
    "yaml",
    "yml",
    "toml",
    "rc",
    "conf",
    "def",
    "mtr",
    "script",
    "gui",
    "skin",
    "sndshd",
    "shader",
    "glsl",
    "vert",
    "frag",
    "qc",
  ],
};

const EXTENSION_TO_KIND: ReadonlyMap<string, ArtbinFileKind> = (() => {
  const map = new Map<string, ArtbinFileKind>();
  for (const [kind, extensions] of Object.entries(KIND_EXTENSIONS)) {
    for (const ext of extensions) {
      map.set(ext, kind as ArtbinFileKind);
    }
  }
  return map;
})();

/**
 * Quake / id Tech / Source game-asset MIME overrides where `remix/mime` either
 * lacks an entry or assigns a non-game media type (e.g. `.bsp`, `.wad`, `.map`).
 */
const GAME_ASSET_MIME_TYPES: Readonly<Record<string, string>> = {
  // Game & legacy textures
  wal: "image/x-wal",
  pcx: "image/x-pcx",
  vtf: "image/x-vtf",
  dds: "image/x-dds",
  exr: "image/x-exr",
  hdr: "image/vnd.radiance",

  // Game maps & archives
  bsp: "application/x-bsp",
  pak: "application/x-pak",
  pk3: "application/x-pk3",
  pk4: "application/x-pk4",
  wad: "application/x-wad",
  rmf: "application/x-rmf",
  map: "text/plain",
  vmf: "text/plain",
  proc: "application/x-proc",
  cm: "application/x-cm",
  aas24: "application/x-aas",
  aas32: "application/x-aas",
  aas48: "application/x-aas",
  aas32_flybot: "application/x-aas",
  aas_cat: "application/x-aas",
  aas_mech: "application/x-aas",
  tgz: "application/gzip",
  zst: "application/zstd",

  // Game 3D models
  mdl: "model/x-mdl",
  md2: "model/x-md2",
  md3: "model/x-md3",
  md5mesh: "model/x-md5mesh",
  md5anim: "model/x-md5anim",
  ase: "model/x-ase",
  iqm: "model/x-iqm",
  lwo: "model/x-lwo",
  ply: "application/x-ply",

  // id Tech / Source configs, shaders & scripts
  cfg: "text/plain",
  rc: "text/plain",
  mtr: "text/plain",
  script: "text/plain",
  gui: "text/plain",
  skin: "text/plain",
  sndshd: "text/plain",
  af: "text/plain",
  pda: "text/plain",
  lang: "text/plain",
  dict: "text/plain",
  fx: "text/plain",
  particle: "text/plain",
  vfp: "text/plain",
  vp: "text/plain",
  fp: "text/plain",
  shader: "text/plain",
  qc: "text/plain",
  glsl: "text/plain",
  vert: "text/x-glsl",
  frag: "text/x-glsl",
};

export function extractExtension(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function detectMimeType(filename: string): string {
  const ext = extractExtension(filename);
  if (!ext) return "application/octet-stream";
  return (
    GAME_ASSET_MIME_TYPES[ext] ??
    detectStandardMimeType(ext) ??
    "application/octet-stream"
  );
}

export function detectFileKind(
  filename: string,
  mimeType?: string | null,
): ArtbinFileKind {
  const ext = extractExtension(filename);
  if (ext) {
    const byExt = EXTENSION_TO_KIND.get(ext);
    if (byExt) return byExt;
  }

  const normalizedMime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime) {
    if (normalizedMime.startsWith("image/")) return "texture";
    if (normalizedMime.startsWith("model/")) return "model";
    if (normalizedMime.startsWith("audio/")) return "audio";
    if (
      normalizedMime === "application/zip" ||
      normalizedMime === "application/gzip" ||
      normalizedMime === "application/x-tar" ||
      normalizedMime === "application/x-7z-compressed" ||
      normalizedMime === "application/vnd.rar"
    ) {
      return "archive";
    }
    if (
      normalizedMime.startsWith("text/") ||
      normalizedMime === "application/json" ||
      normalizedMime === "application/xml" ||
      normalizedMime === "application/yaml" ||
      normalizedMime === "application/toml"
    ) {
      return "config";
    }
  }

  return "other";
}

export function slugifySegment(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeFolderSlug(raw: string): string {
  return raw
    .split("/")
    .map((segment) => slugifySegment(segment))
    .filter(Boolean)
    .join("/");
}
