import { JsonScript } from "@harrhy/orbit/remix";
import { sanitizeHttpUrl } from "@harrhy/orbit/std";
import { css } from "remix/component";
import { ContentDisposition } from "remix/headers/content-disposition";
import {
  canonicalPreviewUrlKey,
  parseJsonCanvas,
  sanitizePreviewImageUrl,
  sanitizePreviewVideoUrl,
  serializeBoardToJsonCanvas,
  type BoardLinkPreview,
  type JsonCanvasDocument,
} from "@harrhy/canvas/json-canvas";
import {
  defineSitePlugin,
  type SitePluginAdminContext,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { renderHtml } from "../../views/html.ts";
import { cacheLinkPreviewImage, previewLink } from "./link-preview.ts";
import {
  RefOrb,
  type RefBoardRow,
  type RefEdgeRow,
  type RefLinkPreviewRow,
  type RefNodeRow,
} from "./orb.ts";
import { RefBoardApp, type RefInitialState } from "./view.tsx";

export interface RefBoardSnapshot {
  boards: RefBoardRow[];
  nodes: RefNodeRow[];
  edges: RefEdgeRow[];
  linkPreviews: RefLinkPreviewRow[];
}

const refAppMountStyles = css({
  display: "flex",
  flexDirection: "column",
  flex: "1 1 auto",
  width: "100%",
  height: "100%",
  minHeight: 0,
  minWidth: 0,
});

async function readRefSnapshot(
  ctx: SitePluginAdminContext,
): Promise<RefBoardSnapshot> {
  if (!ctx.orb) {
    return { boards: [], nodes: [], edges: [], linkPreviews: [] };
  }
  const views = await ctx.orb.readViews();
  return {
    boards: (views.boards as RefBoardRow[] | undefined) ?? [],
    nodes: (views.nodes as RefNodeRow[] | undefined) ?? [],
    edges: (views.edges as RefEdgeRow[] | undefined) ?? [],
    linkPreviews: (views.linkPreviews as RefLinkPreviewRow[] | undefined) ?? [],
  };
}

export const MAX_CANVAS_IMPORT_BYTES = 2 * 1024 * 1024;

function normalizeRefSiteAssetUrl(
  url: string | null | undefined,
  siteId: string,
): string | null {
  if (!url) return null;
  if (url.startsWith("/asset/") && !url.startsWith("/asset/site/")) {
    return `/asset/site/${encodeURIComponent(siteId)}/${url.slice("/asset/".length)}`;
  }
  return url;
}

function rowToBoardPreview(
  row: RefLinkPreviewRow,
  siteId = "jack",
): BoardLinkPreview {
  return {
    url: row.url,
    title: row.title,
    description: row.description,
    imageUrl: normalizeRefSiteAssetUrl(
      sanitizePreviewImageUrl(row.image_url),
      siteId,
    ),
    videoUrl: sanitizePreviewVideoUrl(row.video_url),
    siteName: row.site_name,
  };
}

function isBetterPreviewCandidate(
  candidate: { preview: BoardLinkPreview; fetchedAt: number },
  existing: { preview: BoardLinkPreview; fetchedAt: number } | undefined,
): boolean {
  if (!existing) return true;
  const candMedia = Boolean(
    candidate.preview.imageUrl || candidate.preview.videoUrl,
  );
  const existMedia = Boolean(
    existing.preview.imageUrl || existing.preview.videoUrl,
  );
  if (candMedia !== existMedia) return candMedia;
  return candidate.fetchedAt >= existing.fetchedAt;
}

export function buildBoardCanvas(
  snapshot: RefBoardSnapshot,
  boardId: string,
  siteId = "jack",
): {
  canvas: JsonCanvasDocument;
  linkPreviews: Record<string, BoardLinkPreview>;
} {
  const boardNodes = snapshot.nodes.filter((n) => n.board_id === boardId);
  const boardEdges = snapshot.edges.filter((e) => e.board_id === boardId);
  const rawCanvas = serializeBoardToJsonCanvas(boardNodes, boardEdges);
  const canvas: JsonCanvasDocument = {
    ...rawCanvas,
    nodes: rawCanvas.nodes.map((node) =>
      node.type === "file"
        ? {
            ...node,
            file: normalizeRefSiteAssetUrl(node.file, siteId) ?? node.file,
          }
        : node,
    ),
  };

  const byCanonical = new Map<
    string,
    { preview: BoardLinkPreview; fetchedAt: number }
  >();
  const linkPreviews: Record<string, BoardLinkPreview> = {};

  for (const row of snapshot.linkPreviews) {
    const preview = rowToBoardPreview(row, siteId);
    linkPreviews[row.url] = preview;
    const key = canonicalPreviewUrlKey(row.url);
    if (!key) continue;
    const candidate = { preview, fetchedAt: row.fetched_at };
    if (isBetterPreviewCandidate(candidate, byCanonical.get(key))) {
      byCanonical.set(key, candidate);
    }
  }

  for (const [key, entry] of byCanonical) {
    linkPreviews[key] = entry.preview;
  }

  for (const node of canvas.nodes) {
    if (node.type !== "link") continue;
    const key = canonicalPreviewUrlKey(node.url);
    const matched = byCanonical.get(key);
    if (matched) {
      linkPreviews[node.url] = matched.preview;
    }
  }

  return { canvas, linkPreviews };
}

type UnfurlPreviewOutcome =
  | { readonly ok: true; readonly preview: BoardLinkPreview | null }
  | { readonly ok: false; readonly status: number; readonly error: string };

async function unfurlAndStoreLinkPreview(
  ctx: SitePluginAdminContext,
  boardId: string,
  targetUrl: string,
  fetchFn?: typeof fetch,
): Promise<UnfurlPreviewOutcome> {
  if (!ctx.orb) return { ok: true, preview: null };
  const fetched = await previewLink(targetUrl, fetchFn);
  if (!fetched) return { ok: true, preview: null };
  const cached = await cacheLinkPreviewImage(
    fetched,
    boardId,
    ctx.uploadSiteAsset,
    fetchFn,
  );
  const canonicalUrl =
    sanitizeHttpUrl(canonicalPreviewUrlKey(targetUrl)) ??
    sanitizeHttpUrl(targetUrl);
  if (!canonicalUrl) return { ok: true, preview: null };
  const sanitizedImage = sanitizePreviewImageUrl(cached.imageUrl);
  const sanitizedVideo = sanitizePreviewVideoUrl(cached.videoUrl);
  const rpc = await ctx.orb.callRpc(ctx.session, "upsertLinkPreview", {
    url: canonicalUrl,
    title: cached.title || targetUrl,
    description: cached.description ?? "",
    imageUrl: sanitizedImage,
    videoUrl: sanitizedVideo,
    siteName: cached.siteName ?? "",
  });
  if (!rpc.ok) {
    return {
      ok: false,
      status: rpc.status,
      error: rpc.error ?? "Could not store link preview.",
    };
  }
  return {
    ok: true,
    preview: {
      ...cached,
      url: canonicalUrl,
      imageUrl: sanitizedImage,
      videoUrl: sanitizedVideo,
    },
  };
}

async function findCachedLinkPreview(
  ctx: SitePluginAdminContext,
  targetUrl: string,
): Promise<BoardLinkPreview | null> {
  const snapshot = await readRefSnapshot(ctx);
  const key = canonicalPreviewUrlKey(targetUrl);
  if (!key) return null;
  let best: { preview: BoardLinkPreview; fetchedAt: number } | undefined;
  for (const row of snapshot.linkPreviews) {
    if (row.url !== targetUrl && canonicalPreviewUrlKey(row.url) !== key) {
      continue;
    }
    const candidate = {
      preview: rowToBoardPreview(row),
      fetchedAt: row.fetched_at,
    };
    if (isBetterPreviewCandidate(candidate, best)) {
      best = candidate;
    }
  }
  if (!best) return null;
  if (!best.preview.imageUrl && !best.preview.videoUrl) return null;
  return best.preview;
}

async function handleJsonMutation(
  ctx: SitePluginAdminContext,
  body: Record<string, unknown>,
  fetchFn?: typeof fetch,
): Promise<Response> {
  if (!ctx.orb) {
    return Response.json({ ok: false, error: "Missing orb" }, { status: 500 });
  }
  const intent = String(body.intent ?? "");

  if (intent === "renameBoard") {
    const id = String(body.id ?? body.boardId ?? "").trim();
    const title = String(body.title ?? "").trim();
    if (!id || !title) {
      return Response.json(
        { ok: false, error: "Board id and title are required." },
        { status: 400 },
      );
    }
    const rpc = await ctx.orb.callRpc(ctx.session, "renameBoard", {
      id,
      title,
    });
    return Response.json(
      rpc.ok
        ? { ok: true, result: rpc.result }
        : { ok: false, error: rpc.error ?? "Could not rename board." },
      { status: rpc.ok ? 200 : rpc.status },
    );
  }

  if (intent === "moveNodes") {
    const rpc = await ctx.orb.callRpc(ctx.session, "moveNodes", {
      boardId: String(body.boardId ?? ""),
      updates: Array.isArray(body.moves)
        ? body.moves
        : Array.isArray(body.updates)
          ? body.updates
          : [],
    });
    return Response.json(
      rpc.ok ? { ok: true } : { ok: false, error: rpc.error },
      {
        status: rpc.ok ? 200 : rpc.status,
      },
    );
  }

  if (intent === "upsertNode") {
    const boardId = String(body.boardId ?? "");
    const rpc = await ctx.orb.callRpc(ctx.session, "upsertNode", {
      boardId,
      node: body.node,
    });
    if (!rpc.ok) {
      return Response.json(
        { ok: false, error: rpc.error },
        { status: rpc.status },
      );
    }
    let linkPreview: BoardLinkPreview | null = null;
    const savedNode = rpc.result as { type?: unknown; url?: unknown } | null;
    const rawNode = body.node as { type?: unknown; url?: unknown } | null;
    const candidateUrl =
      typeof savedNode?.url === "string"
        ? savedNode.url
        : typeof rawNode?.url === "string"
          ? rawNode.url
          : "";
    const targetUrl = sanitizeHttpUrl(candidateUrl);
    if (
      body.unfurl !== false &&
      (savedNode?.type === "link" || rawNode?.type === "link") &&
      targetUrl
    ) {
      const forceRefresh = body.refreshPreview === true;
      linkPreview = forceRefresh
        ? null
        : await findCachedLinkPreview(ctx, targetUrl);
      if (!linkPreview) {
        const unfurled = await unfurlAndStoreLinkPreview(
          ctx,
          boardId,
          targetUrl,
          fetchFn,
        );
        if (unfurled.ok) {
          linkPreview = unfurled.preview;
        }
      }
    }
    return Response.json(
      { ok: true, result: rpc.result, ...(linkPreview ? { linkPreview } : {}) },
      { status: 200 },
    );
  }

  if (intent === "refreshLinkPreview") {
    const boardId = String(body.boardId ?? "").trim();
    const rawUrl = String(body.url ?? "").trim();
    if (!boardId || !rawUrl) {
      return Response.json(
        { ok: false, error: "boardId and url are required." },
        { status: 400 },
      );
    }
    const targetUrl = sanitizeHttpUrl(rawUrl);
    if (!targetUrl) {
      return Response.json(
        { ok: false, error: "Could not fetch a preview for that URL." },
        { status: 422 },
      );
    }
    const unfurled = await unfurlAndStoreLinkPreview(
      ctx,
      boardId,
      targetUrl,
      fetchFn,
    );
    if (!unfurled.ok) {
      return Response.json(
        { ok: false, error: unfurled.error },
        { status: unfurled.status },
      );
    }
    if (!unfurled.preview) {
      return Response.json(
        { ok: false, error: "Could not fetch a preview for that URL." },
        { status: 422 },
      );
    }
    return Response.json(
      { ok: true, linkPreview: unfurled.preview },
      { status: 200 },
    );
  }

  if (intent === "deleteNode") {
    const rpc = await ctx.orb.callRpc(ctx.session, "deleteNode", {
      boardId: String(body.boardId ?? ""),
      id: String(body.nodeId ?? body.id ?? ""),
    });
    return Response.json(
      rpc.ok ? { ok: true } : { ok: false, error: rpc.error },
      {
        status: rpc.ok ? 200 : rpc.status,
      },
    );
  }

  if (intent === "upsertEdge") {
    const rpc = await ctx.orb.callRpc(ctx.session, "upsertEdge", {
      boardId: String(body.boardId ?? ""),
      edge: body.edge,
    });
    return Response.json(
      rpc.ok
        ? { ok: true, result: rpc.result }
        : { ok: false, error: rpc.error },
      { status: rpc.ok ? 200 : rpc.status },
    );
  }

  if (intent === "deleteEdge") {
    const rpc = await ctx.orb.callRpc(ctx.session, "deleteEdge", {
      boardId: String(body.boardId ?? ""),
      id: String(body.edgeId ?? body.id ?? ""),
    });
    return Response.json(
      rpc.ok ? { ok: true } : { ok: false, error: rpc.error },
      {
        status: rpc.ok ? 200 : rpc.status,
      },
    );
  }

  return Response.json({ ok: false, error: "Unknown intent" }, { status: 400 });
}

async function handleFormMutation(
  ctx: SitePluginAdminContext,
  basePath?: string,
): Promise<Response> {
  if (!ctx.orb) {
    return Response.json({ ok: false, error: "Missing orb" }, { status: 500 });
  }
  const form = await ctx.request.formData();
  const intent = String(form.get("intent") ?? "");
  const effectiveBasePath = basePath ?? `/${ctx.siteId}/plugins/ref/boards`;
  const baseUrl = `${ctx.url.origin}${effectiveBasePath}`;

  if (intent === "createBoard") {
    const title = String(form.get("title") ?? "").trim() || "Untitled Board";
    const rpc = await ctx.orb.callRpc(ctx.session, "createBoard", { title });
    if (!rpc.ok && (rpc.status === 401 || rpc.status === 403)) {
      return Response.json(
        { ok: false, error: rpc.error ?? "Forbidden" },
        { status: rpc.status },
      );
    }
    const created = rpc.result as { id?: string } | undefined;
    const dest = created?.id
      ? `${baseUrl}?board=${encodeURIComponent(created.id)}`
      : baseUrl;
    return Response.redirect(dest, 303);
  }

  if (intent === "renameBoard") {
    const id = String(form.get("id") ?? "").trim();
    const title = String(form.get("title") ?? "").trim();
    if (id && title) {
      const rpc = await ctx.orb.callRpc(ctx.session, "renameBoard", {
        id,
        title,
      });
      if (!rpc.ok && (rpc.status === 401 || rpc.status === 403)) {
        return Response.json(
          { ok: false, error: rpc.error ?? "Forbidden" },
          { status: rpc.status },
        );
      }
    }
    const dest = id ? `${baseUrl}?board=${encodeURIComponent(id)}` : baseUrl;
    return Response.redirect(dest, 303);
  }

  if (intent === "deleteBoard") {
    const id = String(form.get("id") ?? "");
    if (id) {
      const rpc = await ctx.orb.callRpc(ctx.session, "deleteBoard", { id });
      if (!rpc.ok && (rpc.status === 401 || rpc.status === 403)) {
        return Response.json(
          { ok: false, error: rpc.error ?? "Forbidden" },
          { status: rpc.status },
        );
      }
    }
    return Response.redirect(baseUrl, 303);
  }

  if (intent === "uploadOverview") {
    const file = form.get("file");
    const boardId = String(form.get("boardId") ?? "").trim();
    if (!(file instanceof File) || !boardId || !/^[A-Za-z0-9_-]{1,64}$/.test(boardId)) {
      return Response.json(
        { ok: false, error: "file and valid boardId are required" },
        { status: 400 },
      );
    }
    if (!ctx.uploadSiteAsset) {
      return Response.json(
        { ok: false, error: "Site media upload is not configured" },
        { status: 500 },
      );
    }
    const overviewFile = new File([file], "overview-v2.webp", {
      type: "image/webp",
    });
    const uploaded = await ctx.uploadSiteAsset(overviewFile, `ref/${boardId}`);
    if (!uploaded.ok || !uploaded.asset) {
      return Response.json(
        { ok: false, error: uploaded.error ?? "Overview upload failed" },
        { status: uploaded.status },
      );
    }
    return Response.json({ ok: true, url: uploaded.asset.url });
  }

  if (intent === "uploadImage") {
    const file = form.get("file");
    const boardId = String(form.get("boardId") ?? "").trim();
    if (!(file instanceof File) || !boardId) {
      return Response.json(
        { ok: false, error: "file and boardId are required" },
        { status: 400 },
      );
    }
    if (!ctx.uploadSiteAsset) {
      return Response.json(
        { ok: false, error: "Site media upload is not configured" },
        { status: 500 },
      );
    }
    const uploaded = await ctx.uploadSiteAsset(file, `ref/${boardId}`);
    if (!uploaded.ok || !uploaded.asset) {
      return Response.json(
        { ok: false, error: uploaded.error ?? "Upload failed" },
        { status: uploaded.status },
      );
    }
    const xRaw = Number(form.get("x") ?? 120);
    const yRaw = Number(form.get("y") ?? 120);
    const wRaw = Number(form.get("width") ?? 320);
    const hRaw = Number(form.get("height") ?? 240);
    const x = Number.isFinite(xRaw) ? Math.round(xRaw) : 120;
    const y = Number.isFinite(yRaw) ? Math.round(yRaw) : 120;
    const width = Number.isFinite(wRaw)
      ? Math.max(80, Math.min(1200, Math.round(wRaw)))
      : 320;
    const height = Number.isFinite(hRaw)
      ? Math.max(60, Math.min(1200, Math.round(hRaw)))
      : 240;

    const rpc = await ctx.orb.callRpc(ctx.session, "upsertNode", {
      boardId,
      node: {
        type: "file",
        x,
        y,
        width,
        height,
        file: uploaded.asset.url,
      },
    });
    const created = rpc.result as { id?: string } | undefined;
    if (!rpc.ok || !created?.id) {
      return Response.json(
        { ok: false, error: rpc.error ?? "Failed to save uploaded image." },
        { status: rpc.ok ? 500 : rpc.status },
      );
    }
    return Response.json({
      ok: true,
      node: {
        id: created.id,
        type: "file",
        x,
        y,
        width,
        height,
        file: uploaded.asset.url,
      },
    });
  }

  if (intent === "importCanvasFile") {
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.redirect(baseUrl, 303);
    }
    if (file.size > MAX_CANVAS_IMPORT_BYTES) {
      return Response.redirect(`${baseUrl}?notice=canvas-too-large`, 303);
    }
    let parsedJson: unknown;
    try {
      const rawText = await file.text();
      if (
        new TextEncoder().encode(rawText).byteLength > MAX_CANVAS_IMPORT_BYTES
      ) {
        return Response.redirect(`${baseUrl}?notice=canvas-too-large`, 303);
      }
      parsedJson = JSON.parse(rawText);
    } catch {
      return Response.redirect(`${baseUrl}?notice=invalid-canvas`, 303);
    }
    if (
      !parsedJson ||
      typeof parsedJson !== "object" ||
      Array.isArray(parsedJson)
    ) {
      return Response.redirect(`${baseUrl}?notice=invalid-canvas`, 303);
    }
    const parsed = parseJsonCanvas(parsedJson);
    const title =
      String(form.get("title") ?? "").trim() ||
      file.name.replace(/\.canvas$|\.json$/i, "") ||
      "Imported Canvas";
    const rpc = await ctx.orb.callRpc(ctx.session, "importCanvas", {
      title,
      canvas: parsed,
      replace: true,
    });
    if (!rpc.ok) {
      if (rpc.status === 401 || rpc.status === 403) {
        return Response.json(
          { ok: false, error: rpc.error ?? "Forbidden" },
          { status: rpc.status },
        );
      }
      return Response.redirect(`${baseUrl}?notice=invalid-canvas`, 303);
    }
    const result = rpc.result as { boardId?: string } | undefined;
    const dest = result?.boardId
      ? `${baseUrl}?board=${encodeURIComponent(result.boardId)}`
      : baseUrl;
    return Response.redirect(dest, 303);
  }

  return Response.redirect(baseUrl, 303);
}

export async function handleRefPluginAction(
  ctx: SitePluginAdminContext,
  fetchFn?: typeof fetch,
  basePath?: string,
): Promise<Response> {
  const contentType = ctx.request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await ctx.request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return handleJsonMutation(ctx, body, fetchFn);
  }
  return handleFormMutation(ctx, basePath);
}

export async function buildRefBoardView(
  ctx: SitePluginAdminContext,
  basePath?: string,
): Promise<
  | { readonly downloadResponse: Response }
  | { readonly initialState: RefInitialState }
> {
  const snapshot = await readRefSnapshot(ctx);
  const requestedBoard = ctx.url.searchParams.get("board");
  const activeBoard =
    snapshot.boards.find((b) => b.id === requestedBoard) ??
    snapshot.boards[0] ??
    null;

  if (activeBoard && ctx.url.searchParams.get("download") === "canvas") {
    const { canvas } = buildBoardCanvas(snapshot, activeBoard.id, ctx.siteId);
    const slug =
      activeBoard.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || activeBoard.id;
    return {
      downloadResponse: new Response(JSON.stringify(canvas, null, 2) + "\n", {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": new ContentDisposition({
            type: "attachment",
            filename: `${slug}.canvas`,
          }).toString(),
          "Cache-Control": "no-store",
        },
      }),
    };
  }

  const effectiveBasePath = basePath ?? `/${ctx.siteId}/plugins/ref/boards`;
  const countByBoard = new Map<string, number>();
  for (const n of snapshot.nodes) {
    countByBoard.set(n.board_id, (countByBoard.get(n.board_id) ?? 0) + 1);
  }

  const activeData = activeBoard
    ? buildBoardCanvas(snapshot, activeBoard.id, ctx.siteId)
    : null;

  const noticeCode = ctx.url.searchParams.get("notice");
  const initialNotice =
    noticeCode === "invalid-canvas"
      ? {
          kind: "error" as const,
          message: "Could not import file — invalid JSON Canvas format.",
        }
      : noticeCode === "canvas-too-large"
        ? {
            kind: "error" as const,
            message: "Could not import file — canvas exceeds 2 MiB limit.",
          }
        : undefined;

  return {
    initialState: {
      basePath: effectiveBasePath,
      boards: snapshot.boards.map((b) => ({
        id: b.id,
        title: b.title,
        itemCount: countByBoard.get(b.id) ?? 0,
      })),
      activeBoard:
        activeBoard && activeData
          ? {
              id: activeBoard.id,
              title: activeBoard.title,
              canvas: activeData.canvas,
              linkPreviews: activeData.linkPreviews,
            }
          : null,
      ...(initialNotice ? { initialNotice } : {}),
    },
  };
}

export const refPlugin = defineSitePlugin({
  id: "ref",
  name: "Ref",
  description: "Visual reference boards backed by JSON Canvas 1.0.",
  defaultSites: ["jack"],
  orb: RefOrb as unknown as SitePluginDefinition["orb"],
  cms: {
    tabs: [
      {
        id: "boards",
        label: "Ref",
        slot: "full",
        handleAction(ctx: SitePluginAdminContext) {
          return handleRefPluginAction(ctx);
        },
        async render(ctx: SitePluginAdminContext) {
          const view = await buildRefBoardView(ctx);
          if ("downloadResponse" in view) {
            return view.downloadResponse;
          }

          return renderHtml(
            <>
              <div id="ref-app-root" mix={refAppMountStyles}>
                <RefBoardApp {...view.initialState} />
              </div>
              <JsonScript id="ref-state" data={view.initialState} />
              <script type="module" src="/assets/ref-canvas-client.js" />
            </>,
          );
        },
      },
    ],
  },
});
