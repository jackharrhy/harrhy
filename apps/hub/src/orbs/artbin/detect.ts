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

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  // Game & legacy textures
  wal: "image/x-wal",
  pcx: "image/x-pcx",
  tga: "image/x-tga",
  vtf: "image/x-vtf",
  dds: "image/x-dds",
  // Standard images
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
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
  zip: "application/zip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  tar: "application/x-tar",
  gz: "application/gzip",
  tgz: "application/gzip",
  bz2: "application/x-bzip2",
  xz: "application/x-xz",
  zst: "application/zstd",

  // 3D models
  mdl: "model/x-mdl",
  md2: "model/x-md2",
  md3: "model/x-md3",
  md5mesh: "model/x-md5mesh",
  md5anim: "model/x-md5anim",
  ase: "model/x-ase",
  iqm: "model/x-iqm",
  lwo: "model/x-lwo",
  gltf: "model/gltf+json",
  glb: "model/gltf-binary",
  obj: "model/obj",
  mtl: "model/mtl",
  stl: "model/stl",
  dae: "model/vnd.collada+xml",
  ply: "application/x-ply",
  fbx: "application/octet-stream",
  blend: "application/x-blender",

  // Audio
  wav: "audio/wav",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  aiff: "audio/x-aiff",
  aif: "audio/x-aiff",
  mid: "audio/midi",
  midi: "audio/midi",

  // Text & config (including id Tech / Source shaders and scripts)
  html: "text/html",
  htm: "text/html",
  xhtml: "application/xhtml+xml",
  cfg: "text/plain",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  xml: "application/xml",
  ini: "text/plain",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  rc: "text/plain",
  conf: "text/plain",
  csv: "text/csv",
  def: "text/plain",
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

function extractExtension(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function detectMimeType(filename: string): string {
  const ext = extractExtension(filename);
  if (!ext) return "application/octet-stream";
  return EXTENSION_MIME_TYPES[ext] ?? "application/octet-stream";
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
