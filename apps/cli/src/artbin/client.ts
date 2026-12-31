import { createHash } from "node:crypto";
import { slugify as slugifySegment } from "@harrhy/orbit/std";
import { BASE_DOMAIN, SITE_BRANDS } from "@harrhy/spec/brand";

export { slugifySegment };
import {
  getAuthUrl,
  getSessionToken,
  loadConfig,
  type HarrhyAuthConfig,
} from "../config.ts";
import { ORB_CATALOG } from "@harrhy/spec/catalog";

const DEFAULT_ARTBIN_URL = `https://${SITE_BRANDS["hub:artbin"].subdomain}.${BASE_DOMAIN}`;
const ARTBIN_CATALOG_ENTRY = ORB_CATALOG.find(
  (o) => o.telemetryId === "artbin",
)!;
const ARTBIN_ORB_NODE_ID = ARTBIN_CATALOG_ENTRY.nodeId;
const ARTBIN_ORB_INSTANCE =
  ARTBIN_CATALOG_ENTRY.instancing.kind === "singleton"
    ? ARTBIN_CATALOG_ENTRY.instancing.name
    : "artbin";

export interface ArtbinFolder {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parent_id: string | null;
  file_count: number;
  directFileCount: number;
  totalFileCount: number;
}

export interface ArtbinTag {
  id: string;
  name: string;
  slug: string;
}

export interface ArtbinFile {
  id: string;
  folder_id: string;
  name: string;
  path: string;
  ext?: string;
  mime_type: string;
  size: number;
  kind: string;
  width?: number | null;
  height?: number | null;
  has_preview?: number;
  sha256: string | null;
  source: string | null;
  source_archive: string | null;
  created_at?: number;
  tags?: ArtbinTag[];
}

export interface ArtbinFileListResponse {
  files: ArtbinFile[];
  total: number;
  hasMore: boolean;
}

export interface ArtbinFacetBucket {
  value: string;
  count: number;
  totalBytes: number;
}

export interface ArtbinFileFacetsResponse {
  totalFiles: number;
  totalBytes: number;
  facets: Record<string, ArtbinFacetBucket[] | undefined>;
}

export interface ExistingFileIndex {
  paths: Set<string>;
  sha256s: Set<string>;
}

export interface FolderSegmentSpec {
  slug: string;
  name: string;
  description?: string | null;
}

export interface UploadFileParams {
  folder: Pick<ArtbinFolder, "id" | "slug">;
  filename: string;
  bytes: Uint8Array;
  contentType?: string;
  source?: string | null;
  sourceArchive?: string | null;
  existing?: ExistingFileIndex;
  force?: boolean;
  dryRun?: boolean;
}

export interface UploadFileOutcome {
  status: "uploaded" | "skipped" | "dry-run";
  path: string;
  sha256: string;
  reason?: "path" | "sha256";
  file?: ArtbinFile;
}

export interface ArtbinHttpClientOptions {
  cfg?: HarrhyAuthConfig;
  artbinUrl?: string;
  authUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

function getArtbinUrl(cfg?: HarrhyAuthConfig): string {
  const fromEnv = process.env.HARRHY_ARTBIN_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  cfg;
  return DEFAULT_ARTBIN_URL;
}

export function normalizeFolderSlug(raw: string): string {
  return raw
    .split("/")
    .map((segment) => slugifySegment(segment))
    .filter(Boolean)
    .join("/");
}

export function sanitizeUploadFilename(rawName: string): string {
  const base =
    rawName
      .replaceAll("\\", "/")
      .split("/")
      .pop()
      ?.trim()
      .replace(/[\0\r\n]/g, "") ?? "";
  if (!base || base === "." || base === "..") {
    throw new Error(`Invalid upload filename: "${rawName}"`);
  }
  return base.slice(0, 255);
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function shouldSkipExistingFile(
  existing: ExistingFileIndex | undefined,
  expectedPath: string,
  sha256: string | undefined,
  force = false,
): { skip: false } | { skip: true; reason: "path" | "sha256" } {
  if (force || !existing) return { skip: false };
  if (existing.paths.has(expectedPath)) {
    return { skip: true, reason: "path" };
  }
  if (sha256 && existing.sha256s.has(sha256.toLowerCase())) {
    return { skip: true, reason: "sha256" };
  }
  return { skip: false };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export class ArtbinHttpClient {
  private readonly authUrl: string;
  private readonly artbinUrl: string;
  private readonly token: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private folderCache: Map<string, ArtbinFolder> | null = null;

  constructor(options: ArtbinHttpClientOptions = {}) {
    const cfg = options.cfg ?? loadConfig();
    this.authUrl = (options.authUrl ?? getAuthUrl(cfg)).replace(/\/+$/, "");
    this.artbinUrl = (options.artbinUrl ?? getArtbinUrl(cfg)).replace(
      /\/+$/,
      "",
    );
    this.token = options.token ?? getSessionToken(cfg);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  hasToken(): boolean {
    return Boolean(this.token);
  }

  private requireToken(): string {
    if (!this.token) {
      throw new Error("Not signed in. Run `harrhy login`.");
    }
    return this.token;
  }

  async callOrb<T>(
    opName: string,
    payload: Record<string, unknown> = {},
  ): Promise<T> {
    const token = this.requireToken();
    const url = `${this.authUrl}/api/orbs/${encodeURIComponent(ARTBIN_ORB_NODE_ID)}/${encodeURIComponent(ARTBIN_ORB_INSTANCE)}/call/${encodeURIComponent(opName)}`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    });

    const text = await res.text();
    let data: unknown = text;
    if (text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch {
        // keep raw text
      }
    } else {
      data = null;
    }

    if (!res.ok) {
      const msg =
        isRecord(data) && typeof data.error === "string"
          ? data.error
          : typeof data === "string" && data.trim()
            ? data.trim().slice(0, 200)
            : `HTTP ${res.status}`;
      throw new Error(
        `Artbin Orb RPC ${opName} failed (${res.status}): ${msg}`,
      );
    }

    if (isRecord(data) && data.ok === false) {
      const msg =
        typeof data.error === "string" ? data.error : "operation failed";
      throw new Error(`Artbin Orb RPC ${opName} error: ${msg}`);
    }

    if (isRecord(data) && data.ok === true && "result" in data) {
      return data.result as T;
    }
    return data as T;
  }

  async listFolders(includeAll = true): Promise<ArtbinFolder[]> {
    const folders = await this.callOrb<ArtbinFolder[]>("listFolders", {
      includeAll,
    });
    if (includeAll) {
      this.folderCache = new Map(folders.map((f) => [f.slug, f]));
    }
    return folders;
  }

  getArtbinUrl(): string {
    return this.artbinUrl;
  }

  async listFiles(
    input: Record<string, unknown> = {},
  ): Promise<ArtbinFileListResponse> {
    return this.callOrb<ArtbinFileListResponse>("listFiles", input);
  }

  async fileFacets(
    input: Record<string, unknown> = {},
  ): Promise<ArtbinFileFacetsResponse> {
    return this.callOrb<ArtbinFileFacetsResponse>("fileFacets", input);
  }

  async downloadObject(key: string): Promise<Uint8Array> {
    const token = this.requireToken();
    const url = `${this.authUrl}/api/orbs/buckets/harrhy-artbin/object?key=${encodeURIComponent(key)}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const msg = (await res.text().catch(() => "")).trim().slice(0, 200);
      throw new Error(
        `Failed to download ${key} (${res.status}): ${msg || res.statusText}`,
      );
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async createFolder(input: {
    name: string;
    parentId?: string | null;
    description?: string | null;
  }): Promise<ArtbinFolder> {
    const created = await this.callOrb<ArtbinFolder>("createFolder", {
      name: input.name,
      ...(input.parentId ? { parentId: input.parentId } : {}),
      ...(input.description ? { description: input.description } : {}),
    });
    if (this.folderCache) {
      this.folderCache.set(created.slug, created);
    }
    return created;
  }

  async ensureFolderSegments(
    segments: readonly FolderSegmentSpec[],
    options: { dryRun?: boolean } = {},
  ): Promise<ArtbinFolder> {
    if (segments.length === 0) {
      throw new Error("At least one folder segment is required");
    }

    if (!this.folderCache) {
      await this.listFolders(true);
    }

    let parent: ArtbinFolder | null = null;
    for (const seg of segments) {
      const cleanSegSlug = slugifySegment(seg.slug || seg.name);
      if (!cleanSegSlug) {
        throw new Error(`Invalid folder segment: "${seg.name}"`);
      }
      const targetSlug: string = parent
        ? `${parent.slug}/${cleanSegSlug}`
        : cleanSegSlug;

      const existing = this.folderCache!.get(targetSlug);
      if (existing) {
        parent = existing;
        continue;
      }

      if (options.dryRun) {
        const virtual: ArtbinFolder = {
          id: `dry-run:${targetSlug}`,
          name: seg.name,
          slug: targetSlug,
          description: seg.description ?? null,
          parent_id: parent?.id ?? null,
          file_count: 0,
          directFileCount: 0,
          totalFileCount: 0,
        };
        this.folderCache!.set(targetSlug, virtual);
        parent = virtual;
        continue;
      }

      const created = await this.createFolder({
        name: seg.name,
        parentId: parent?.id ?? null,
        description: seg.description ?? null,
      });
      parent = created;
    }

    return parent!;
  }

  async ensureFolderPath(
    slugPath: string,
    options: {
      names?: readonly string[];
      description?: string | null;
      dryRun?: boolean;
    } = {},
  ): Promise<ArtbinFolder> {
    const rawSegments = slugPath
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawSegments.length === 0) {
      throw new Error(`Invalid folder path: "${slugPath}"`);
    }
    const specs: FolderSegmentSpec[] = rawSegments.map((raw, idx) => ({
      slug: slugifySegment(raw),
      name: options.names?.[idx] ?? raw,
      description:
        idx === rawSegments.length - 1 ? (options.description ?? null) : null,
    }));
    return this.ensureFolderSegments(specs, { dryRun: options.dryRun });
  }

  async listExistingFiles(folderId: string): Promise<ExistingFileIndex> {
    const paths = new Set<string>();
    const sha256s = new Set<string>();

    if (folderId.startsWith("dry-run:")) {
      return { paths, sha256s };
    }

    const pageSize = 500;
    let offset = 0;
    while (true) {
      const page = await this.listFiles({
        folderId,
        includeTags: false,
        includeTotal: false,
        limit: pageSize,
        offset,
      });
      for (const file of page.files) {
        paths.add(file.path);
        if (file.sha256) {
          sha256s.add(file.sha256.toLowerCase());
        }
      }
      if (!page.hasMore || page.files.length === 0) break;
      offset += page.files.length;
    }

    return { paths, sha256s };
  }

  async uploadFile(params: UploadFileParams): Promise<UploadFileOutcome> {
    const safeName = sanitizeUploadFilename(params.filename);
    const expectedPath = `${params.folder.slug}/${safeName}`;
    const hash = sha256Hex(params.bytes);

    const check = shouldSkipExistingFile(
      params.existing,
      expectedPath,
      hash,
      params.force,
    );
    if (check.skip) {
      return {
        status: "skipped",
        path: expectedPath,
        sha256: hash,
        reason: check.reason,
      };
    }

    if (params.dryRun) {
      params.existing?.paths.add(expectedPath);
      params.existing?.sha256s.add(hash);
      return {
        status: "dry-run",
        path: expectedPath,
        sha256: hash,
      };
    }

    const token = this.requireToken();
    const formData = new FormData();
    formData.set("folderId", params.folder.id);
    if (params.source) {
      formData.set("source", params.source);
    }
    if (params.sourceArchive) {
      formData.set("sourceArchive", params.sourceArchive);
    }

    const file = new File([Buffer.from(params.bytes)], safeName, {
      type: params.contentType || "application/octet-stream",
    });
    formData.set("file", file);

    const res = await this.fetchImpl(`${this.artbinUrl}/api/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      body: formData,
      signal: AbortSignal.timeout(120_000),
    });

    const text = await res.text();
    let data: unknown = text;
    if (text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch {
        // keep raw text
      }
    }

    if (!res.ok) {
      const msg =
        isRecord(data) && typeof data.error === "string"
          ? data.error
          : typeof data === "string" && data.trim()
            ? data.trim().slice(0, 200)
            : `HTTP ${res.status}`;
      throw new Error(
        `Upload failed for ${expectedPath} (${res.status}): ${msg}`,
      );
    }

    params.existing?.paths.add(expectedPath);
    params.existing?.sha256s.add(hash);

    const uploadedFile =
      isRecord(data) && isRecord(data.file)
        ? (data.file as unknown as ArtbinFile)
        : undefined;

    return {
      status: "uploaded",
      path: expectedPath,
      sha256: hash,
      file: uploadedFile,
    };
  }
}
