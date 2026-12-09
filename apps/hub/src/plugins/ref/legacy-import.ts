import { parseTar } from "remix/tar-parser";
import type { JsonCanvasDocument, JsonCanvasNode } from "./json-canvas.ts";

/**
 * Importer for legacy `@harrhy/ref` `.tar` export archives (`format: "ref-archive"`, `version: 1`)
 * created by `legacy/apps/ref/app/data/export-archive.ts`.
 *
 * Converts every legacy board into a pure JSON Canvas 1.0 document plus sidecar link previews
 * and extracted media blobs ready to upload to the site's R2 media bucket.
 */

interface LegacyRefImportedAsset {
  boardId: string;
  assetId: string;
  filename: string;
  contentType: string;
  targetFolder: string;
  placeholderUrl: string;
  bytes: Uint8Array;
}

interface LegacyRefImportedLinkPreview {
  url: string;
  title: string;
  description: string;
  imageUrl: string | null;
  videoUrl: string | null;
  siteName: string;
}

export interface LegacyRefImportedBoard {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  canvas: JsonCanvasDocument;
  linkPreviews: LegacyRefImportedLinkPreview[];
  assets: LegacyRefImportedAsset[];
}

interface LegacyManifestBoard {
  record: {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
  };
  items: Array<{
    id: string;
    assetId: string;
    filename?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    z?: number;
    zIndex?: number;
    link?: {
      url: string;
      title: string;
      description?: string;
      imageUrl?: string | null;
      videoUrl?: string | null;
      siteName?: string;
    };
  }>;
  assets?: Array<{
    id: string;
    filename: string;
    contentType: string;
    size: number;
  }>;
  previews?: Array<{
    id: string;
    contentType: string;
    size: number;
  }>;
}

interface LegacyManifest {
  format: string;
  version: number;
  boards: LegacyManifestBoard[];
}

function safeExtForContentType(contentType: string): string {
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("gif")) return ".gif";
  if (contentType.includes("avif")) return ".avif";
  if (contentType.includes("svg")) return ".svg";
  return ".jpg";
}

function sanitizeFilename(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

export async function parseLegacyRefArchive(
  tarBytes: Uint8Array,
): Promise<LegacyRefImportedBoard[]> {
  const files = new Map<string, Uint8Array>();

  await parseTar(
    tarBytes,
    {
      maxEntrySize: 32 * 1024 * 1024,
      maxTotalSize: 512 * 1024 * 1024,
      maxEntries: 5000,
    },
    async (entry) => {
      if (entry.header.type !== "file") return;
      const data = await entry.bytes();
      files.set(entry.name, data);
    },
  );

  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) {
    throw new Error("Legacy Ref archive is missing manifest.json.");
  }

  const manifest = JSON.parse(
    new TextDecoder().decode(manifestBytes),
  ) as LegacyManifest;

  if (manifest.format !== "ref-archive" || manifest.version !== 1) {
    throw new Error(
      `Unsupported Ref archive format: ${manifest.format} v${manifest.version}`,
    );
  }

  const boards: LegacyRefImportedBoard[] = [];

  for (const board of manifest.boards ?? []) {
    const boardId = board.record.id;
    const folder = `ref/${boardId}`;
    const assetMetaById = new Map((board.assets ?? []).map((a) => [a.id, a]));
    const previewMetaById = new Map(
      (board.previews ?? []).map((p) => [p.id, p]),
    );

    const extractedAssets: LegacyRefImportedAsset[] = [];
    const assetUrlById = new Map<string, string>();
    const previewUrlById = new Map<string, string>();

    for (const [assetId, meta] of assetMetaById) {
      const bytes = files.get(`assets/${boardId}/${assetId}`);
      if (!bytes) continue;
      const baseName = sanitizeFilename(
        meta.filename || `${assetId}${safeExtForContentType(meta.contentType)}`,
        `${assetId}${safeExtForContentType(meta.contentType)}`,
      );
      const filename = baseName.startsWith(assetId.slice(0, 8))
        ? baseName
        : `${assetId.slice(0, 8)}-${baseName}`;
      const placeholderUrl = `/assets/${folder}/${filename}`;
      extractedAssets.push({
        boardId,
        assetId,
        filename,
        contentType: meta.contentType || "application/octet-stream",
        targetFolder: folder,
        placeholderUrl,
        bytes,
      });
      assetUrlById.set(assetId, placeholderUrl);
    }

    for (const [previewId, meta] of previewMetaById) {
      const bytes = files.get(`previews/${boardId}/${previewId}`);
      if (!bytes) continue;
      const filename = `preview-${previewId}${safeExtForContentType(meta.contentType)}`;
      const placeholderUrl = `/assets/${folder}/${filename}`;
      extractedAssets.push({
        boardId,
        assetId: previewId,
        filename,
        contentType: meta.contentType || "image/jpeg",
        targetFolder: folder,
        placeholderUrl,
        bytes,
      });
      previewUrlById.set(previewId, placeholderUrl);
    }

    const sortedItems = (board.items ?? []).toSorted(
      (a, b) => (a.z ?? a.zIndex ?? 0) - (b.z ?? b.zIndex ?? 0),
    );
    const nodes: JsonCanvasNode[] = [];
    const linkPreviews: LegacyRefImportedLinkPreview[] = [];

    for (const item of sortedItems) {
      const x = Math.round(item.x ?? 0);
      const y = Math.round(item.y ?? 0);
      const width = Math.max(80, Math.round(item.width ?? 320));
      const height = Math.max(60, Math.round(item.height ?? 240));

      if (item.link) {
        nodes.push({
          id: item.id,
          type: "link",
          x,
          y,
          width,
          height,
          url: item.link.url,
        });
        const prefix = `/previews/${boardId}/`;
        let resolvedImg = item.link.imageUrl ?? null;
        if (resolvedImg?.startsWith(prefix)) {
          const previewId = resolvedImg.slice(prefix.length);
          resolvedImg = previewUrlById.get(previewId) ?? null;
        }
        linkPreviews.push({
          url: item.link.url,
          title: item.link.title,
          description: item.link.description ?? "",
          imageUrl: resolvedImg,
          videoUrl: item.link.videoUrl ?? null,
          siteName: item.link.siteName ?? "",
        });
      } else {
        const filePath =
          assetUrlById.get(item.assetId) ??
          `/assets/${folder}/${sanitizeFilename(item.filename ?? item.assetId, item.assetId)}`;
        nodes.push({
          id: item.id,
          type: "file",
          x,
          y,
          width,
          height,
          file: filePath,
        });
      }
    }

    boards.push({
      id: boardId,
      title: board.record.title,
      createdAt: board.record.createdAt,
      updatedAt: board.record.updatedAt,
      canvas: { nodes, edges: [] },
      linkPreviews,
      assets: extractedAssets,
    });
  }

  return boards;
}
