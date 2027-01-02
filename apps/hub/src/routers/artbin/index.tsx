import {
  buildClearSessionCookies,
  handleAuthBounceCallback,
  isSafeRelativeRedirectPath,
  readSessionFromRequest,
  type PdsSession,
} from "@harrhy/atproto";
import { OrbAuthError, OrbValidationError } from "@harrhy/orbit";
import {
  applySandboxedAssetHeaders,
  redirectToAuthBounce,
} from "@harrhy/orbit/http";
import { timingSafeEqualString } from "@harrhy/orbit/std";
import { IfNoneMatch } from "remix/headers/if-none-match";
import { redirect } from "remix/response/redirect";
import { createRouter } from "remix/router";
import { form, get, post, route } from "remix/routes";
import type { BucketLike } from "@harrhy/orbit/buckets";
import { createStorageContract } from "@harrhy/orbit/storage";
import {
  BUCKET_PREFIX_SPECS,
  type BucketKeyInputByRule,
} from "@harrhy/spec/bucket-layout";
import type { HubContext } from "../../context.ts";
import {
  getArtbinOrbStub,
  getFourmOrbStub,
  getLocalDomain,
  getOperatorDid,
  getSessionSecret,
  type HubEnv,
} from "../../env.ts";
import { buildSubdomainOrigin, getCookieDomain } from "../../host-routing.ts";
import { wantsHtml } from "../../views/error-page.ts";
import {
  ARTBIN_FILE_KINDS,
  detectMimeType,
  type ArtbinFileKind,
} from "../../orbs/artbin/detect.ts";
import {
  bspDerivativeKeys,
  type ArtbinFileDetail,
  type ArtbinFileListResult,
  type ArtbinFileRow,
  type ArtbinFileWithTags,
  type ArtbinFolderDetail,
  type ArtbinFolderWithCounts,
  type ArtbinStats,
  type ArtbinTagRow,
  type ArtbinTagWithCount,
  type CreateArtbinFolderInput,
  type CreateArtbinTagInput,
  type DeleteArtbinFileInput,
  type DeleteArtbinFileResult,
  type DeleteArtbinFolderInput,
  type DeleteArtbinFolderResult,
  type GetArtbinFileInput,
  type GetArtbinFolderInput,
  type ListArtbinFilesInput,
  type ListArtbinFoldersInput,
  type ListArtbinFolderTreeFilesInput,
  type LuckyArtbinInput,
  type MoveArtbinFolderInput,
  type MoveArtbinFolderResult,
  type RegisterArtbinFileInput,
  type TagArtbinFileInput,
  type TagArtbinFileResult,
  type UntagArtbinFileInput,
  type UntagArtbinFileResult,
  type UpdateArtbinFileInput,
  type UpdateArtbinFolderInput,
} from "../../orbs/artbin/store.ts";
import {
  createStreamingZipResponse,
  type ZipEntry,
} from "../../orbs/artbin/zip.ts";
import {
  getModelFormat,
  parseBspDependencyManifest,
  resolveBspManifestAssets,
  resolveBspViewerAssets,
  resolveModelViewerAssets,
  resolveSiblingPaletteFile,
  resolveSiblingWalColormapFile,
} from "../../orbs/artbin/bsp.ts";
import {
  decodeGameTexturePng,
  extractWadTexturePng,
  tryInspectWadBuffer,
} from "../../orbs/artbin/wad.ts";
import type {
  BspViewerProps,
  ModelViewerProps,
} from "../../shared/artbin-viewer-types.ts";
import {
  ArtbinErrorPage,
  ArtbinFilePage,
  ArtbinFolderPage,
  ArtbinFoldersPage,
  fileHref,
  folderHref,
  mediaFileHref,
  wadTextureHref,
  type ArtbinViewer,
  type ArtbinWadPreviewInfo,
  type ArtbinWadTexturePreview,
  type BrowseViewMode,
} from "../../views/artbin/index.ts";
import { renderHtml, shortUsername } from "../../views/html.ts";

export const artbinRoutes = route({
  home: get("/"),
  folders: form("/folders"),
  folder: form("/folder/*path"),
  folderPreview: get("/folder-preview/*path"),
  folderDownload: get("/folder-download/*path"),
  file: form("/file/*path"),
  media: get("/media/:fileId/*filename"),
  wadTexture: get("/api/wad-texture/:fileId/:textureName"),
  walkability: get("/api/walkability/:fileId"),
  api: route("/api", {
    lucky: post("/lucky"),
    assets: get("/assets"),
    asset: get("/assets/:fileId"),
    assetContent: get("/assets/:fileId/content"),
    upload: post("/upload"),
  }),
  login: get("/login"),
  authCallback: get("/auth/callback"),
  internalAuthCallback: get("/_auth/callback"),
  logout: post("/logout"),
});

type MaybePromise<T> = T | Promise<T>;

export interface ArtbinClient {
  isOperator(actorDid: string | null | undefined): MaybePromise<boolean>;
  listFolders(
    input?: ListArtbinFoldersInput,
  ): MaybePromise<ArtbinFolderWithCounts[]>;
  getFolder(
    input: GetArtbinFolderInput,
  ): MaybePromise<ArtbinFolderDetail | null>;
  getFolderPreviewPath?(slug: string): MaybePromise<string | null>;
  listFiles(input?: ListArtbinFilesInput): MaybePromise<ArtbinFileListResult>;
  listFolderTreeFiles?(
    input: ListArtbinFolderTreeFilesInput,
  ): MaybePromise<ArtbinFileRow[]>;
  getFile(input: GetArtbinFileInput): MaybePromise<ArtbinFileDetail | null>;
  getFileMediaMeta?(id: string): MaybePromise<ArtbinFileRow | null>;
  listTags(): MaybePromise<ArtbinTagWithCount[]>;
  stats(): MaybePromise<ArtbinStats>;
  lucky(input?: LuckyArtbinInput): MaybePromise<ArtbinFileWithTags | null>;
  createFolder(
    input: CreateArtbinFolderInput,
    actorDid?: string | null,
  ): MaybePromise<ArtbinFolderWithCounts>;
  updateFolder(
    input: UpdateArtbinFolderInput,
    actorDid?: string | null,
  ): MaybePromise<ArtbinFolderWithCounts>;
  moveFolder?(
    input: MoveArtbinFolderInput,
    actorDid?: string | null,
  ): MaybePromise<MoveArtbinFolderResult>;
  deleteFolder(
    input: DeleteArtbinFolderInput,
    actorDid?: string | null,
  ): MaybePromise<DeleteArtbinFolderResult>;
  registerFile(
    input: RegisterArtbinFileInput,
    actorDid?: string | null,
  ): MaybePromise<ArtbinFileWithTags>;
  updateFile(
    input: UpdateArtbinFileInput,
    actorDid?: string | null,
  ): MaybePromise<ArtbinFileWithTags>;
  deleteFile(
    input: DeleteArtbinFileInput,
    actorDid?: string | null,
  ): MaybePromise<DeleteArtbinFileResult>;
  createTag(
    input: CreateArtbinTagInput,
    actorDid?: string | null,
  ): MaybePromise<ArtbinTagRow>;
  tagFile(
    input: TagArtbinFileInput,
    actorDid?: string | null,
  ): MaybePromise<TagArtbinFileResult>;
  untagFile(
    input: UntagArtbinFileInput,
    actorDid?: string | null,
  ): MaybePromise<UntagArtbinFileResult>;
}

async function readBucketObjectBytes(obj: {
  body: ReadableStream | Uint8Array | ArrayBuffer | string | null;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}): Promise<Uint8Array> {
  if (typeof obj.arrayBuffer === "function") {
    return new Uint8Array(await obj.arrayBuffer());
  }
  if (obj.body === null) return new Uint8Array(0);
  if (obj.body instanceof Uint8Array) return obj.body;
  if (obj.body instanceof ArrayBuffer) return new Uint8Array(obj.body);
  if (typeof obj.body === "string") return new TextEncoder().encode(obj.body);
  return new Uint8Array(await new Response(obj.body).arrayBuffer());
}

export interface ArtbinBucketLike {
  put(
    key: string,
    value: Uint8Array | ArrayBuffer | ReadableStream | string,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<unknown>;
  get(key: string): Promise<{
    body: ReadableStream | Uint8Array | ArrayBuffer | string | null;
    size?: number;
    httpEtag?: string;
    etag?: string;
    httpMetadata?: { contentType?: string };
    writeHttpMetadata?: (headers: Headers) => void;
  } | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface ArtbinRouterDeps {
  bucket?: ArtbinBucketLike | R2Bucket;
  readSession?: (req: Request) => Promise<PdsSession | null>;
  getSessionSecret?: () => string;
  getCookieDomain?: (url: URL) => string | undefined;
  getAuthOrigin?: (url: URL) => string;
  localDomain?: string;
  operatorDid?: string | null;
  operatorToken?: string;
  /** Returns true when `did` is a 4orm member allowed to view Artbin. */
  isMember?: (did: string) => Promise<boolean>;
}

const VALID_VIEWS = new Set<BrowseViewMode>([
  "folders",
  "all",
  "textures",
  "models",
  "sounds",
  "maps",
  "other",
]);

const VALID_KINDS = new Set<string>(ARTBIN_FILE_KINDS);

const KIND_ALIASES: Readonly<Record<string, ArtbinFileKind>> = {
  textures: "texture",
  models: "model",
  sounds: "audio",
  maps: "map",
};

const OTHER_FILE_KINDS: readonly ArtbinFileKind[] = [
  "archive",
  "config",
  "other",
];

const MAX_TEXT_PREVIEW_BYTES = 100 * 1024;
export const MAX_ZIP_FILES = 2000;
export const MAX_ZIP_BYTES = 512 * 1024 * 1024;
export const MAX_ARTBIN_UPLOAD_BYTES = 256 * 1024 * 1024;
const MULTIPART_OVERHEAD_ALLOWANCE_BYTES = 1024 * 1024;

function resolveStoredAssetContentType(
  file: Pick<ArtbinFileRow, "name" | "mime_type">,
  objContentType?: string | null,
): string {
  const dbMime = file.mime_type?.trim() ?? "";
  if (dbMime && dbMime.toLowerCase() !== "application/octet-stream") {
    return dbMime;
  }
  const detected = detectMimeType(file.name);
  if (detected !== "application/octet-stream") {
    return detected;
  }
  return dbMime || objContentType?.trim() || "application/octet-stream";
}

function exceedsUploadContentLength(request: Request): boolean {
  const raw = request.headers.get("Content-Length");
  if (!raw) return false;
  const parsed = Number(raw);
  return (
    Number.isFinite(parsed) &&
    parsed > MAX_ARTBIN_UPLOAD_BYTES + MULTIPART_OVERHEAD_ALLOWANCE_BYTES
  );
}

function maxUploadLimitMessage(): string {
  return `File exceeds maximum upload size (${Math.round(MAX_ARTBIN_UPLOAD_BYTES / (1024 * 1024))} MB)`;
}

function parseBrowseView(raw: string | null): BrowseViewMode {
  const clean = raw?.trim().toLowerCase() ?? "";
  return VALID_VIEWS.has(clean as BrowseViewMode)
    ? (clean as BrowseViewMode)
    : "folders";
}

function viewToFileKind(view: BrowseViewMode): ArtbinFileKind | undefined {
  switch (view) {
    case "textures":
      return "texture";
    case "models":
      return "model";
    case "sounds":
      return "audio";
    case "maps":
      return "map";
    default:
      return undefined;
  }
}

function parseArtbinKind(
  raw: string | null | undefined,
): ArtbinFileKind | null {
  const clean = raw?.trim().toLowerCase() ?? "";
  if (!clean) return null;
  if (VALID_KINDS.has(clean)) return clean as ArtbinFileKind;
  return KIND_ALIASES[clean] ?? null;
}

function isTextPreviewableFile(
  file: Pick<ArtbinFileRow, "mime_type" | "kind" | "name">,
): boolean {
  const mime = file.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/yaml" ||
    mime === "application/toml" ||
    mime === "application/javascript" ||
    mime === "model/mtl"
  ) {
    return true;
  }
  return file.kind === "config";
}

function decodeUtf8TextPreview(bytes: Uint8Array): string | null {
  const probeLen = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < probeLen; i += 1) {
    if (bytes[i] === 0) return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeWildcardPath(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return null;
  const decodedSegments: string[] = [];
  for (const seg of trimmed.split("/")) {
    if (!seg) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return null;
    }
    if (decoded === "." || decoded === ".." || decoded.includes("\0")) {
      return null;
    }
    decodedSegments.push(decoded);
  }
  return decodedSegments.length > 0 ? decodedSegments.join("/") : null;
}

function sanitizeUploadFilename(rawName: string): string | null {
  const base = rawName
    .replaceAll("\\", "/")
    .split("/")
    .pop()
    ?.trim()
    .replace(/[\0\r\n]/g, "");
  if (!base || base === "." || base === "..") return null;
  return base.slice(0, 255);
}

function formStr(formData: FormData, key: string): string {
  const raw = formData.get(key);
  return typeof raw === "string" ? raw.trim() : "";
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function sniffImageDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  // PNG: 8-byte signature + IHDR chunk (width @ 16..19, height @ 20..23 big-endian)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height };
  }

  // GIF87a / GIF89a: width @ 6..7, height @ 8..9 little-endian
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG SOF0 / SOF2 markers
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1]!;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLength = view.getUint16(offset + 2, false);
      if (segLength < 2) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 9 <= bytes.length) {
          const height = view.getUint16(offset + 5, false);
          const width = view.getUint16(offset + 7, false);
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      offset += 2 + segLength;
    }
  }

  return null;
}

function isOrbAuthError(err: unknown): boolean {
  if (err instanceof OrbAuthError) return true;
  if (err instanceof Error) {
    return err.name === "OrbAuthError" || err.message.startsWith("Forbidden:");
  }
  return false;
}

function errorMessageOf(err: unknown): string {
  if (err instanceof OrbValidationError) return err.message;
  if (err instanceof Error) return err.message;
  return "Operation failed";
}

function withQueryMessage(
  pathname: string,
  params: { notice?: string; error?: string },
): string {
  const sp = new URLSearchParams();
  if (params.notice) sp.set("notice", params.notice);
  if (params.error) sp.set("error", params.error);
  const qs = sp.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function wantsJsonResponse(request: Request): boolean {
  const accept = request.headers.get("Accept") ?? "";
  return accept.includes("application/json");
}

function sanitizeRelativeReturnTo(raw: string | null): string {
  const trimmed = raw?.trim() ?? "";
  return isSafeRelativeRedirectPath(trimmed) ? trimmed : "/";
}

export function createArtbinRouter(
  client: ArtbinClient,
  deps: ArtbinRouterDeps = {},
) {
  const readSession = deps.readSession ?? (async () => null);
  const getSessionSecretFn = deps.getSessionSecret ?? (() => "");
  const getCookieDomainFn = deps.getCookieDomain ?? (() => undefined);
  const getAuthOriginFn =
    deps.getAuthOrigin ?? ((url: URL) => `${url.protocol}//auth.${url.host}`);
  const localDomain = deps.localDomain ?? "harrhy.xyz";
  const bucket = deps.bucket as ArtbinBucketLike | undefined;

  async function resolveViewer(request: Request): Promise<ArtbinViewer | null> {
    const session = await readSession(request);
    if (!session?.did) return null;
    const isOperator = deps.operatorDid
      ? session.did === deps.operatorDid
      : await client.isOperator(session.did);
    return {
      did: session.did,
      handle: session.handle,
      shortHandle: shortUsername(session.handle, localDomain),
      isOperator,
    };
  }

  async function requireOperator(
    request: Request,
    options: { allowBearer?: boolean; jsonErrors?: boolean } = {},
  ): Promise<
    | { ok: true; actorDid: string | undefined }
    | { ok: false; response: Response }
  > {
    const authHeader = request.headers.get("Authorization") ?? "";
    if (options.allowBearer && authHeader.startsWith("Bearer ")) {
      const provided = authHeader.slice("Bearer ".length).trim();
      const expected = deps.operatorToken?.trim() ?? "";
      if (provided && expected && timingSafeEqualString(provided, expected)) {
        return {
          ok: true,
          actorDid: deps.operatorDid?.trim() || undefined,
        };
      }
      return {
        ok: false,
        response: options.jsonErrors
          ? Response.json({ error: "Unauthorized" }, { status: 401 })
          : new Response("Unauthorized", { status: 401 }),
      };
    }

    const session = await readSession(request);
    if (!session?.did) {
      return {
        ok: false,
        response: options.jsonErrors
          ? Response.json({ error: "Unauthorized" }, { status: 401 })
          : new Response("Unauthorized", { status: 401 }),
      };
    }

    const allowed = await client.isOperator(session.did);
    if (!allowed) {
      return {
        ok: false,
        response: options.jsonErrors
          ? Response.json({ error: "Forbidden" }, { status: 403 })
          : new Response("Forbidden", { status: 403 }),
      };
    }

    return { ok: true, actorDid: session.did };
  }

  async function renderError(
    request: Request,
    url: URL,
    status: 404 | 500,
    message?: string,
  ): Promise<Response> {
    if (!wantsHtml(request)) {
      return new Response(message ?? (status === 404 ? "Not found" : "Error"), {
        status,
      });
    }
    const viewer =
      status === 404 ? await resolveViewer(request).catch(() => null) : null;
    return renderHtml(
      <ArtbinErrorPage
        status={status}
        message={message}
        viewer={viewer}
        requestUrl={url}
        authOrigin={getAuthOriginFn(url)}
      />,
      status,
    );
  }

  async function renderBrowsePage(
    request: Request,
    url: URL,
    basePath: "/" | "/folders",
  ): Promise<Response> {
    const view = parseBrowseView(url.searchParams.get("view"));
    const query = (url.searchParams.get("q") ?? "").trim();
    const tag = (url.searchParams.get("tag") ?? "").trim() || null;
    const rawLimit = Number(url.searchParams.get("limit") ?? "48");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
      : 48;
    const rawOffset = Number(url.searchParams.get("offset") ?? "0");
    const offset = Number.isFinite(rawOffset)
      ? Math.max(Math.trunc(rawOffset), 0)
      : 0;

    const isFileListing = view !== "folders" || Boolean(query) || Boolean(tag);

    const [viewer, stats, tags, rawFolders] = await Promise.all([
      resolveViewer(request),
      client.stats(),
      client.listTags(),
      !isFileListing
        ? client.listFolders({ parentId: null })
        : Promise.resolve([]),
    ]);
    const folders = rawFolders.filter((f) => !f.slug.startsWith("_"));

    let files: ArtbinFileWithTags[] = [];
    let totalFiles = 0;
    let hasMore = false;

    if (isFileListing) {
      const res = await client.listFiles({
        kind: view === "other" ? undefined : viewToFileKind(view),
        kinds: view === "other" ? OTHER_FILE_KINDS : undefined,
        q: query || undefined,
        tag: tag ?? undefined,
        limit,
        offset,
      });
      files = res.files;
      totalFiles = res.total;
      hasMore = res.hasMore;
    }

    return renderHtml(
      <ArtbinFoldersPage
        viewer={viewer}
        requestUrl={url}
        authOrigin={getAuthOriginFn(url)}
        basePath={basePath}
        view={view}
        query={query}
        tag={tag}
        stats={stats}
        folders={folders}
        files={files}
        totalFiles={totalFiles}
        limit={limit}
        offset={offset}
        hasMore={hasMore}
        tags={tags}
        notice={url.searchParams.get("notice")}
        error={url.searchParams.get("error")}
      />,
    );
  }

  async function uploadSingleFileToFolder(
    targetBucket: ArtbinBucketLike,
    folder: { id: string; slug: string },
    uploaded: File,
    actorDid: string | undefined,
    options: { source?: string | null; sourceArchive?: string | null } = {},
  ): Promise<ArtbinFileWithTags> {
    const safeName = sanitizeUploadFilename(uploaded.name);
    if (!safeName) {
      throw new OrbValidationError([{ message: "Invalid upload filename" }]);
    }
    if (uploaded.size > MAX_ARTBIN_UPLOAD_BYTES) {
      throw new OrbValidationError([
        {
          message: `File exceeds maximum upload size (${Math.round(MAX_ARTBIN_UPLOAD_BYTES / (1024 * 1024))} MB)`,
        },
      ]);
    }
    const r2Key = `${folder.slug}/${safeName}`;
    const buf = await uploaded.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const sha256 = await sha256Hex(buf);
    const detectedMime = detectMimeType(safeName);
    const providedMime = uploaded.type?.trim() ?? "";
    const mimeType =
      detectedMime !== "application/octet-stream"
        ? detectedMime
        : providedMime || detectedMime;
    const dimensions = sniffImageDimensions(bytes);

    const artbinStorage = createStorageContract<
      { did: string; isOperator: boolean },
      BucketKeyInputByRule
    >({
      specs: BUCKET_PREFIX_SPECS,
      resolveBucket: (name) =>
        name === "harrhy-artbin"
          ? (targetBucket as unknown as BucketLike)
          : null,
      resolveActorDid: (p) => p.did,
      isOperator: (p) => p.isOperator,
    });
    const artbinScope = artbinStorage.openScope("artbin-files", {
      did: actorDid?.trim() || "did:orbit:bearer-operator",
      isOperator: true,
    });
    const { tracked } = await artbinScope.putAndTrack(
      { path: r2Key },
      bytes,
      {
        httpMetadata: { contentType: mimeType },
        customMetadata: { sha256 },
      },
      async (receipt) =>
        await client.registerFile(
          {
            folderId: folder.id,
            name: safeName,
            path: receipt.dbValue,
            mimeType,
            size: bytes.byteLength,
            width: dimensions?.width ?? null,
            height: dimensions?.height ?? null,
            sha256,
            source: options.source ?? null,
            sourceArchive: options.sourceArchive ?? null,
          },
          actorDid,
        ),
    );
    return tracked;
  }

  async function loadScopedTreeFilesForAsset(
    detail: ArtbinFileDetail,
  ): Promise<ArtbinFileRow[]> {
    if (!client.listFolderTreeFiles) {
      return [detail.file];
    }
    const rootFolderId =
      detail.breadcrumbs[0]?.id ?? detail.folder?.id ?? detail.file.folder_id;
    const rootSlug = detail.breadcrumbs[0]?.slug ?? detail.folder?.slug ?? "";

    const [ownTree, providedDetail] = await Promise.all([
      client.listFolderTreeFiles({ folderId: rootFolderId, limit: 20000 }),
      rootSlug !== "_provided" && rootSlug !== "provided"
        ? Promise.resolve(client.getFolder({ slug: "_provided", limit: 1 }))
            .catch(() => null)
            .then(
              (found) =>
                found ??
                Promise.resolve(
                  client.getFolder({ slug: "provided", limit: 1 }),
                ).catch(() => null),
            )
        : Promise.resolve(null),
    ]);

    if (!providedDetail || providedDetail.folder.id === rootFolderId) {
      return ownTree;
    }

    const providedTree = await client.listFolderTreeFiles({
      folderId: providedDetail.folder.id,
      limit: 20000,
    });
    if (providedTree.length === 0) return ownTree;

    const seen = new Set<string>();
    const combined: ArtbinFileRow[] = [];
    for (const item of ownTree) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    for (const item of providedTree) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    return combined;
  }

  const PUBLIC_ARTBIN_PATHS = new Set([
    "/login",
    "/logout",
    "/auth/callback",
    "/_auth/callback",
    "/healthz",
  ]);

  const router = createRouter({
    middleware: [
      async ({ request, url }, next) => {
        if (!deps.isMember) return next();
        const path = url.pathname;
        if (PUBLIC_ARTBIN_PATHS.has(path)) return next();
        if (path === "/api/upload" && request.method === "POST") return next();

        const session = await readSession(request);
        if (!session?.did) {
          if (
            (request.method === "GET" || request.method === "HEAD") &&
            wantsHtml(request)
          ) {
            return redirectToAuthBounce(getAuthOriginFn(url), url.toString());
          }
          return new Response("Authentication required", { status: 401 });
        }

        const isOp = deps.operatorDid
          ? session.did === deps.operatorDid
          : await client.isOperator(session.did);
        const allowed = isOp || (await deps.isMember(session.did));
        if (!allowed) {
          if (wantsHtml(request)) {
            return renderHtml(
              <ArtbinErrorPage
                status={403}
                message="Artbin is restricted to 4orm members."
                viewer={{
                  did: session.did,
                  handle: session.handle,
                  shortHandle: shortUsername(session.handle, localDomain),
                  isOperator: false,
                }}
                requestUrl={url}
                authOrigin={getAuthOriginFn(url)}
              />,
              403,
            );
          }
          return new Response("Forbidden: 4orm membership required.", {
            status: 403,
          });
        }

        const res = await next();
        const cc = res.headers.get("Cache-Control");
        if (cc && /\bpublic\b/i.test(cc)) {
          const headers = new Headers(res.headers);
          headers.set("Cache-Control", cc.replace(/\bpublic\b/gi, "private"));
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers,
          });
        }
        return res;
      },
    ],
    defaultHandler: ({ request, url }) => renderError(request, url, 404),
  });

  router.map(artbinRoutes.home, ({ request, url }) =>
    renderBrowsePage(request, url, "/"),
  );

  router.map(artbinRoutes.folders, {
    actions: {
      index({ request, url }) {
        return renderBrowsePage(request, url, "/folders");
      },
      async action({ request }) {
        const auth = await requireOperator(request);
        if (!auth.ok) return auth.response;

        const formData = await request.formData().catch(() => null);
        if (!formData) {
          return redirect(
            withQueryMessage("/folders", { error: "Invalid form submission" }),
            303,
          );
        }

        const name = formStr(formData, "name");
        const description = formStr(formData, "description") || null;
        if (!name) {
          return redirect(
            withQueryMessage("/folders", { error: "Folder name is required" }),
            303,
          );
        }

        try {
          const created = await client.createFolder(
            { name, parentId: null, description },
            auth.actorDid,
          );
          return redirect(
            withQueryMessage(folderHref(created.slug), {
              notice: `Created folder "${created.name}".`,
            }),
            303,
          );
        } catch (err) {
          if (isOrbAuthError(err)) {
            return new Response("Forbidden", { status: 403 });
          }
          return redirect(
            withQueryMessage("/folders", { error: errorMessageOf(err) }),
            303,
          );
        }
      },
    },
  });

  router.map(artbinRoutes.folder, {
    actions: {
      async index({ request, url, params }) {
        const slug = decodeWildcardPath(params.path);
        if (!slug) {
          return renderError(request, url, 404, "Folder not found.");
        }
        const view = parseBrowseView(url.searchParams.get("view"));
        const query = (url.searchParams.get("q") ?? "").trim();
        const tag = (url.searchParams.get("tag") ?? "").trim() || null;
        const isFiltered = view !== "folders" || Boolean(query) || Boolean(tag);
        const rawLimit = Number(url.searchParams.get("limit") ?? "60");
        const limit = Number.isFinite(rawLimit)
          ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
          : 60;
        const rawOffset = Number(url.searchParams.get("offset") ?? "0");
        const offset = Number.isFinite(rawOffset)
          ? Math.max(Math.trunc(rawOffset), 0)
          : 0;

        const [detail, viewer] = await Promise.all([
          client.getFolder({
            slug,
            limit: isFiltered ? 1 : limit,
            offset: isFiltered ? 0 : offset,
          }),
          resolveViewer(request),
        ]);
        if (!detail) {
          return renderError(request, url, 404, "Folder not found.");
        }

        const [allFolders, filteredRes] = await Promise.all([
          viewer?.isOperator
            ? client.listFolders({ includeAll: true })
            : Promise.resolve([]),
          isFiltered
            ? client.listFiles({
                folderId: detail.folder.id,
                kind: view === "other" ? undefined : viewToFileKind(view),
                kinds: view === "other" ? OTHER_FILE_KINDS : undefined,
                q: query || undefined,
                tag: tag ?? undefined,
                sort: "name",
                limit,
                offset,
              })
            : Promise.resolve(null),
        ]);

        const pageFiles = filteredRes ? filteredRes.files : detail.files;
        const totalFiles = filteredRes
          ? filteredRes.total
          : (detail.totalDirectFiles ??
            detail.folder.directFileCount ??
            detail.files.length);
        const hasMore = filteredRes
          ? filteredRes.hasMore
          : Boolean(detail.hasMoreFiles);

        return renderHtml(
          <ArtbinFolderPage
            viewer={viewer}
            requestUrl={url}
            authOrigin={getAuthOriginFn(url)}
            detail={detail}
            allFolders={allFolders}
            view={view}
            query={query}
            tag={tag}
            files={pageFiles}
            totalFiles={totalFiles}
            limit={limit}
            offset={offset}
            hasMore={hasMore}
            notice={url.searchParams.get("notice")}
            error={url.searchParams.get("error")}
            luckyScope={url.searchParams.get("luckyScope")}
          />,
        );
      },

      async action({ request, params }) {
        const auth = await requireOperator(request);
        if (!auth.ok) return auth.response;

        const slug = decodeWildcardPath(params.path);
        if (!slug) return new Response("Folder not found", { status: 404 });

        const detail = await client.getFolder({ slug, limit: 1 });
        if (!detail) return new Response("Folder not found", { status: 404 });

        const currentHref = folderHref(detail.folder.slug);
        if (exceedsUploadContentLength(request)) {
          return new Response(maxUploadLimitMessage(), { status: 413 });
        }
        const formData = await request.formData().catch(() => null);
        if (!formData) {
          return redirect(
            withQueryMessage(currentHref, { error: "Invalid form submission" }),
            303,
          );
        }

        const intent =
          formStr(formData, "action") || formStr(formData, "_action");

        try {
          if (
            intent === "update-folder" ||
            intent === "rename" ||
            intent === "update-description"
          ) {
            const hasNameField = formData.has("name");
            const hasDescField = formData.has("description");
            const nextName = formStr(formData, "name");
            if (hasNameField && !nextName) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Folder name cannot be empty",
                }),
                303,
              );
            }
            const updated = await client.updateFolder(
              {
                id: detail.folder.id,
                ...(hasNameField ? { name: nextName } : {}),
                ...(hasDescField
                  ? { description: formStr(formData, "description") || null }
                  : {}),
              },
              auth.actorDid,
            );
            return redirect(
              withQueryMessage(folderHref(updated.slug), {
                notice: `Updated folder "${updated.name}".`,
              }),
              303,
            );
          }

          if (intent === "move-folder") {
            if (!client.moveFolder) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Folder move is not supported",
                }),
                303,
              );
            }
            const rawTarget = formStr(formData, "targetParentId");
            const moved = await client.moveFolder(
              {
                id: detail.folder.id,
                targetParentId: rawTarget || null,
              },
              auth.actorDid,
            );
            if (bucket && moved.renames.length > 0) {
              const artbinScope = createStorageContract<
                { did: string; isOperator: boolean },
                BucketKeyInputByRule
              >({
                specs: BUCKET_PREFIX_SPECS,
                resolveBucket: (name) =>
                  name === "harrhy-artbin"
                    ? (bucket as unknown as BucketLike)
                    : null,
                resolveActorDid: (p) => p.did,
                isOperator: (p) => p.isOperator,
              }).openScope("artbin-files", {
                did: auth.actorDid?.trim() || "did:orbit:bearer-operator",
                isOperator: true,
              });
              for (const rename of moved.renames) {
                const existing = await artbinScope.head(rename.from);
                if (!existing) continue;
                await artbinScope.moveObject(rename.from, rename.to, {
                  overwrite: true,
                });
              }
            }
            return redirect(
              withQueryMessage(folderHref(moved.folder.slug), {
                notice: `Moved folder to "${moved.folder.slug}".`,
              }),
              303,
            );
          }

          if (intent === "create-folder") {
            const name = formStr(formData, "name");
            const description = formStr(formData, "description") || null;
            if (!name) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Subfolder name is required",
                }),
                303,
              );
            }
            const created = await client.createFolder(
              {
                name,
                parentId: detail.folder.id,
                description,
              },
              auth.actorDid,
            );
            return redirect(
              withQueryMessage(folderHref(created.slug), {
                notice: `Created folder "${created.name}".`,
              }),
              303,
            );
          }

          if (intent === "upload") {
            if (!bucket) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "ARTBIN_BUCKET is not configured",
                }),
                303,
              );
            }
            const entries = [
              ...formData.getAll("files"),
              ...formData.getAll("file"),
            ].filter(
              (item): item is File =>
                item instanceof File && item.name.trim().length > 0,
            );
            if (entries.length === 0) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Select at least one file to upload",
                }),
                303,
              );
            }
            const totalUploadBytes = entries.reduce(
              (sum, item) => sum + item.size,
              0,
            );
            if (
              totalUploadBytes > MAX_ARTBIN_UPLOAD_BYTES ||
              entries.some((item) => item.size > MAX_ARTBIN_UPLOAD_BYTES)
            ) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: maxUploadLimitMessage(),
                }),
                303,
              );
            }

            const source = formStr(formData, "source") || null;
            let uploadedCount = 0;
            for (const entry of entries) {
              await uploadSingleFileToFolder(
                bucket,
                detail.folder,
                entry,
                auth.actorDid,
                { source },
              );
              uploadedCount += 1;
            }

            return redirect(
              withQueryMessage(currentHref, {
                notice: `Uploaded ${uploadedCount} ${uploadedCount === 1 ? "file" : "files"}.`,
              }),
              303,
            );
          }

          if (intent === "delete-folder") {
            if (formData.has("confirmName")) {
              const confirmName = formStr(formData, "confirmName");
              if (confirmName !== detail.folder.name) {
                return redirect(
                  withQueryMessage(currentHref, {
                    error: "Folder name confirmation did not match",
                  }),
                  303,
                );
              }
            }
            const parentSlug =
              detail.breadcrumbs.length >= 2
                ? detail.breadcrumbs[detail.breadcrumbs.length - 2]!.slug
                : null;
            const deleted = await client.deleteFolder(
              { id: detail.folder.id },
              auth.actorDid,
            );
            if (bucket && deleted.paths.length > 0) {
              await Promise.all(
                deleted.paths.map((r2Key) => bucket.delete(r2Key)),
              );
            }
            const targetHref = parentSlug ? folderHref(parentSlug) : "/folders";
            return redirect(
              withQueryMessage(targetHref, {
                notice: `Deleted folder "${detail.folder.name}".`,
              }),
              303,
            );
          }

          return redirect(
            withQueryMessage(currentHref, {
              error: `Unknown folder action: ${intent || "(empty)"}`,
            }),
            303,
          );
        } catch (err) {
          if (isOrbAuthError(err)) {
            return new Response("Forbidden", { status: 403 });
          }
          return redirect(
            withQueryMessage(currentHref, { error: errorMessageOf(err) }),
            303,
          );
        }
      },
    },
  });

  router.map(artbinRoutes.file, {
    actions: {
      async index({ request, url, params }) {
        const path = decodeWildcardPath(params.path);
        if (!path) {
          return renderError(request, url, 404, "File not found.");
        }
        const [detail, viewer] = await Promise.all([
          client.getFile({ path }),
          resolveViewer(request),
        ]);
        if (!detail) {
          return renderError(request, url, 404, "File not found.");
        }

        let bspViewerProps: BspViewerProps | null = null;
        let modelViewerProps: ModelViewerProps | null = null;
        let wadTextures: ArtbinWadTexturePreview[] | undefined;
        let wadInfo: ArtbinWadPreviewInfo | null = null;
        let textContent: string | null = null;
        let textTruncated = false;

        const lowerName = detail.file.name.toLowerCase();
        const isBsp = detail.file.kind === "map" && lowerName.endsWith(".bsp");
        const modelFormat =
          detail.file.kind === "model"
            ? getModelFormat(detail.file.name)
            : null;
        const isWad = lowerName.endsWith(".wad");

        if (isBsp) {
          const manifestPath = detail.file.path.replace(
            /\.bsp$/i,
            ".artbin-bsp.json",
          );
          const walkabilityPath = detail.file.path.replace(
            /\.bsp$/i,
            ".tea-maps-walkability.json",
          );
          const [treeFiles, manifestObj, walkObj] = await Promise.all([
            loadScopedTreeFilesForAsset(detail),
            bucket ? bucket.get(manifestPath) : Promise.resolve(null),
            bucket ? bucket.get(walkabilityPath) : Promise.resolve(null),
          ]);

          const manifest = manifestObj
            ? parseBspDependencyManifest(
                new TextDecoder().decode(
                  await readBucketObjectBytes(manifestObj),
                ),
              )
            : null;

          let resolved;
          if (manifest) {
            resolved = resolveBspManifestAssets(
              detail.file,
              manifest,
              treeFiles,
            );
          } else {
            let bspBytes: Uint8Array | undefined;
            if (bucket) {
              const bspObj = await bucket.get(detail.file.path);
              if (bspObj) {
                bspBytes = await readBucketObjectBytes(bspObj);
              }
            }
            resolved = resolveBspViewerAssets(detail.file, treeFiles, bspBytes);
          }

          const walkabilityUrl =
            walkObj && resolved.format !== "quake2-bsp38"
              ? `/api/walkability/${encodeURIComponent(detail.file.id)}`
              : undefined;

          bspViewerProps = {
            bspUrl: mediaFileHref(detail.file),
            wadUrls: resolved.wadUrls,
            walkabilityUrl,
            paletteUrl: resolved.paletteUrl,
            format: resolved.format,
            gameAssets: resolved.gameAssetUrls,
            skybox: resolved.skyboxUrls,
            sprites: resolved.spriteUrls,
            sounds: resolved.soundUrls,
            height: 560,
          };
        } else if (modelFormat) {
          const folderFiles = client.listFolderTreeFiles
            ? await client.listFolderTreeFiles({
                folderId: detail.file.folder_id,
                limit: 2000,
              })
            : [detail.file];
          const resolved = resolveModelViewerAssets(detail.file, folderFiles);
          if (resolved.format) {
            modelViewerProps = {
              modelUrl: mediaFileHref(detail.file),
              format: resolved.format,
              mtlUrl: resolved.mtlUrl,
              textureUrl: resolved.textureUrl,
              textures: resolved.availableTextures,
              animUrls: resolved.animUrls,
              resourceMap: resolved.resourceMap,
              height: 450,
            };
          }
        } else if (isWad && bucket) {
          const wadObj = await bucket.get(detail.file.path);
          if (wadObj) {
            const wadBytes = await readBucketObjectBytes(wadObj);
            const inspected = tryInspectWadBuffer(wadBytes);
            if (inspected) {
              const nameCounts = new Map<string, number>();
              for (const tex of inspected.textures) {
                const key = tex.name.toLowerCase();
                nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
              }
              wadInfo = {
                version: inspected.version,
                lumpCount: inspected.lumpCount,
                warnings: inspected.warnings,
              };
              wadTextures = inspected.textures.map((t) => {
                const hasDuplicate =
                  (nameCounts.get(t.name.toLowerCase()) ?? 0) > 1;
                const urlKey = hasDuplicate ? `${t.name}~${t.index}` : t.name;
                return {
                  index: t.index,
                  name: t.name,
                  width: t.width,
                  height: t.height,
                  isTransparent: t.isTransparent,
                  url: wadTextureHref(detail.file.id, urlKey),
                };
              });
            }
          }
        } else if (isTextPreviewableFile(detail.file) && bucket) {
          if (detail.file.size > MAX_TEXT_PREVIEW_BYTES) {
            textTruncated = true;
          } else {
            const textObj = await bucket.get(detail.file.path);
            if (textObj) {
              const textBytes = await readBucketObjectBytes(textObj);
              if (textBytes.byteLength > MAX_TEXT_PREVIEW_BYTES) {
                textTruncated = true;
              } else {
                textContent = decodeUtf8TextPreview(textBytes);
              }
            }
          }
        }

        return renderHtml(
          <ArtbinFilePage
            viewer={viewer}
            requestUrl={url}
            authOrigin={getAuthOriginFn(url)}
            detail={detail}
            bspViewerProps={bspViewerProps}
            modelViewerProps={modelViewerProps}
            wadTextures={wadTextures}
            wadInfo={wadInfo}
            textContent={textContent}
            textTruncated={textTruncated}
            notice={url.searchParams.get("notice")}
            error={url.searchParams.get("error")}
            luckyScope={url.searchParams.get("luckyScope")}
          />,
        );
      },

      async action({ request, params }) {
        const auth = await requireOperator(request);
        if (!auth.ok) return auth.response;

        const path = decodeWildcardPath(params.path);
        if (!path) return new Response("File not found", { status: 404 });

        const detail = await client.getFile({ path });
        if (!detail) return new Response("File not found", { status: 404 });

        const currentHref = fileHref(detail.file.path);
        const formData = await request.formData().catch(() => null);
        if (!formData) {
          return redirect(
            withQueryMessage(currentHref, { error: "Invalid form submission" }),
            303,
          );
        }

        const intent =
          formStr(formData, "action") || formStr(formData, "_action");

        try {
          if (intent === "tag") {
            const tagName =
              formStr(formData, "tagName") || formStr(formData, "tag");
            if (!tagName) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Tag name is required",
                }),
                303,
              );
            }
            const tagged = await client.tagFile(
              { fileId: detail.file.id, tagName },
              auth.actorDid,
            );
            return redirect(
              withQueryMessage(currentHref, {
                notice: `Added tag "${tagged.tag.name}".`,
              }),
              303,
            );
          }

          if (intent === "untag") {
            const tagSlug =
              formStr(formData, "tagSlug") || formStr(formData, "tag");
            if (!tagSlug) {
              return redirect(
                withQueryMessage(currentHref, {
                  error: "Tag slug is required",
                }),
                303,
              );
            }
            await client.untagFile(
              { fileId: detail.file.id, tagSlug },
              auth.actorDid,
            );
            return redirect(
              withQueryMessage(currentHref, {
                notice: `Removed tag "${tagSlug}".`,
              }),
              303,
            );
          }

          if (intent === "delete-file") {
            const deleted = await client.deleteFile(
              { id: detail.file.id },
              auth.actorDid,
            );
            if (bucket && deleted.path) {
              const keysToDelete = new Set<string>([deleted.path]);
              if (detail.file.has_preview) {
                keysToDelete.add(`${deleted.path}.preview.png`);
                keysToDelete.add(`${deleted.path}.thumbnail.webp`);
              }
              for (const derivative of bspDerivativeKeys(deleted.path)) {
                keysToDelete.add(derivative);
              }
              await Promise.all(
                [...keysToDelete].map((key) => bucket.delete(key)),
              );
            }
            const targetHref = detail.folder
              ? folderHref(detail.folder.slug)
              : "/folders";
            return redirect(
              withQueryMessage(targetHref, {
                notice: `Deleted "${detail.file.name}".`,
              }),
              303,
            );
          }

          return redirect(
            withQueryMessage(currentHref, {
              error: `Unknown file action: ${intent || "(empty)"}`,
            }),
            303,
          );
        } catch (err) {
          if (isOrbAuthError(err)) {
            return new Response("Forbidden", { status: 403 });
          }
          return redirect(
            withQueryMessage(currentHref, { error: errorMessageOf(err) }),
            303,
          );
        }
      },
    },
  });

  router.map(artbinRoutes.folderPreview, async ({ request, params }) => {
    if (!bucket) {
      return new Response("Media storage not configured", { status: 503 });
    }
    const slug = decodeWildcardPath(params.path);
    if (!slug) {
      return new Response("Folder preview not found", { status: 404 });
    }
    const previewPath = client.getFolderPreviewPath
      ? await client.getFolderPreviewPath(slug)
      : ((await client.getFolder({ slug, limit: 1 }))?.folder.preview_path ??
        null);
    if (!previewPath) {
      return new Response("Folder preview not found", { status: 404 });
    }
    const obj = await bucket.get(previewPath);
    if (!obj) {
      return new Response("Folder preview object not found", { status: 404 });
    }
    const detectedMime = detectMimeType(previewPath);
    const contentType = detectedMime.startsWith("image/")
      ? detectedMime
      : obj.httpMetadata?.contentType || "image/png";
    const headers = applySandboxedAssetHeaders(new Headers(), {
      contentType,
      cacheControl: { public: true, maxAge: 86400 },
    });
    const etag =
      obj.httpEtag ||
      (obj.etag ? `"${obj.etag.replace(/^"+|"+$/g, "")}"` : null);
    if (etag) {
      headers.set("ETag", etag);
      if (
        IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag)
      ) {
        return new Response(null, { status: 304, headers });
      }
    }
    return new Response(
      request.method === "HEAD" ? null : (obj.body as BodyInit | null),
      { status: 200, headers },
    );
  });

  router.map(artbinRoutes.folderDownload, async ({ params }) => {
    if (!bucket) {
      return new Response("Media storage not configured", { status: 503 });
    }
    const slug = decodeWildcardPath(params.path);
    if (!slug) {
      return new Response("Folder not found", { status: 404 });
    }
    const detail = await client.getFolder({ slug });
    if (!detail) {
      return new Response("Folder not found", { status: 404 });
    }
    const treeFiles = client.listFolderTreeFiles
      ? await client.listFolderTreeFiles({
          folderId: detail.folder.id,
          limit: MAX_ZIP_FILES + 1,
        })
      : detail.files;
    if (treeFiles.length > MAX_ZIP_FILES) {
      return new Response(
        `Archive exceeds maximum file limit (${MAX_ZIP_FILES} files).`,
        { status: 413 },
      );
    }
    const totalZipBytes = treeFiles.reduce(
      (sum, f) => sum + (Number.isFinite(f.size) ? Math.max(0, f.size) : 0),
      0,
    );
    if (totalZipBytes > MAX_ZIP_BYTES) {
      return new Response(
        `Archive exceeds maximum size limit (${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB).`,
        { status: 413 },
      );
    }
    const prefix = `${detail.folder.slug}/`;
    const activeBucket = bucket;
    let streamedBytes = 0;
    async function* generateEntries(): AsyncGenerator<ZipEntry> {
      for (const f of treeFiles) {
        const obj = await activeBucket.get(f.path);
        if (!obj) continue;
        if (
          typeof obj.size === "number" &&
          streamedBytes + obj.size > MAX_ZIP_BYTES
        ) {
          throw new Error("Archive exceeds maximum size limit");
        }
        const bytes = await readBucketObjectBytes(obj);
        streamedBytes += bytes.byteLength;
        if (streamedBytes > MAX_ZIP_BYTES) {
          throw new Error("Archive exceeds maximum size limit");
        }
        const relName = f.path.startsWith(prefix)
          ? f.path.slice(prefix.length)
          : f.name;
        yield {
          name: relName,
          bytes,
          modifiedAt: new Date(f.created_at),
        };
      }
    }
    const zipFilename = `${detail.folder.slug.split("/").pop() || "artbin"}.zip`;
    return createStreamingZipResponse(generateEntries(), zipFilename);
  });

  router.map(artbinRoutes.walkability, async ({ params }) => {
    if (!bucket) {
      return new Response("Media storage not configured", { status: 503 });
    }
    const file = client.getFileMediaMeta
      ? await client.getFileMediaMeta(params.fileId)
      : ((await client.getFile({ id: params.fileId }))?.file ?? null);
    if (!file) {
      return new Response("Map not found", { status: 404 });
    }
    const walkabilityPath = file.path.replace(
      /\.bsp$/i,
      ".tea-maps-walkability.json",
    );
    const obj = await bucket.get(walkabilityPath);
    if (!obj) {
      return new Response("Walkability navmesh not found", { status: 404 });
    }
    const walkHeaders = applySandboxedAssetHeaders(new Headers(), {
      contentType: "application/json; charset=utf-8",
      cacheControl: { public: true, maxAge: 86400 },
    });
    return new Response(obj.body as BodyInit | null, {
      status: 200,
      headers: walkHeaders,
    });
  });

  router.map(artbinRoutes.wadTexture, async ({ params }) => {
    if (!bucket) {
      return new Response("Media storage not configured", { status: 503 });
    }
    const detail = await client.getFile({ id: params.fileId });
    if (!detail) {
      return new Response("WAD file not found", { status: 404 });
    }
    const obj = await bucket.get(detail.file.path);
    if (!obj) {
      return new Response("WAD object not found", { status: 404 });
    }
    const wadBytes = await readBucketObjectBytes(obj);
    const inspected = tryInspectWadBuffer(wadBytes);
    if (!inspected) {
      return new Response("Invalid WAD file", { status: 422 });
    }

    let paletteBytes: Uint8Array | undefined;
    if (inspected.version === "WAD2") {
      const scopedFiles = await loadScopedTreeFilesForAsset(detail);
      const paletteFile = resolveSiblingPaletteFile(
        detail.file.path,
        scopedFiles,
      );
      if (paletteFile) {
        const palObj = await bucket.get(paletteFile.path);
        if (palObj) {
          paletteBytes = await readBucketObjectBytes(palObj);
        }
      }
    }

    let textureName: string;
    try {
      textureName = decodeURIComponent(params.textureName);
    } catch {
      return new Response("Invalid texture name", { status: 400 });
    }

    let png;
    try {
      png = await extractWadTexturePng(wadBytes, textureName, paletteBytes);
    } catch {
      png = null;
    }
    if (!png) {
      return new Response("WAD texture not found", { status: 404 });
    }
    const wadHeaders = applySandboxedAssetHeaders(new Headers(), {
      contentType: "image/png",
      cacheControl: { public: true, maxAge: 86400 },
    });
    return new Response(
      png.png.buffer.slice(
        png.png.byteOffset,
        png.png.byteOffset + png.png.byteLength,
      ) as ArrayBuffer,
      {
        status: 200,
        headers: wadHeaders,
      },
    );
  });

  router.map(artbinRoutes.media, async ({ request, url, params }) => {
    if (!bucket) {
      return new Response("Media storage not configured", { status: 503 });
    }
    const wantThumbnail = url.searchParams.get("thumbnail") === "1";
    const wantPreview = url.searchParams.get("preview") === "1";
    const wantDecode = url.searchParams.get("decode") === "1";
    const file =
      !wantDecode && client.getFileMediaMeta
        ? await client.getFileMediaMeta(params.fileId)
        : null;
    const detail = file
      ? ({ file, folder: null, breadcrumbs: [], tags: [] } as ArtbinFileDetail)
      : await client.getFile({ id: params.fileId });
    if (!detail) {
      return new Response("Media not found", { status: 404 });
    }
    let obj = null;
    let derivativeKind: "thumbnail" | "preview" | null = null;
    let derivativeContentType: "image/webp" | "image/png" | null = null;

    if (wantThumbnail) {
      obj = await bucket.get(`${detail.file.path}.thumbnail.webp`);
      if (obj) {
        derivativeKind = "thumbnail";
        derivativeContentType = "image/webp";
      } else {
        obj = await bucket.get(`${detail.file.path}.preview.png`);
        if (obj) {
          derivativeKind = "preview";
          derivativeContentType = "image/png";
        }
      }
    } else if (wantPreview) {
      obj = await bucket.get(`${detail.file.path}.preview.png`);
      if (obj) {
        derivativeKind = "preview";
        derivativeContentType = "image/png";
      } else {
        obj = await bucket.get(`${detail.file.path}.thumbnail.webp`);
        if (obj) {
          derivativeKind = "thumbnail";
          derivativeContentType = "image/webp";
        }
      }
    }
    if (!obj) {
      obj = await bucket.get(detail.file.path);
    }
    if (!obj) {
      return new Response("Media object not found", { status: 404 });
    }

    if (wantDecode && !derivativeKind) {
      const rawBytes = await readBucketObjectBytes(obj);
      let paletteBytes: Uint8Array | undefined;
      if (detail.file.name.toLowerCase().endsWith(".wal")) {
        const scopedFiles = await loadScopedTreeFilesForAsset(detail);
        const colormapFile = resolveSiblingWalColormapFile(
          detail.file.path,
          scopedFiles,
        );
        if (colormapFile) {
          const cmObj = await bucket.get(colormapFile.path);
          if (cmObj) {
            paletteBytes = await readBucketObjectBytes(cmObj);
          }
        }
      }
      let decoded = null;
      try {
        decoded = await decodeGameTexturePng(
          rawBytes,
          detail.file.name,
          paletteBytes,
        );
      } catch {
        decoded = null;
      }
      if (decoded) {
        const decodedHeaders = applySandboxedAssetHeaders(new Headers(), {
          contentType: "image/png",
          cacheControl: { public: true, maxAge: 31536000, immutable: true },
        });
        return new Response(
          decoded.png.buffer.slice(
            decoded.png.byteOffset,
            decoded.png.byteOffset + decoded.png.byteLength,
          ) as ArrayBuffer,
          {
            status: 200,
            headers: decodedHeaders,
          },
        );
      }
    }

    const headers = new Headers();
    if (typeof obj.writeHttpMetadata === "function") {
      obj.writeHttpMetadata(headers);
    }
    const resolvedContentType =
      derivativeContentType ??
      resolveStoredAssetContentType(
        detail.file,
        obj.httpMetadata?.contentType ?? headers.get("Content-Type"),
      );
    applySandboxedAssetHeaders(headers, {
      filename: derivativeKind ? undefined : detail.file.name,
      contentType: resolvedContentType,
      cacheControl: { public: true, maxAge: 31536000, immutable: true },
    });
    const etagSuffix = derivativeKind ? `-${derivativeKind}` : "";
    const etag =
      obj.httpEtag ||
      (obj.etag ? `"${obj.etag.replace(/^"+|"+$/g, "")}"` : null) ||
      (detail.file.sha256
        ? `"${detail.file.sha256}${etagSuffix}"`
        : `"${detail.file.id}${etagSuffix}"`);
    headers.set("ETag", etag);

    if (IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag)) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(
      request.method === "HEAD" ? null : (obj.body as BodyInit | null),
      { status: 200, headers },
    );
  });

  router.map(artbinRoutes.api, {
    actions: {
      async lucky({ request, url }) {
        let folderId = url.searchParams.get("folderId")?.trim() || undefined;
        let rawKind = url.searchParams.get("kind")?.trim() || undefined;

        const contentType = request.headers.get("Content-Type") ?? "";
        if (
          contentType.includes("multipart/form-data") ||
          contentType.includes("application/x-www-form-urlencoded")
        ) {
          const formData = await request.formData().catch(() => null);
          if (formData) {
            folderId = formStr(formData, "folderId") || folderId;
            rawKind = formStr(formData, "kind") || rawKind;
          }
        } else if (contentType.includes("application/json")) {
          const body = (await request.json().catch(() => null)) as {
            folderId?: string;
            kind?: string;
          } | null;
          if (body) {
            folderId = body.folderId?.trim() || folderId;
            rawKind = body.kind?.trim() || rawKind;
          }
        }

        const kind = rawKind
          ? (parseArtbinKind(rawKind) ?? undefined)
          : undefined;
        const picked = await client.lucky({ folderId, kind });
        const jsonMode = wantsJsonResponse(request);

        if (!picked) {
          return jsonMode
            ? Response.json(
                { error: "No approved assets found" },
                { status: 404 },
              )
            : redirect(
                withQueryMessage("/folders", {
                  notice: "No assets available yet.",
                }),
                303,
              );
        }

        const baseHref = fileHref(picked.path);
        const luckyScope = folderId ? folderId : "root";
        const href = `${baseHref}?luckyScope=${encodeURIComponent(luckyScope)}`;
        return jsonMode
          ? Response.json({ href, asset: picked })
          : redirect(href, 303);
      },

      async assets({ url }) {
        const q = url.searchParams.get("q")?.trim() || undefined;
        const tag = url.searchParams.get("tag")?.trim() || undefined;
        const folderId = url.searchParams.get("folderId")?.trim() || undefined;
        const rawDirectOnly = url.searchParams.get("directOnly")?.trim();
        const directOnly =
          rawDirectOnly === "1" || rawDirectOnly === "true" || undefined;

        const rawSort = url.searchParams.get("sort")?.trim();
        let sort: "recent" | "name" | undefined;
        if (rawSort) {
          if (rawSort !== "recent" && rawSort !== "name") {
            return Response.json(
              { error: `Invalid sort order: ${rawSort}` },
              { status: 400 },
            );
          }
          sort = rawSort;
        }

        const rawKinds = url.searchParams.get("kinds")?.trim();
        let kinds: ArtbinFileKind[] | undefined;
        if (rawKinds) {
          const parsedKinds: ArtbinFileKind[] = [];
          for (const part of rawKinds.split(",")) {
            const clean = part.trim();
            if (!clean) continue;
            const parsed = parseArtbinKind(clean);
            if (!parsed) {
              return Response.json(
                { error: `Invalid asset kind: ${clean}` },
                { status: 400 },
              );
            }
            if (!parsedKinds.includes(parsed)) {
              parsedKinds.push(parsed);
            }
          }
          if (parsedKinds.length > 0) {
            kinds = parsedKinds;
          }
        }

        const rawKind = url.searchParams.get("kind")?.trim();
        let kind: ArtbinFileKind | undefined;
        if (rawKind && !kinds) {
          const parsed = parseArtbinKind(rawKind);
          if (!parsed) {
            return Response.json(
              { error: `Invalid asset kind: ${rawKind}` },
              { status: 400 },
            );
          }
          kind = parsed;
        }

        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit ? Number(rawLimit) : 50;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
          return Response.json(
            { error: "limit must be an integer between 1 and 500" },
            { status: 400 },
          );
        }

        const rawOffset = url.searchParams.get("offset");
        const offset = rawOffset ? Number(rawOffset) : 0;
        if (!Number.isInteger(offset) || offset < 0) {
          return Response.json(
            { error: "offset must be a non-negative integer" },
            { status: 400 },
          );
        }

        const res = await client.listFiles({
          q,
          tag,
          folderId,
          directOnly,
          kind,
          kinds,
          sort,
          limit,
          offset,
        });
        return Response.json({
          assets: res.files,
          files: res.files,
          total: res.total,
          hasMore: res.hasMore,
        });
      },

      async asset({ params }) {
        const detail = await client.getFile({ id: params.fileId });
        if (!detail) {
          return Response.json({ error: "Asset not found" }, { status: 404 });
        }
        return Response.json({
          asset: {
            ...detail.file,
            folder: detail.folder,
            breadcrumbs: detail.breadcrumbs,
            tags: detail.tags,
          },
        });
      },

      async assetContent({ request, url, params }) {
        if (!bucket) {
          return Response.json(
            { error: "Media storage not configured" },
            { status: 503 },
          );
        }
        const detail = await client.getFile({ id: params.fileId });
        if (!detail) {
          return Response.json({ error: "Asset not found" }, { status: 404 });
        }

        const expectedSha = url.searchParams
          .get("sha256")
          ?.trim()
          .toLowerCase();
        if (
          expectedSha &&
          detail.file.sha256 &&
          detail.file.sha256.toLowerCase() !== expectedSha
        ) {
          return Response.json(
            {
              error: "Asset SHA-256 mismatch",
              expectedSha256: expectedSha,
              currentSha256: detail.file.sha256,
            },
            { status: 409 },
          );
        }

        const obj = await bucket.get(detail.file.path);
        if (!obj) {
          return Response.json(
            { error: "Asset bytes not found in R2" },
            { status: 404 },
          );
        }

        const headers = new Headers();
        if (typeof obj.writeHttpMetadata === "function") {
          obj.writeHttpMetadata(headers);
        }
        const resolvedContentType = resolveStoredAssetContentType(
          detail.file,
          obj.httpMetadata?.contentType ?? headers.get("Content-Type"),
        );
        applySandboxedAssetHeaders(headers, {
          filename: detail.file.name,
          contentType: resolvedContentType,
          cacheControl: { public: true, maxAge: 31536000, immutable: true },
        });
        const etag =
          obj.httpEtag ||
          (obj.etag ? `"${obj.etag.replace(/^"+|"+$/g, "")}"` : null) ||
          (detail.file.sha256
            ? `"${detail.file.sha256}"`
            : `"${detail.file.id}"`);
        headers.set("ETag", etag);
        headers.set("X-Artbin-Asset-Id", detail.file.id);
        if (detail.file.sha256) {
          headers.set("X-Artbin-SHA256", detail.file.sha256);
        }
        if (
          IfNoneMatch.from(request.headers.get("If-None-Match")).matches(etag)
        ) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(
          request.method === "HEAD" ? null : (obj.body as BodyInit | null),
          {
            status: 200,
            headers,
          },
        );
      },

      async upload({ request }) {
        const auth = await requireOperator(request, {
          allowBearer: true,
          jsonErrors: true,
        });
        if (!auth.ok) return auth.response;

        if (!bucket) {
          return Response.json(
            { error: "ARTBIN_BUCKET is not configured" },
            { status: 503 },
          );
        }

        if (exceedsUploadContentLength(request)) {
          return Response.json(
            { error: maxUploadLimitMessage() },
            { status: 413 },
          );
        }

        const formData = await request.formData().catch(() => null);
        if (!formData) {
          return Response.json(
            { error: "Expected multipart/form-data payload" },
            { status: 400 },
          );
        }

        const folderId = formStr(formData, "folderId");
        const folderSlug =
          formStr(formData, "folderSlug") || formStr(formData, "folder");

        let targetFolder: { id: string; slug: string } | null = null;
        if (folderSlug) {
          const found = await client.getFolder({ slug: folderSlug });
          if (found) {
            targetFolder = { id: found.folder.id, slug: found.folder.slug };
          }
        } else if (folderId) {
          const all = await client.listFolders({ includeAll: true });
          const match = all.find((f) => f.id === folderId);
          if (match) {
            targetFolder = { id: match.id, slug: match.slug };
          }
        }

        if (!targetFolder) {
          return Response.json(
            {
              error:
                "Target folder not found (provide valid folderId or folderSlug)",
            },
            { status: 404 },
          );
        }

        const entries = [
          ...formData.getAll("file"),
          ...formData.getAll("files"),
        ].filter(
          (item): item is File =>
            item instanceof File && item.name.trim().length > 0,
        );

        if (entries.length === 0) {
          return Response.json(
            {
              error: "At least one file field ('file' or 'files') is required",
            },
            { status: 400 },
          );
        }

        const totalUploadBytes = entries.reduce(
          (sum, item) => sum + item.size,
          0,
        );
        if (
          totalUploadBytes > MAX_ARTBIN_UPLOAD_BYTES ||
          entries.some((item) => item.size > MAX_ARTBIN_UPLOAD_BYTES)
        ) {
          return Response.json(
            { error: maxUploadLimitMessage() },
            { status: 413 },
          );
        }

        const source = formStr(formData, "source") || "api";
        const sourceArchive = formStr(formData, "sourceArchive") || null;

        try {
          const registered: ArtbinFileWithTags[] = [];
          for (const entry of entries) {
            const saved = await uploadSingleFileToFolder(
              bucket,
              targetFolder,
              entry,
              auth.actorDid,
              { source, sourceArchive },
            );
            registered.push(saved);
          }

          return Response.json(
            {
              file: registered[0]!,
              files: registered,
            },
            { status: 201 },
          );
        } catch (err) {
          if (isOrbAuthError(err)) {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
          return Response.json({ error: errorMessageOf(err) }, { status: 400 });
        }
      },
    },
  });

  router.map(artbinRoutes.login, ({ url }) => {
    const returnTo = sanitizeRelativeReturnTo(
      url.searchParams.get("returnTo") ?? url.searchParams.get("next"),
    );
    const nextUrl = new URL(returnTo, url.origin).toString();
    return redirectToAuthBounce(getAuthOriginFn(url), nextUrl);
  });

  const handleCallback = ({ request, url }: { request: Request; url: URL }) =>
    handleAuthBounceCallback(request, getSessionSecretFn(), {
      domain: getCookieDomainFn(url),
    });

  router.map(artbinRoutes.authCallback, handleCallback);
  router.map(artbinRoutes.internalAuthCallback, handleCallback);

  router.map(artbinRoutes.logout, ({ url }) => {
    const headers = new Headers({ Location: "/" });
    for (const cookie of buildClearSessionCookies(
      url.origin,
      getCookieDomainFn(url),
    )) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(null, { status: 303, headers });
  });

  return router;
}

function checkFourmMember(env: HubEnv): (did: string) => Promise<boolean> {
  return async (did: string) => {
    if (!env.FOURM_ORBS) return false;
    try {
      const member = await getFourmOrbStub(env).invoke(
        "resolveMemberByDid",
        [did],
        did,
      );
      return Boolean(member);
    } catch {
      return false;
    }
  };
}

function depsFromHub(hub: HubContext): ArtbinRouterDeps {
  return {
    bucket: hub.env.ARTBIN_BUCKET,
    readSession: (req) => hub.auth.readSession(req),
    getSessionSecret: () => getSessionSecret(hub.env),
    getCookieDomain: (url) => hub.auth.getCookieDomain(url),
    getAuthOrigin: (url) => hub.auth.buildSubdomainOrigin(url, "auth"),
    localDomain: hub.config.localDomain,
    operatorDid: hub.config.operatorDid,
    operatorToken: hub.env.ORBIT_PDS_ADMIN_PASSWORD,
    isMember: checkFourmMember(hub.env),
  };
}

function depsFromEnv(
  env: HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): ArtbinRouterDeps {
  return {
    bucket: env.ARTBIN_BUCKET,
    readSession:
      readSession ??
      ((req) => readSessionFromRequest(req, getSessionSecret(env))),
    getSessionSecret: () => getSessionSecret(env),
    getCookieDomain: (url) => getCookieDomain(url, env),
    getAuthOrigin: (url) => buildSubdomainOrigin(url, env, "auth"),
    localDomain: getLocalDomain(env),
    operatorDid: getOperatorDid(env),
    operatorToken: env.ORBIT_PDS_ADMIN_PASSWORD,
    isMember: checkFourmMember(env),
  };
}

export function handleArtbinRequest(
  request: Request,
  hubOrEnv: HubContext | HubEnv,
  readSession?: (req: Request) => Promise<PdsSession | null>,
): Promise<Response> {
  const isContext = "auth" in hubOrEnv && "secrets" in hubOrEnv;
  const env = isContext ? hubOrEnv.env : hubOrEnv;
  const deps = isContext
    ? depsFromHub(hubOrEnv)
    : depsFromEnv(hubOrEnv, readSession);
  return createArtbinRouter(getArtbinOrbStub(env), deps).fetch(request);
}

export async function renderArtbinErrorPage(
  request: Request,
  hub: HubContext,
  status: 404 | 500,
): Promise<Response> {
  const url = new URL(request.url);
  const session =
    status === 404
      ? await hub.auth.readSession(request).catch(() => null)
      : null;
  const viewer: ArtbinViewer | null = session?.did
    ? {
        did: session.did,
        handle: session.handle,
        shortHandle: shortUsername(session.handle, hub.config.localDomain),
        isOperator: Boolean(
          hub.config.operatorDid && session.did === hub.config.operatorDid,
        ),
      }
    : null;
  return renderHtml(
    <ArtbinErrorPage
      status={status}
      viewer={viewer}
      requestUrl={url}
      authOrigin={hub.auth.buildSubdomainOrigin(url, "auth")}
    />,
    status,
  );
}
