import { and, asc, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import {
  createOperatorAuthorize,
  defineOrb,
  OrbAuthError,
  orbMethod,
  orbQuery,
  OrbRuntime,
  OrbValidationError,
  z,
  type OrbAroundCallInfo,
  type OrbInvokePrincipal,
  type OrbManifest,
  type OrbStorageInput,
} from "@harrhy/orbit";
import {
  ARTBIN_QUERY_POLICIES,
  ARTBIN_VIEW_POLICIES,
} from "@harrhy/spec/read-policies";
import {
  artbinFiles,
  artbinFileTags,
  artbinFolders,
  artbinSchema,
  artbinTags,
} from "../artbin-schema.gen.ts";
import {
  ARTBIN_FILE_KINDS,
  detectFileKind,
  detectMimeType,
  normalizeFolderSlug,
  slugifySegment,
  type ArtbinFileKind,
} from "./detect.ts";

export type ArtbinFolderRow = typeof artbinFolders.$inferSelect;
export type ArtbinFileRow = typeof artbinFiles.$inferSelect;
export type ArtbinTagRow = typeof artbinTags.$inferSelect;

export interface ArtbinFolderPreviewFile {
  readonly id: string;
  readonly name: string;
  readonly kind: ArtbinFileKind;
  readonly has_preview: number;
}

export interface ArtbinFolderWithCounts extends ArtbinFolderRow {
  readonly directFileCount: number;
  readonly totalFileCount: number;
  readonly previewFiles: ReadonlyArray<ArtbinFolderPreviewFile>;
}

export interface ArtbinBreadcrumb {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface ArtbinFileWithTags extends ArtbinFileRow {
  readonly tags: ArtbinTagRow[];
}

export interface ArtbinFolderDetail {
  readonly folder: ArtbinFolderWithCounts;
  readonly breadcrumbs: ArtbinBreadcrumb[];
  readonly subfolders: ArtbinFolderWithCounts[];
  readonly files: ArtbinFileWithTags[];
  readonly totalDirectFiles?: number;
  readonly hasMoreFiles?: boolean;
  readonly folderStats?: ArtbinStats;
}

export interface ArtbinFileListResult {
  readonly files: ArtbinFileWithTags[];
  readonly total: number;
  readonly hasMore: boolean;
}

interface ArtbinSiblingFile {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

export interface ArtbinFileDetail {
  readonly file: ArtbinFileRow;
  readonly folder: ArtbinFolderRow | null;
  readonly breadcrumbs: ArtbinBreadcrumb[];
  readonly tags: ArtbinTagRow[];
  readonly prevFile?: ArtbinSiblingFile | null;
  readonly nextFile?: ArtbinSiblingFile | null;
}

export interface ArtbinTagWithCount extends ArtbinTagRow {
  readonly fileCount: number;
}

export interface ArtbinStats {
  readonly folders: number;
  readonly all: number;
  readonly textures: number;
  readonly models: number;
  readonly sounds: number;
  readonly maps: number;
  readonly other: number;
  readonly totalBytes: number;
}

export interface ListArtbinFoldersInput {
  readonly parentId?: string | null;
  readonly includeAll?: boolean;
}

export interface GetArtbinFolderInput {
  readonly slug: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ListArtbinFilesInput {
  readonly folderId?: string;
  readonly directOnly?: boolean;
  readonly kind?: ArtbinFileKind;
  readonly kinds?: readonly ArtbinFileKind[];
  readonly tag?: string;
  readonly q?: string;
  readonly sort?: "recent" | "name";
  readonly limit?: number;
  readonly offset?: number;
}

export interface ListArtbinFolderTreeFilesInput {
  readonly folderId: string;
  readonly limit?: number;
}

export interface GetArtbinFileInput {
  readonly id?: string;
  readonly path?: string;
}

export interface LuckyArtbinInput {
  readonly folderId?: string;
  readonly kind?: ArtbinFileKind;
}

export interface CreateArtbinFolderInput {
  readonly name: string;
  readonly parentId?: string | null;
  readonly description?: string | null;
}

export interface UpdateArtbinFolderInput {
  readonly id: string;
  readonly name?: string;
  readonly description?: string | null;
  readonly previewPath?: string | null;
}

export interface MoveArtbinFolderInput {
  readonly id: string;
  readonly targetParentId: string | null;
}

interface ArtbinObjectRename {
  readonly from: string;
  readonly to: string;
}

export interface MoveArtbinFolderResult {
  readonly folder: ArtbinFolderWithCounts;
  readonly renames: ArtbinObjectRename[];
}

export interface DeleteArtbinFolderInput {
  readonly id: string;
}

export interface DeleteArtbinFolderResult {
  readonly deleted: boolean;
  readonly paths: string[];
  readonly deletedFolderIds: string[];
}

export interface RegisterArtbinFileInput {
  readonly folderId: string;
  readonly name: string;
  readonly path: string;
  readonly mimeType?: string;
  readonly size: number;
  readonly kind?: ArtbinFileKind;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly hasPreview?: boolean;
  readonly source?: string | null;
  readonly sourceArchive?: string | null;
  readonly sha256?: string | null;
}

export interface UpdateArtbinFileInput {
  readonly id: string;
  readonly name?: string;
  readonly kind?: ArtbinFileKind;
  readonly hasPreview?: boolean;
  readonly width?: number | null;
  readonly height?: number | null;
}

export interface DeleteArtbinFileInput {
  readonly id: string;
}

export interface DeleteArtbinFileResult {
  readonly deleted: boolean;
  readonly path: string | null;
}

export interface CreateArtbinTagInput {
  readonly name: string;
}

export interface TagArtbinFileInput {
  readonly fileId: string;
  readonly tagName: string;
}

export interface TagArtbinFileResult {
  readonly fileId: string;
  readonly tag: ArtbinTagRow;
  readonly tags: ArtbinTagRow[];
}

export interface UntagArtbinFileInput {
  readonly fileId: string;
  readonly tagSlug: string;
}

export interface UntagArtbinFileResult {
  readonly removed: boolean;
  readonly fileId: string;
  readonly tagSlug: string;
  readonly tags: ArtbinTagRow[];
}

export interface ArtbinStoreOptions {
  readonly operatorDid?: string | null;
  readonly now?: () => number;
  readonly aroundCall?: <T>(
    info: OrbAroundCallInfo<OrbInvokePrincipal | null>,
    next: () => Promise<T>,
  ) => Promise<T>;
  readonly waitUntil?: (p: Promise<unknown>) => void;
}

interface ArtbinRpcDelegate {
  listFolders: (input?: ListArtbinFoldersInput) => ArtbinFolderWithCounts[];
  getFolder: (input: GetArtbinFolderInput) => ArtbinFolderDetail | null;
  listFiles: (input?: ListArtbinFilesInput) => ArtbinFileListResult;
  listFolderTreeFiles: (
    input: ListArtbinFolderTreeFilesInput,
  ) => ArtbinFileRow[];
  getFile: (input: GetArtbinFileInput) => ArtbinFileDetail | null;
  listTags: () => ArtbinTagWithCount[];
  stats: () => ArtbinStats;
  lucky: (input?: LuckyArtbinInput) => ArtbinFileWithTags | null;
  createFolder: (
    input: CreateArtbinFolderInput,
    actorDid?: string | null,
  ) => ArtbinFolderWithCounts;
  updateFolder: (
    input: UpdateArtbinFolderInput,
    actorDid?: string | null,
  ) => ArtbinFolderWithCounts;
  moveFolder: (
    input: MoveArtbinFolderInput,
    actorDid?: string | null,
  ) => MoveArtbinFolderResult;
  deleteFolder: (
    input: DeleteArtbinFolderInput,
    actorDid?: string | null,
  ) => DeleteArtbinFolderResult;
  registerFile: (
    input: RegisterArtbinFileInput,
    actorDid?: string | null,
  ) => ArtbinFileWithTags;
  updateFile: (
    input: UpdateArtbinFileInput,
    actorDid?: string | null,
  ) => ArtbinFileWithTags;
  deleteFile: (
    input: DeleteArtbinFileInput,
    actorDid?: string | null,
  ) => DeleteArtbinFileResult;
  createTag: (
    input: CreateArtbinTagInput,
    actorDid?: string | null,
  ) => ArtbinTagRow;
  tagFile: (
    input: TagArtbinFileInput,
    actorDid?: string | null,
  ) => TagArtbinFileResult;
  untagFile: (
    input: UntagArtbinFileInput,
    actorDid?: string | null,
  ) => UntagArtbinFileResult;
}

const fileKindSchema = z.enum(ARTBIN_FILE_KINDS);

const ArtbinOrb = defineOrb({
  id: "harrhy.artbin",
  schema: artbinSchema,
  viewPolicies: ARTBIN_VIEW_POLICIES,
  queryPolicies: ARTBIN_QUERY_POLICIES,
  views: {},
  queries: {
    listFolders: orbQuery(
      z.object({
        parentId: z
          .string()
          .nullish()
          .describe("Parent folder ID (omit or null for root folders)"),
        includeAll: z
          .boolean()
          .optional()
          .describe("Return all folders in the archive tree"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).listFolders(input),
      {
        public: true,
        description:
          "List folders with direct and recursive subtree file counts",
      },
    ),
    getFolder: orbQuery(
      z.object({
        slug: z
          .string()
          .trim()
          .min(1)
          .describe("Folder slug path (e.g. 'quake/textures')"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Maximum direct files to return (default 500)"),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Direct files pagination offset (default 0)"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).getFolder(input),
      {
        public: true,
        description:
          "Get a folder by slug with breadcrumbs, child folders, and tagged files",
      },
    ),
    listFiles: orbQuery(
      z.object({
        folderId: z
          .string()
          .optional()
          .describe("Filter to a folder (and its descendants by default)"),
        directOnly: z
          .boolean()
          .optional()
          .describe(
            "When true with folderId, return only direct files in that folder",
          ),
        kind: fileKindSchema
          .optional()
          .describe("Filter by asset kind (texture, model, audio, map, etc.)"),
        kinds: z
          .array(fileKindSchema)
          .optional()
          .describe("Filter by multiple asset kinds"),
        tag: z.string().optional().describe("Filter by tag slug"),
        q: z.string().optional().describe("Filename or path search query"),
        sort: z
          .enum(["recent", "name"])
          .optional()
          .describe("Sort order ('recent' or alphabetical 'name')"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Maximum files to return (default 50)"),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Pagination offset (default 0)"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).listFiles(input),
      {
        public: true,
        description:
          "Search and paginate approved archive files by folder, kind, tag, and query",
      },
    ),
    listFolderTreeFiles: orbQuery(
      z.object({
        folderId: z
          .string()
          .trim()
          .min(1)
          .describe("Root folder ID whose subtree files to list"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20000)
          .optional()
          .describe("Maximum files to return (default 5000)"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).listFolderTreeFiles(input),
      {
        public: true,
        description:
          "List all approved files in a folder and its descendants ordered by path",
      },
    ),
    getFile: orbQuery(
      z.object({
        id: z.string().optional().describe("File ID"),
        path: z.string().optional().describe("File archive / R2 path"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).getFile(input),
      {
        public: true,
        description:
          "Get a single file by ID or path with folder trail and tags",
      },
    ),
    listTags: orbQuery(
      z.object({}),
      (ctx) => (ctx.env as ArtbinRpcDelegate).listTags(),
      {
        public: true,
        description: "List all tags with approved file counts",
      },
    ),
    stats: orbQuery(
      z.object({}),
      (ctx) => (ctx.env as ArtbinRpcDelegate).stats(),
      {
        public: true,
        description:
          "Read archive summary counts across folders, asset kinds, and total bytes",
      },
    ),
    lucky: orbQuery(
      z.object({
        folderId: z
          .string()
          .optional()
          .describe("Optional folder ID scope (includes descendants)"),
        kind: fileKindSchema.optional().describe("Optional asset kind filter"),
      }),
      (ctx, input) => (ctx.env as ArtbinRpcDelegate).lucky(input),
      {
        public: true,
        description: "Pick a random approved file from the archive",
      },
    ),
  },
  methods: {
    createFolder: orbMethod(
      z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("Display name of the folder"),
        parentId: z.string().nullish().describe("Optional parent folder ID"),
        description: z
          .string()
          .max(2000)
          .nullish()
          .describe("Optional folder description"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).createFolder(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Create a folder with an auto-generated unique slug" },
    ),
    updateFolder: orbMethod(
      z.object({
        id: z.string().trim().min(1).describe("Folder ID"),
        name: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Updated display name"),
        description: z
          .string()
          .max(2000)
          .nullish()
          .describe("Updated description (null to clear)"),
        previewPath: z
          .string()
          .nullish()
          .describe("Preview image R2 path (null to clear)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).updateFolder(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Update folder metadata or preview path" },
    ),
    moveFolder: orbMethod(
      z.object({
        id: z.string().trim().min(1).describe("Folder ID to move"),
        targetParentId: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .describe("Target parent folder ID (or null for root)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).moveFolder(
          input,
          principal?.did ?? null,
        );
      },
      {
        description:
          "Move a folder and its subtree under a new parent folder, updating slugs and file paths",
      },
    ),
    deleteFolder: orbMethod(
      z.object({
        id: z.string().trim().min(1).describe("Folder ID to delete"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).deleteFolder(
          input,
          principal?.did ?? null,
        );
      },
      {
        description:
          "Delete a folder subtree and return deleted file R2 paths for cleanup",
      },
    ),
    registerFile: orbMethod(
      z.object({
        folderId: z.string().trim().min(1).describe("Target folder ID"),
        name: z.string().trim().min(1).max(255).describe("Display filename"),
        path: z
          .string()
          .trim()
          .min(1)
          .max(1024)
          .describe("Unique R2 object key / archive path"),
        mimeType: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("MIME type (auto-detected when omitted)"),
        size: z.number().int().min(0).describe("Size in bytes"),
        kind: fileKindSchema
          .optional()
          .describe("Asset kind (auto-detected when omitted)"),
        width: z
          .number()
          .int()
          .min(1)
          .nullish()
          .describe("Image width in pixels"),
        height: z
          .number()
          .int()
          .min(1)
          .nullish()
          .describe("Image height in pixels"),
        hasPreview: z
          .boolean()
          .optional()
          .describe("Whether a preview object exists in R2"),
        source: z
          .string()
          .nullish()
          .describe("Upload or import source identifier"),
        sourceArchive: z
          .string()
          .nullish()
          .describe("Origin archive filename if extracted"),
        sha256: z
          .string()
          .nullish()
          .describe("SHA-256 hex digest of file contents"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).registerFile(
          input,
          principal?.did ?? null,
        );
      },
      {
        description:
          "Register or upsert a file record and update folder counts",
      },
    ),
    updateFile: orbMethod(
      z.object({
        id: z.string().trim().min(1).describe("File ID"),
        name: z
          .string()
          .trim()
          .min(1)
          .max(255)
          .optional()
          .describe("Updated display filename"),
        kind: fileKindSchema.optional().describe("Updated asset kind"),
        hasPreview: z
          .boolean()
          .optional()
          .describe("Whether a preview object exists in R2"),
        width: z
          .number()
          .int()
          .min(1)
          .nullish()
          .describe("Updated image width in pixels"),
        height: z
          .number()
          .int()
          .min(1)
          .nullish()
          .describe("Updated image height in pixels"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).updateFile(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Update file metadata" },
    ),
    deleteFile: orbMethod(
      z.object({
        id: z.string().trim().min(1).describe("File ID to delete"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).deleteFile(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Delete a file record and return its R2 path" },
    ),
    createTag: orbMethod(
      z.object({
        name: z.string().trim().min(1).max(80).describe("Tag display name"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).createTag(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Create or retrieve a tag by name" },
    ),
    tagFile: orbMethod(
      z.object({
        fileId: z.string().trim().min(1).describe("Target file ID"),
        tagName: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .describe("Tag name to attach (created if missing)"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).tagFile(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Attach a tag to a file, creating the tag if needed" },
    ),
    untagFile: orbMethod(
      z.object({
        fileId: z.string().trim().min(1).describe("Target file ID"),
        tagSlug: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .describe("Tag slug to detach"),
      }),
      (ctx, input) => {
        const principal = ctx.principal as OrbInvokePrincipal | null;
        return (ctx.env as ArtbinRpcDelegate).untagFile(
          input,
          principal?.did ?? null,
        );
      },
      { description: "Detach a tag from a file" },
    ),
  },
});

const SQLITE_IN_BATCH_SIZE = 80;

const COLLAGE_WEB_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/svg+xml",
  "image/avif",
  "image/x-icon",
]);

function chunkArray<T>(
  items: readonly T[],
  size = SQLITE_IN_BATCH_SIZE,
): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function isCollagePreviewableRow(row: {
  name: string;
  mime_type: string;
  has_preview: number;
}): boolean {
  if (row.has_preview === 1) return true;
  const mime = row.mime_type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (COLLAGE_WEB_IMAGE_MIMES.has(mime)) return true;
  const lower = row.name.toLowerCase();
  return lower.endsWith(".tga") || lower.endsWith(".wal");
}

export function bspDerivativeKeys(filePath: string): string[] {
  if (!/\.bsp$/i.test(filePath)) return [];
  return [
    `${filePath}.thumbnail.webp`,
    filePath.replace(/\.bsp$/i, ".artbin-bsp.json"),
    filePath.replace(/\.bsp$/i, ".tea-maps-walkability.json"),
  ];
}

function hasUnsafeStoragePath(raw: string): boolean {
  if (raw.includes("\0") || raw.includes("\\")) return true;
  const parts = raw.split("/");
  return parts.some((seg) => seg === "." || seg === "..");
}

function escapeLikePattern(raw: string): string {
  return raw
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

function toFolderWithCounts(
  folder: ArtbinFolderRow,
  totalCountById: Map<string, number>,
  previewFilesById: Map<string, ArtbinFolderPreviewFile[]>,
): ArtbinFolderWithCounts {
  return {
    ...folder,
    directFileCount: folder.file_count,
    totalFileCount: totalCountById.get(folder.id) ?? folder.file_count,
    previewFiles: previewFilesById.get(folder.id) ?? [],
  };
}

/** Exact B-tree range prefix for `slug + "/%"` — avoids SQLite's `LIKE` pattern complexity limit. */
function folderSlugPrefixCond(slug: string) {
  return and(
    gte(artbinFolders.slug, `${slug}/`),
    lt(artbinFolders.slug, `${slug}0`),
  );
}

export async function createArtbinStore(
  storage: OrbStorageInput,
  options: ArtbinStoreOptions = {},
) {
  const operatorDid = options.operatorDid?.trim() || null;
  const now = options.now ?? Date.now;

  function isOperator(did: string | null | undefined): boolean {
    const clean = did?.trim();
    if (!clean || !operatorDid) return false;
    return clean === operatorDid;
  }

  function requireOperator(actorDid: string | null | undefined): void {
    if (!isOperator(actorDid)) {
      throw new OrbAuthError("Forbidden: operator access required");
    }
  }

  const runtime = new OrbRuntime(storage, ArtbinOrb, {
    pollIntervalMs: 0,
    operatorDid,
    aroundCall: options.aroundCall as
      | (<T>(info: OrbAroundCallInfo, next: () => Promise<T>) => Promise<T>)
      | undefined,
    waitUntil: options.waitUntil,
    authorize: createOperatorAuthorize(operatorDid),
  });

  await runtime.ensureMigrated();
  const db = runtime.db;

  function syncFolderFileCount(folderId: string): void {
    const count =
      db
        .select({ n: sql<number>`count(*)` })
        .from(artbinFiles)
        .where(
          and(
            eq(artbinFiles.folder_id, folderId),
            eq(artbinFiles.status, "approved"),
          ),
        )
        .get()?.n ?? 0;
    db.update(artbinFolders)
      .set({ file_count: count })
      .where(eq(artbinFolders.id, folderId))
      .run();
  }

  function buildFolderTreeState(): {
    allFolders: ArtbinFolderRow[];
    byId: Map<string, ArtbinFolderRow>;
    childrenByParent: Map<string | null, ArtbinFolderRow[]>;
    totalCountById: Map<string, number>;
    previewFilesById: Map<string, ArtbinFolderPreviewFile[]>;
  } {
    const allFolders = db
      .select()
      .from(artbinFolders)
      .orderBy(asc(artbinFolders.name), asc(artbinFolders.slug))
      .all();

    const byId = new Map<string, ArtbinFolderRow>();
    const childrenByParent = new Map<string | null, ArtbinFolderRow[]>();
    for (const folder of allFolders) {
      byId.set(folder.id, folder);
      const key = folder.parent_id ?? null;
      const list = childrenByParent.get(key);
      if (list) list.push(folder);
      else childrenByParent.set(key, [folder]);
    }

    const totalCountById = new Map<string, number>();
    const visiting = new Set<string>();
    function computeTotal(folderId: string): number {
      const cached = totalCountById.get(folderId);
      if (cached !== undefined) return cached;
      const folder = byId.get(folderId);
      if (!folder || visiting.has(folderId)) return 0;
      visiting.add(folderId);
      let total = folder.file_count;
      for (const child of childrenByParent.get(folderId) ?? []) {
        total += computeTotal(child.id);
      }
      visiting.delete(folderId);
      totalCountById.set(folderId, total);
      return total;
    }

    for (const folder of allFolders) {
      computeTotal(folder.id);
    }

    return {
      allFolders,
      byId,
      childrenByParent,
      totalCountById,
      previewFilesById: new Map<string, ArtbinFolderPreviewFile[]>(),
    };
  }

  function loadFallbackPreviewsForFolders(
    folders: readonly ArtbinFolderRow[],
    totalCountById: Map<string, number>,
    opts?: { includeWithPreviewPath?: boolean },
  ): Map<string, ArtbinFolderPreviewFile[]> {
    const includeWithPreviewPath = opts?.includeWithPreviewPath ?? false;
    const map = new Map<string, ArtbinFolderPreviewFile[]>();
    for (const folder of folders) {
      if (
        (!includeWithPreviewPath && folder.preview_path) ||
        (totalCountById.get(folder.id) ?? 0) === 0
      ) {
        continue;
      }
      const rows = db
        .select({
          id: artbinFiles.id,
          name: artbinFiles.name,
          kind: artbinFiles.kind,
          mime_type: artbinFiles.mime_type,
          has_preview: artbinFiles.has_preview,
        })
        .from(artbinFiles)
        .innerJoin(artbinFolders, eq(artbinFiles.folder_id, artbinFolders.id))
        .where(
          and(
            eq(artbinFiles.status, "approved"),
            or(eq(artbinFiles.kind, "texture"), eq(artbinFiles.has_preview, 1)),
            or(
              eq(artbinFolders.id, folder.id),
              folderSlugPrefixCond(folder.slug),
            ),
          ),
        )
        .orderBy(
          sql`CASE WHEN ${artbinFiles.folder_id} = ${folder.id} THEN 0 ELSE 1 END`,
          asc(artbinFolders.slug),
          asc(artbinFiles.name),
          asc(artbinFiles.id),
        )
        .limit(12)
        .all();
      const picked: ArtbinFolderPreviewFile[] = [];
      for (const row of rows) {
        if (!isCollagePreviewableRow(row)) continue;
        picked.push({
          id: row.id,
          name: row.name,
          kind: row.kind as ArtbinFileKind,
          has_preview: row.has_preview,
        });
        if (picked.length >= 4) break;
      }
      map.set(folder.id, picked);
    }
    return map;
  }

  function getBreadcrumbsFast(folderId: string): {
    folder: ArtbinFolderRow | null;
    breadcrumbs: ArtbinBreadcrumb[];
  } {
    const chain: ArtbinFolderRow[] = [];
    const seen = new Set<string>();
    let currentId: string | null = folderId;
    while (currentId && !seen.has(currentId) && chain.length < 32) {
      seen.add(currentId);
      const row = db
        .select()
        .from(artbinFolders)
        .where(eq(artbinFolders.id, currentId))
        .get();
      if (!row) break;
      chain.push(row);
      currentId = row.parent_id;
    }
    const folder = chain[0] ?? null;
    chain.reverse();
    return {
      folder,
      breadcrumbs: chain.map((f) => ({ id: f.id, name: f.name, slug: f.slug })),
    };
  }

  function getDescendantFolderIds(rootFolderId: string): string[] {
    const { byId, childrenByParent } = buildFolderTreeState();
    if (!byId.has(rootFolderId)) return [];
    const ids: string[] = [];
    const seen = new Set<string>();
    const queue = [rootFolderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      ids.push(current);
      for (const child of childrenByParent.get(current) ?? []) {
        queue.push(child.id);
      }
    }
    return ids;
  }

  function getBreadcrumbs(
    folderId: string,
    byId?: Map<string, ArtbinFolderRow>,
  ): ArtbinBreadcrumb[] {
    const map = byId ?? buildFolderTreeState().byId;
    const trail: ArtbinBreadcrumb[] = [];
    const seen = new Set<string>();
    let currentId: string | null = folderId;
    while (currentId && !seen.has(currentId)) {
      seen.add(currentId);
      const row = map.get(currentId);
      if (!row) break;
      trail.push({ id: row.id, name: row.name, slug: row.slug });
      currentId = row.parent_id;
    }
    trail.reverse();
    return trail;
  }

  function buildFolderScopeCondition(rootFolderId: string) {
    const { allFolders, byId, childrenByParent } = buildFolderTreeState();
    const rootFolder = byId.get(rootFolderId);
    if (!rootFolder) return null;

    const ids: string[] = [];
    const seen = new Set<string>();
    const queue = [rootFolderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      ids.push(current);
      for (const child of childrenByParent.get(current) ?? []) {
        queue.push(child.id);
      }
    }
    if (ids.length === 0) return null;
    if (ids.length <= SQLITE_IN_BATCH_SIZE) {
      return inArray(artbinFiles.folder_id, ids);
    }

    const prefix = `${rootFolder.slug}/`;
    const slugMatchCount = allFolders.filter(
      (f) => f.slug === rootFolder.slug || f.slug.startsWith(prefix),
    ).length;
    if (slugMatchCount === ids.length) {
      const folderSubquery = db
        .select({ id: artbinFolders.id })
        .from(artbinFolders)
        .where(
          or(
            eq(artbinFolders.slug, rootFolder.slug),
            folderSlugPrefixCond(rootFolder.slug),
          ),
        );
      return inArray(artbinFiles.folder_id, folderSubquery);
    }

    return sql`${artbinFiles.folder_id} IN (
      WITH RECURSIVE subtree(id) AS (
        SELECT ${rootFolderId}
        UNION ALL
        SELECT f.id FROM artbin_folders f JOIN subtree s ON f.parent_id = s.id
      )
      SELECT id FROM subtree
    )`;
  }

  function getTagsByFileIds(
    fileIds: readonly string[],
  ): Map<string, ArtbinTagRow[]> {
    const result = new Map<string, ArtbinTagRow[]>();
    if (fileIds.length === 0) return result;

    for (const batch of chunkArray(fileIds)) {
      const rows = db
        .select({
          fileId: artbinFileTags.file_id,
          tag: artbinTags,
        })
        .from(artbinFileTags)
        .innerJoin(artbinTags, eq(artbinFileTags.tag_id, artbinTags.id))
        .where(inArray(artbinFileTags.file_id, batch))
        .orderBy(asc(artbinTags.name))
        .all();

      for (const row of rows) {
        const list = result.get(row.fileId);
        if (list) list.push(row.tag);
        else result.set(row.fileId, [row.tag]);
      }
    }
    return result;
  }

  function attachTagsToFiles(
    rows: readonly ArtbinFileRow[],
  ): ArtbinFileWithTags[] {
    const tagsMap = getTagsByFileIds(rows.map((r) => r.id));
    return rows.map((row) => ({
      ...row,
      tags: tagsMap.get(row.id) ?? [],
    }));
  }

  function listFolders(
    input: ListArtbinFoldersInput = {},
  ): ArtbinFolderWithCounts[] {
    const { allFolders, childrenByParent, totalCountById, previewFilesById } =
      buildFolderTreeState();

    if (input.includeAll) {
      const sorted = allFolders.toSorted((a, b) =>
        a.slug.localeCompare(b.slug),
      );
      return sorted.map((f) =>
        toFolderWithCounts(f, totalCountById, previewFilesById),
      );
    }

    const parentKey = input.parentId?.trim() || null;
    const matching = childrenByParent.get(parentKey) ?? [];
    const fallbackPreviews = loadFallbackPreviewsForFolders(
      matching,
      totalCountById,
    );
    return matching.map((f) =>
      toFolderWithCounts(f, totalCountById, fallbackPreviews),
    );
  }

  function getFolderPreviewPath(slug: string): string | null {
    const rawSlug = slug.trim().replace(/^\/+|\/+$/g, "");
    if (!rawSlug) return null;
    const row = db
      .select({ preview_path: artbinFolders.preview_path })
      .from(artbinFolders)
      .where(eq(artbinFolders.slug, rawSlug))
      .get();
    if (row) return row.preview_path;
    const normalized = normalizeFolderSlug(rawSlug);
    if (!normalized || normalized === rawSlug) return null;
    return (
      db
        .select({ preview_path: artbinFolders.preview_path })
        .from(artbinFolders)
        .where(eq(artbinFolders.slug, normalized))
        .get()?.preview_path ?? null
    );
  }

  function getFileMediaMeta(id: string): ArtbinFileRow | null {
    const cleanId = id.trim();
    if (!cleanId) return null;
    return (
      db.select().from(artbinFiles).where(eq(artbinFiles.id, cleanId)).get() ??
      null
    );
  }

  function getFolder(input: GetArtbinFolderInput): ArtbinFolderDetail | null {
    const rawSlug = input.slug.trim().replace(/^\/+|\/+$/g, "");
    if (!rawSlug) return null;
    const normalized = normalizeFolderSlug(rawSlug);
    const folderRow =
      db
        .select()
        .from(artbinFolders)
        .where(eq(artbinFolders.slug, rawSlug))
        .get() ??
      (normalized && normalized !== rawSlug
        ? db
            .select()
            .from(artbinFolders)
            .where(eq(artbinFolders.slug, normalized))
            .get()
        : undefined);
    if (!folderRow) return null;

    const { byId, childrenByParent, totalCountById } = buildFolderTreeState();
    const freshFolder = byId.get(folderRow.id) ?? folderRow;
    const childRows = childrenByParent.get(freshFolder.id) ?? [];
    const previewFilesById = loadFallbackPreviewsForFolders(
      [freshFolder, ...childRows],
      totalCountById,
    );
    const subfolders = childRows.map((child) =>
      toFolderWithCounts(child, totalCountById, previewFilesById),
    );
    const breadcrumbs = getBreadcrumbs(freshFolder.id, byId);
    const limit = Math.min(Math.max(input.limit ?? 500, 1), 500);
    const offset = Math.max(input.offset ?? 0, 0);
    const directWhere = and(
      eq(artbinFiles.folder_id, freshFolder.id),
      eq(artbinFiles.status, "approved"),
    );
    const totalDirectFiles =
      db
        .select({ n: sql<number>`count(*)` })
        .from(artbinFiles)
        .where(directWhere)
        .get()?.n ?? 0;

    const fileRows =
      totalDirectFiles === 0 || offset >= totalDirectFiles
        ? []
        : db
            .select()
            .from(artbinFiles)
            .where(directWhere)
            .orderBy(asc(artbinFiles.name), asc(artbinFiles.id))
            .limit(limit)
            .offset(offset)
            .all();

    const treeStatsRows = db
      .select({
        kind: artbinFiles.kind,
        count: sql<number>`count(*)`,
        bytes: sql<number>`coalesce(sum(${artbinFiles.size}), 0)`,
      })
      .from(artbinFiles)
      .innerJoin(artbinFolders, eq(artbinFiles.folder_id, artbinFolders.id))
      .where(
        and(
          eq(artbinFiles.status, "approved"),
          or(
            eq(artbinFolders.id, freshFolder.id),
            folderSlugPrefixCond(freshFolder.slug),
          ),
        ),
      )
      .groupBy(artbinFiles.kind)
      .all();

    let statsAll = 0;
    let statsBytes = 0;
    let textures = 0;
    let models = 0;
    let sounds = 0;
    let maps = 0;
    let other = 0;
    for (const row of treeStatsRows) {
      const n = row.count ?? 0;
      const b = row.bytes ?? 0;
      statsAll += n;
      statsBytes += b;
      switch (row.kind) {
        case "texture":
          textures += n;
          break;
        case "model":
          models += n;
          break;
        case "audio":
          sounds += n;
          break;
        case "map":
          maps += n;
          break;
        default:
          other += n;
          break;
      }
    }

    return {
      folder: toFolderWithCounts(freshFolder, totalCountById, previewFilesById),
      breadcrumbs,
      subfolders,
      files: attachTagsToFiles(fileRows),
      totalDirectFiles,
      hasMoreFiles: offset + fileRows.length < totalDirectFiles,
      folderStats: {
        folders: subfolders.length,
        all: statsAll,
        textures,
        models,
        sounds,
        maps,
        other,
        totalBytes: statsBytes,
      },
    };
  }

  function listFiles(input: ListArtbinFilesInput = {}): ArtbinFileListResult {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 500);
    const offset = Math.max(input.offset ?? 0, 0);

    const conditions = [eq(artbinFiles.status, "approved")];

    if (input.folderId?.trim()) {
      const cleanFolderId = input.folderId.trim();
      if (input.directOnly) {
        conditions.push(eq(artbinFiles.folder_id, cleanFolderId));
      } else {
        const folderCond = buildFolderScopeCondition(cleanFolderId);
        if (!folderCond) {
          return { files: [], total: 0, hasMore: false };
        }
        conditions.push(folderCond);
      }
    }

    if (input.kinds && input.kinds.length > 0) {
      conditions.push(inArray(artbinFiles.kind, [...input.kinds]));
    } else if (input.kind) {
      conditions.push(eq(artbinFiles.kind, input.kind));
    }

    if (input.tag?.trim()) {
      const rawTag = input.tag.trim();
      const normalizedTag = slugifySegment(rawTag);
      const tagRow = db
        .select()
        .from(artbinTags)
        .where(
          normalizedTag && normalizedTag !== rawTag
            ? or(
                eq(artbinTags.slug, rawTag),
                eq(artbinTags.slug, normalizedTag),
              )
            : eq(artbinTags.slug, rawTag),
        )
        .get();
      if (!tagRow) {
        return { files: [], total: 0, hasMore: false };
      }
      const taggedSubquery = db
        .select({ fileId: artbinFileTags.file_id })
        .from(artbinFileTags)
        .where(eq(artbinFileTags.tag_id, tagRow.id));
      conditions.push(inArray(artbinFiles.id, taggedSubquery));
    }

    const queryText = input.q?.trim().toLowerCase() ?? "";
    if (queryText) {
      const pattern = `%${escapeLikePattern(queryText)}%`;
      conditions.push(
        sql`(lower(${artbinFiles.name}) LIKE ${pattern} ESCAPE '\\' OR lower(${artbinFiles.path}) LIKE ${pattern} ESCAPE '\\')`,
      );
    }

    const whereClause = and(...conditions);

    const total =
      db
        .select({ n: sql<number>`count(*)` })
        .from(artbinFiles)
        .where(whereClause)
        .get()?.n ?? 0;

    if (total === 0 || offset >= total) {
      return { files: [], total, hasMore: false };
    }

    const sortMode = input.sort ?? (input.directOnly ? "name" : "recent");
    const rows =
      sortMode === "name"
        ? db
            .select()
            .from(artbinFiles)
            .where(whereClause)
            .orderBy(asc(artbinFiles.name), asc(artbinFiles.id))
            .limit(limit)
            .offset(offset)
            .all()
        : db
            .select()
            .from(artbinFiles)
            .where(whereClause)
            .orderBy(
              desc(artbinFiles.created_at),
              asc(artbinFiles.name),
              asc(artbinFiles.id),
            )
            .limit(limit)
            .offset(offset)
            .all();

    return {
      files: attachTagsToFiles(rows),
      total,
      hasMore: offset + rows.length < total,
    };
  }

  function listFolderTreeFiles(
    input: ListArtbinFolderTreeFilesInput,
  ): ArtbinFileRow[] {
    const folderId = input.folderId.trim();
    if (!folderId) return [];
    const folderCond = buildFolderScopeCondition(folderId);
    if (!folderCond) return [];
    const limit = Math.min(Math.max(input.limit ?? 5000, 1), 20000);
    return db
      .select()
      .from(artbinFiles)
      .where(and(eq(artbinFiles.status, "approved"), folderCond))
      .orderBy(asc(artbinFiles.path), asc(artbinFiles.id))
      .limit(limit)
      .all();
  }

  function getFile(input: GetArtbinFileInput): ArtbinFileDetail | null {
    const cleanId = input.id?.trim() ?? "";
    const cleanPath = input.path?.trim().replace(/^\/+/, "") ?? "";
    if (!cleanId && !cleanPath) {
      throw new OrbValidationError([
        { message: "Either id or path is required" },
      ]);
    }

    const file = cleanId
      ? db.select().from(artbinFiles).where(eq(artbinFiles.id, cleanId)).get()
      : db
          .select()
          .from(artbinFiles)
          .where(eq(artbinFiles.path, cleanPath))
          .get();

    if (!file) return null;

    const { folder, breadcrumbs } = getBreadcrumbsFast(file.folder_id);
    const tags = getTagsByFileIds([file.id]).get(file.id) ?? [];

    const prevFile =
      db
        .select({
          id: artbinFiles.id,
          name: artbinFiles.name,
          path: artbinFiles.path,
        })
        .from(artbinFiles)
        .where(
          and(
            eq(artbinFiles.folder_id, file.folder_id),
            eq(artbinFiles.status, "approved"),
            or(
              sql`${artbinFiles.name} < ${file.name}`,
              and(
                eq(artbinFiles.name, file.name),
                sql`${artbinFiles.id} < ${file.id}`,
              ),
            ),
          ),
        )
        .orderBy(desc(artbinFiles.name), desc(artbinFiles.id))
        .limit(1)
        .get() ?? null;

    const nextFile =
      db
        .select({
          id: artbinFiles.id,
          name: artbinFiles.name,
          path: artbinFiles.path,
        })
        .from(artbinFiles)
        .where(
          and(
            eq(artbinFiles.folder_id, file.folder_id),
            eq(artbinFiles.status, "approved"),
            or(
              sql`${artbinFiles.name} > ${file.name}`,
              and(
                eq(artbinFiles.name, file.name),
                sql`${artbinFiles.id} > ${file.id}`,
              ),
            ),
          ),
        )
        .orderBy(asc(artbinFiles.name), asc(artbinFiles.id))
        .limit(1)
        .get() ?? null;

    return {
      file,
      folder,
      breadcrumbs,
      tags,
      prevFile,
      nextFile,
    };
  }

  function listTags(): ArtbinTagWithCount[] {
    const allTags = db
      .select()
      .from(artbinTags)
      .orderBy(asc(artbinTags.name))
      .all();
    if (allTags.length === 0) return [];

    const countRows = db
      .select({
        tagId: artbinFileTags.tag_id,
        n: sql<number>`count(*)`,
      })
      .from(artbinFileTags)
      .innerJoin(artbinFiles, eq(artbinFileTags.file_id, artbinFiles.id))
      .where(eq(artbinFiles.status, "approved"))
      .groupBy(artbinFileTags.tag_id)
      .all();

    const counts = new Map<string, number>();
    for (const row of countRows) {
      counts.set(row.tagId, row.n);
    }

    return allTags.map((tag) => ({
      ...tag,
      fileCount: counts.get(tag.id) ?? 0,
    }));
  }

  function stats(): ArtbinStats {
    const foldersCount =
      db
        .select({ n: sql<number>`count(*)` })
        .from(artbinFolders)
        .get()?.n ?? 0;

    const kindRows = db
      .select({
        kind: artbinFiles.kind,
        n: sql<number>`count(*)`,
        bytes: sql<number>`coalesce(sum(${artbinFiles.size}), 0)`,
      })
      .from(artbinFiles)
      .where(eq(artbinFiles.status, "approved"))
      .groupBy(artbinFiles.kind)
      .all();

    let textures = 0;
    let models = 0;
    let sounds = 0;
    let maps = 0;
    let other = 0;
    let totalBytes = 0;

    for (const row of kindRows) {
      totalBytes += row.bytes;
      switch (row.kind) {
        case "texture":
          textures += row.n;
          break;
        case "model":
          models += row.n;
          break;
        case "audio":
          sounds += row.n;
          break;
        case "map":
          maps += row.n;
          break;
        default:
          other += row.n;
          break;
      }
    }

    const all = textures + models + sounds + maps + other;
    return {
      folders: foldersCount,
      all,
      textures,
      models,
      sounds,
      maps,
      other,
      totalBytes,
    };
  }

  function lucky(input: LuckyArtbinInput = {}): ArtbinFileWithTags | null {
    const conditions = [eq(artbinFiles.status, "approved")];

    if (input.folderId?.trim()) {
      const folderCond = buildFolderScopeCondition(input.folderId.trim());
      if (!folderCond) return null;
      conditions.push(folderCond);
    }

    if (input.kind) {
      conditions.push(eq(artbinFiles.kind, input.kind));
    }

    const picked = db
      .select()
      .from(artbinFiles)
      .where(and(...conditions))
      .orderBy(sql`RANDOM()`)
      .limit(1)
      .get();

    if (!picked) return null;
    return attachTagsToFiles([picked])[0] ?? null;
  }

  function generateUniqueFolderSlug(
    parentSlug: string | null,
    name: string,
  ): string {
    const trimmed = name.trim();
    const isInternalRoot = parentSlug === null && trimmed.startsWith("_");
    const coreSegment =
      slugifySegment(isInternalRoot ? trimmed.slice(1) : trimmed) || "folder";
    const segment = isInternalRoot ? `_${coreSegment}` : coreSegment;
    const base = parentSlug ? `${parentSlug}/${segment}` : segment;
    let candidate = base;
    let suffix = 2;
    while (
      db
        .select({ id: artbinFolders.id })
        .from(artbinFolders)
        .where(eq(artbinFolders.slug, candidate))
        .get()
    ) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  function createFolder(
    input: CreateArtbinFolderInput,
    actorDid?: string | null,
  ): ArtbinFolderWithCounts {
    requireOperator(actorDid);
    const name = input.name.trim();
    if (!name) {
      throw new OrbValidationError([{ message: "Folder name is required" }]);
    }

    const parentId = input.parentId?.trim() || null;
    let parentSlug: string | null = null;
    if (parentId) {
      const parent = db
        .select()
        .from(artbinFolders)
        .where(eq(artbinFolders.id, parentId))
        .get();
      if (!parent) {
        throw new OrbValidationError([{ message: "Parent folder not found" }]);
      }
      parentSlug = parent.slug;
    }

    const slug = generateUniqueFolderSlug(parentSlug, name);
    const row: ArtbinFolderRow = {
      id: crypto.randomUUID(),
      name,
      slug,
      description: input.description?.trim() || null,
      preview_path: null,
      parent_id: parentId,
      owner_did: actorDid?.trim() || operatorDid,
      file_count: 0,
      created_at: now(),
    };

    db.insert(artbinFolders).values(row).run();
    return {
      ...row,
      directFileCount: 0,
      totalFileCount: 0,
      previewFiles: [],
    };
  }

  function updateFolder(
    input: UpdateArtbinFolderInput,
    actorDid?: string | null,
  ): ArtbinFolderWithCounts {
    requireOperator(actorDid);
    const folderId = input.id.trim();
    const existing = db
      .select()
      .from(artbinFolders)
      .where(eq(artbinFolders.id, folderId))
      .get();
    if (!existing) {
      throw new OrbValidationError([{ message: "Folder not found" }]);
    }

    const patch: Partial<ArtbinFolderRow> = {};
    if (input.name !== undefined) {
      const cleanName = input.name.trim();
      if (!cleanName) {
        throw new OrbValidationError([
          { message: "Folder name cannot be empty" },
        ]);
      }
      patch.name = cleanName;
    }
    if (input.description !== undefined) {
      patch.description = input.description?.trim() || null;
    }
    if (input.previewPath !== undefined) {
      const cleanedPreview =
        input.previewPath?.trim().replace(/^\/+/, "") || null;
      if (cleanedPreview && hasUnsafeStoragePath(cleanedPreview)) {
        throw new OrbValidationError([{ message: "Invalid preview path" }]);
      }
      patch.preview_path = cleanedPreview;
    }

    if (Object.keys(patch).length > 0) {
      db.update(artbinFolders)
        .set(patch)
        .where(eq(artbinFolders.id, folderId))
        .run();
    }

    const { byId, totalCountById, previewFilesById } = buildFolderTreeState();
    const updated = byId.get(folderId) ?? { ...existing, ...patch };
    return toFolderWithCounts(updated, totalCountById, previewFilesById);
  }

  function moveFolder(
    input: MoveArtbinFolderInput,
    actorDid?: string | null,
  ): MoveArtbinFolderResult {
    requireOperator(actorDid);
    const folderId = input.id.trim();
    const { byId, childrenByParent, totalCountById, previewFilesById } =
      buildFolderTreeState();
    const folder = byId.get(folderId);
    if (!folder) {
      throw new OrbValidationError([{ message: "Folder not found" }]);
    }

    const targetParentId = input.targetParentId?.trim() || null;
    if (targetParentId === folder.parent_id) {
      return {
        folder: toFolderWithCounts(folder, totalCountById, previewFilesById),
        renames: [],
      };
    }

    let targetParentSlug: string | null = null;
    if (targetParentId !== null) {
      const targetParent = byId.get(targetParentId);
      if (!targetParent) {
        throw new OrbValidationError([
          { message: "Target parent folder not found" },
        ]);
      }
      targetParentSlug = targetParent.slug;
    }

    // Collect moved subtree in BFS order (parent before children) and check cycles.
    const subtreeIds: string[] = [];
    const subtreeSet = new Set<string>();
    const queue = [folderId];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (subtreeSet.has(currentId)) continue;
      subtreeSet.add(currentId);
      subtreeIds.push(currentId);
      for (const child of childrenByParent.get(currentId) ?? []) {
        queue.push(child.id);
      }
    }

    if (targetParentId !== null && subtreeSet.has(targetParentId)) {
      throw new OrbValidationError([
        {
          message: "Cannot move a folder into itself or one of its descendants",
        },
      ]);
    }

    const oldRootSlug = folder.slug;
    const ownSegment =
      oldRootSlug.split("/").pop() || slugifySegment(folder.name) || "folder";
    const newRootSlug = generateUniqueFolderSlug(targetParentSlug, ownSegment);

    const newSlugById = new Map<string, string>();
    newSlugById.set(folderId, newRootSlug);
    for (const subId of subtreeIds) {
      if (subId === folderId) continue;
      const sub = byId.get(subId)!;
      if (sub.slug.startsWith(`${oldRootSlug}/`)) {
        newSlugById.set(
          subId,
          `${newRootSlug}${sub.slug.slice(oldRootSlug.length)}`,
        );
      } else {
        const parentNewSlug = sub.parent_id
          ? (newSlugById.get(sub.parent_id) ?? null)
          : null;
        const seg =
          sub.slug.split("/").pop() || slugifySegment(sub.name) || "folder";
        newSlugById.set(subId, parentNewSlug ? `${parentNewSlug}/${seg}` : seg);
      }
    }

    const renames: ArtbinObjectRename[] = [];
    const seenRenameFrom = new Set<string>();
    function addRename(from: string, to: string): void {
      if (from === to || seenRenameFrom.has(from)) return;
      seenRenameFrom.add(from);
      renames.push({ from, to });
    }

    // Update moved folders' parent_id, slug, and preview_path.
    for (const subId of subtreeIds) {
      const sub = byId.get(subId)!;
      const oldSlug = sub.slug;
      const newSlug = newSlugById.get(subId)!;
      let nextPreviewPath = sub.preview_path;
      if (sub.preview_path) {
        if (sub.preview_path.startsWith(`${oldSlug}/`)) {
          nextPreviewPath = `${newSlug}${sub.preview_path.slice(oldSlug.length)}`;
        } else if (sub.preview_path.startsWith(`${oldRootSlug}/`)) {
          nextPreviewPath = `${newRootSlug}${sub.preview_path.slice(oldRootSlug.length)}`;
        }
        if (nextPreviewPath && nextPreviewPath !== sub.preview_path) {
          addRename(sub.preview_path, nextPreviewPath);
        }
      }

      if (subId === folderId) {
        db.update(artbinFolders)
          .set({
            parent_id: targetParentId,
            slug: newSlug,
            preview_path: nextPreviewPath,
          })
          .where(eq(artbinFolders.id, subId))
          .run();
      } else {
        db.update(artbinFolders)
          .set({
            slug: newSlug,
            preview_path: nextPreviewPath,
          })
          .where(eq(artbinFolders.id, subId))
          .run();
      }
    }

    // Update all files in the moved subtree and record object key renames.
    const subtreeFiles: Array<{
      id: string;
      folder_id: string;
      path: string;
      has_preview: number;
    }> = [];
    for (const batch of chunkArray(subtreeIds)) {
      subtreeFiles.push(
        ...db
          .select({
            id: artbinFiles.id,
            folder_id: artbinFiles.folder_id,
            path: artbinFiles.path,
            has_preview: artbinFiles.has_preview,
          })
          .from(artbinFiles)
          .where(inArray(artbinFiles.folder_id, batch))
          .all(),
      );
    }

    for (const file of subtreeFiles) {
      const oldFolderSlug = byId.get(file.folder_id)?.slug ?? oldRootSlug;
      const newFolderSlug = newSlugById.get(file.folder_id) ?? newRootSlug;
      let nextPath = file.path;
      if (file.path.startsWith(`${oldFolderSlug}/`)) {
        nextPath = `${newFolderSlug}${file.path.slice(oldFolderSlug.length)}`;
      } else if (file.path.startsWith(`${oldRootSlug}/`)) {
        nextPath = `${newRootSlug}${file.path.slice(oldRootSlug.length)}`;
      }

      if (nextPath !== file.path) {
        db.update(artbinFiles)
          .set({ path: nextPath })
          .where(eq(artbinFiles.id, file.id))
          .run();
        addRename(file.path, nextPath);
        if (file.has_preview) {
          addRename(`${file.path}.preview.png`, `${nextPath}.preview.png`);
          addRename(
            `${file.path}.thumbnail.webp`,
            `${nextPath}.thumbnail.webp`,
          );
        }
        const fromDerivatives = bspDerivativeKeys(file.path);
        const toDerivatives = bspDerivativeKeys(nextPath);
        for (let i = 0; i < fromDerivatives.length; i += 1) {
          addRename(fromDerivatives[i]!, toDerivatives[i]!);
        }
      }
    }

    const refreshed = buildFolderTreeState();
    const updatedFolder = refreshed.byId.get(folderId)!;
    const refreshedPreviews = loadFallbackPreviewsForFolders(
      [updatedFolder],
      refreshed.totalCountById,
      { includeWithPreviewPath: true },
    );
    return {
      folder: toFolderWithCounts(
        updatedFolder,
        refreshed.totalCountById,
        refreshedPreviews,
      ),
      renames,
    };
  }

  function deleteFolder(
    input: DeleteArtbinFolderInput,
    actorDid?: string | null,
  ): DeleteArtbinFolderResult {
    requireOperator(actorDid);
    const folderId = input.id.trim();
    const targetFolderIds = getDescendantFolderIds(folderId);
    if (targetFolderIds.length === 0) {
      return { deleted: false, paths: [], deletedFolderIds: [] };
    }

    const { byId } = buildFolderTreeState();
    const filesToDelete: Array<{
      id: string;
      path: string;
      hasPreview: number;
    }> = [];
    for (const batch of chunkArray(targetFolderIds)) {
      filesToDelete.push(
        ...db
          .select({
            id: artbinFiles.id,
            path: artbinFiles.path,
            hasPreview: artbinFiles.has_preview,
          })
          .from(artbinFiles)
          .where(inArray(artbinFiles.folder_id, batch))
          .all(),
      );
    }

    const pathSet = new Set<string>();
    const fileIds: string[] = [];
    for (const folderIdItem of targetFolderIds) {
      const previewPath = byId.get(folderIdItem)?.preview_path;
      if (previewPath) pathSet.add(previewPath);
    }
    for (const file of filesToDelete) {
      fileIds.push(file.id);
      pathSet.add(file.path);
      if (file.hasPreview) {
        pathSet.add(`${file.path}.preview.png`);
        pathSet.add(`${file.path}.thumbnail.webp`);
      }
      for (const derivative of bspDerivativeKeys(file.path)) {
        pathSet.add(derivative);
      }
    }
    const paths = [...pathSet];

    for (const batch of chunkArray(fileIds)) {
      db.delete(artbinFileTags)
        .where(inArray(artbinFileTags.file_id, batch))
        .run();
      db.delete(artbinFiles).where(inArray(artbinFiles.id, batch)).run();
    }

    for (const batch of chunkArray(targetFolderIds)) {
      db.delete(artbinFolders).where(inArray(artbinFolders.id, batch)).run();
    }

    return {
      deleted: true,
      paths,
      deletedFolderIds: targetFolderIds,
    };
  }

  function registerFile(
    input: RegisterArtbinFileInput,
    actorDid?: string | null,
  ): ArtbinFileWithTags {
    requireOperator(actorDid);
    const folderId = input.folderId.trim();
    const folder = db
      .select()
      .from(artbinFolders)
      .where(eq(artbinFolders.id, folderId))
      .get();
    if (!folder) {
      throw new OrbValidationError([{ message: "Target folder not found" }]);
    }

    const cleanName = input.name.trim();
    const cleanPath = input.path.trim().replace(/^\/+/, "");
    if (!cleanName || !cleanPath) {
      throw new OrbValidationError([
        { message: "File name and path are required" },
      ]);
    }
    if (hasUnsafeStoragePath(cleanPath) || cleanName.includes("\0")) {
      throw new OrbValidationError([{ message: "Invalid file path" }]);
    }

    const mimeType = input.mimeType?.trim() || detectMimeType(cleanName);
    const kind = input.kind ?? detectFileKind(cleanName, mimeType);
    const hasPreview = input.hasPreview ? 1 : 0;
    const uploaderDid = actorDid?.trim() || operatorDid;

    const existing = db
      .select()
      .from(artbinFiles)
      .where(eq(artbinFiles.path, cleanPath))
      .get();

    let fileId: string;
    if (existing) {
      fileId = existing.id;
      db.update(artbinFiles)
        .set({
          name: cleanName,
          mime_type: mimeType,
          size: input.size,
          kind,
          width: input.width ?? existing.width,
          height: input.height ?? existing.height,
          has_preview:
            input.hasPreview !== undefined ? hasPreview : existing.has_preview,
          folder_id: folderId,
          uploader_did: uploaderDid ?? existing.uploader_did,
          source:
            input.source !== undefined
              ? input.source?.trim() || null
              : existing.source,
          source_archive:
            input.sourceArchive !== undefined
              ? input.sourceArchive?.trim() || null
              : existing.source_archive,
          sha256:
            input.sha256 !== undefined
              ? input.sha256?.trim() || null
              : existing.sha256,
          status: "approved",
        })
        .where(eq(artbinFiles.id, existing.id))
        .run();

      syncFolderFileCount(folderId);
      if (existing.folder_id !== folderId) {
        syncFolderFileCount(existing.folder_id);
      }
    } else {
      fileId = crypto.randomUUID();
      const row: ArtbinFileRow = {
        id: fileId,
        path: cleanPath,
        name: cleanName,
        mime_type: mimeType,
        size: input.size,
        kind,
        width: input.width ?? null,
        height: input.height ?? null,
        has_preview: hasPreview,
        folder_id: folderId,
        uploader_did: uploaderDid,
        source: input.source?.trim() || null,
        source_archive: input.sourceArchive?.trim() || null,
        sha256: input.sha256?.trim() || null,
        status: "approved",
        created_at: now(),
      };
      db.insert(artbinFiles).values(row).run();
      syncFolderFileCount(folderId);
    }

    const saved = db
      .select()
      .from(artbinFiles)
      .where(eq(artbinFiles.id, fileId))
      .get()!;
    return attachTagsToFiles([saved])[0]!;
  }

  function updateFile(
    input: UpdateArtbinFileInput,
    actorDid?: string | null,
  ): ArtbinFileWithTags {
    requireOperator(actorDid);
    const fileId = input.id.trim();
    const existing = db
      .select()
      .from(artbinFiles)
      .where(eq(artbinFiles.id, fileId))
      .get();
    if (!existing) {
      throw new OrbValidationError([{ message: "File not found" }]);
    }

    const patch: Partial<ArtbinFileRow> = {};
    if (input.name !== undefined) {
      const cleanName = input.name.trim();
      if (!cleanName) {
        throw new OrbValidationError([
          { message: "File name cannot be empty" },
        ]);
      }
      patch.name = cleanName;
    }
    if (input.kind !== undefined) {
      patch.kind = input.kind;
    }
    if (input.hasPreview !== undefined) {
      patch.has_preview = input.hasPreview ? 1 : 0;
    }
    if (input.width !== undefined) {
      patch.width = input.width;
    }
    if (input.height !== undefined) {
      patch.height = input.height;
    }

    if (Object.keys(patch).length > 0) {
      db.update(artbinFiles).set(patch).where(eq(artbinFiles.id, fileId)).run();
    }

    const updated = db
      .select()
      .from(artbinFiles)
      .where(eq(artbinFiles.id, fileId))
      .get() ?? {
      ...existing,
      ...patch,
    };
    return attachTagsToFiles([updated])[0]!;
  }

  function deleteFile(
    input: DeleteArtbinFileInput,
    actorDid?: string | null,
  ): DeleteArtbinFileResult {
    requireOperator(actorDid);
    const fileId = input.id.trim();
    const existing = db
      .select()
      .from(artbinFiles)
      .where(eq(artbinFiles.id, fileId))
      .get();
    if (!existing) {
      return { deleted: false, path: null };
    }

    db.delete(artbinFileTags)
      .where(eq(artbinFileTags.file_id, existing.id))
      .run();
    db.delete(artbinFiles).where(eq(artbinFiles.id, existing.id)).run();
    syncFolderFileCount(existing.folder_id);

    db.update(artbinFolders)
      .set({ preview_path: null })
      .where(
        and(
          eq(artbinFolders.id, existing.folder_id),
          eq(artbinFolders.preview_path, existing.path),
        ),
      )
      .run();

    return { deleted: true, path: existing.path };
  }

  function createTag(
    input: CreateArtbinTagInput,
    actorDid?: string | null,
  ): ArtbinTagRow {
    requireOperator(actorDid);
    const cleanName = input.name.trim();
    const slug = slugifySegment(cleanName);
    if (!cleanName || !slug) {
      throw new OrbValidationError([
        { message: "Tag name must contain alphanumeric characters" },
      ]);
    }

    const existing = db
      .select()
      .from(artbinTags)
      .where(or(eq(artbinTags.slug, slug), eq(artbinTags.name, cleanName)))
      .get();
    if (existing) return existing;

    const row: ArtbinTagRow = {
      id: crypto.randomUUID(),
      name: cleanName,
      slug,
    };
    db.insert(artbinTags).values(row).onConflictDoNothing().run();
    return (
      db
        .select()
        .from(artbinTags)
        .where(or(eq(artbinTags.slug, slug), eq(artbinTags.name, cleanName)))
        .get() ?? row
    );
  }

  function tagFile(
    input: TagArtbinFileInput,
    actorDid?: string | null,
  ): TagArtbinFileResult {
    requireOperator(actorDid);
    const fileId = input.fileId.trim();
    const file = db
      .select({ id: artbinFiles.id })
      .from(artbinFiles)
      .where(eq(artbinFiles.id, fileId))
      .get();
    if (!file) {
      throw new OrbValidationError([{ message: "File not found" }]);
    }

    const tag = createTag({ name: input.tagName }, actorDid);
    db.insert(artbinFileTags)
      .values({ file_id: file.id, tag_id: tag.id })
      .onConflictDoNothing()
      .run();

    const tags = getTagsByFileIds([file.id]).get(file.id) ?? [];
    return { fileId: file.id, tag, tags };
  }

  function untagFile(
    input: UntagArtbinFileInput,
    actorDid?: string | null,
  ): UntagArtbinFileResult {
    requireOperator(actorDid);
    const fileId = input.fileId.trim();
    const rawSlug = input.tagSlug.trim();
    const normalizedSlug = slugifySegment(rawSlug) || rawSlug.toLowerCase();

    const tag = db
      .select()
      .from(artbinTags)
      .where(
        normalizedSlug !== rawSlug
          ? or(
              eq(artbinTags.slug, rawSlug),
              eq(artbinTags.slug, normalizedSlug),
            )
          : eq(artbinTags.slug, rawSlug),
      )
      .get();

    let removed = false;
    if (tag) {
      const deleted = db
        .delete(artbinFileTags)
        .where(
          and(
            eq(artbinFileTags.file_id, fileId),
            eq(artbinFileTags.tag_id, tag.id),
          ),
        )
        .returning({ fileId: artbinFileTags.file_id })
        .all();
      removed = deleted.length > 0;
    }

    const tags = getTagsByFileIds([fileId]).get(fileId) ?? [];
    return {
      removed,
      fileId,
      tagSlug: tag?.slug ?? normalizedSlug,
      tags,
    };
  }

  const rpcDelegate: ArtbinRpcDelegate = {
    listFolders,
    getFolder,
    listFiles,
    listFolderTreeFiles,
    getFile,
    listTags,
    stats,
    lucky,
    createFolder,
    updateFolder,
    moveFolder,
    deleteFolder,
    registerFile,
    updateFile,
    deleteFile,
    createTag,
    tagFile,
    untagFile,
  };

  function describe(): OrbManifest {
    return runtime.describe();
  }

  function invoke(
    op: string,
    input: unknown,
    principal: OrbInvokePrincipal | null,
  ): Promise<unknown> {
    return runtime.invoke(op, input ?? {}, principal, rpcDelegate);
  }

  return {
    runtime,
    describe,
    invoke,
    isOperator,
    listFolders,
    getFolder,
    getFolderPreviewPath,
    listFiles,
    listFolderTreeFiles,
    getFile,
    getFileMediaMeta,
    listTags,
    stats,
    lucky,
    createFolder,
    updateFolder,
    moveFolder,
    deleteFolder,
    registerFile,
    updateFile,
    deleteFile,
    createTag,
    tagFile,
    untagFile,
  };
}

export type ArtbinStore = Awaited<ReturnType<typeof createArtbinStore>>;
