import { unsafeHTML } from "remix/component";
import {
  defineSitePlugin,
  type SitePluginAdminContext,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { renderHtml } from "../../views/html.ts";
import { parseJsonCanvas, serializeBoardToJsonCanvas } from "./json-canvas.ts";
import { parseLegacyRefArchive } from "./legacy-import.ts";
import {
  RefOrb,
  type RefBoardRow,
  type RefEdgeRow,
  type RefLinkPreviewRow,
  type RefNodeRow,
} from "./orb.ts";

function safeSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "board"
  );
}

function escapeScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

async function handleJsonAction(
  ctx: SitePluginAdminContext,
): Promise<Response> {
  if (!ctx.orb) return Response.json({ error: "Missing orb" }, { status: 500 });
  const body = (await ctx.request.json()) as Record<string, unknown>;
  const intent = String(body.intent ?? "");

  if (intent === "createBoard") {
    const rpc = await ctx.orb.callRpc(ctx.session, "createBoard", {
      title: String(body.title ?? "Untitled Board"),
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "renameBoard") {
    const rpc = await ctx.orb.callRpc(ctx.session, "renameBoard", {
      id: String(body.id ?? ""),
      title: String(body.title ?? ""),
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "deleteBoard") {
    const rpc = await ctx.orb.callRpc(ctx.session, "deleteBoard", {
      id: String(body.id ?? ""),
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "upsertNode") {
    const rpc = await ctx.orb.callRpc(ctx.session, "upsertNode", {
      boardId: String(body.boardId ?? ""),
      node: body.node as Record<string, unknown>,
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "moveNodes") {
    const rpc = await ctx.orb.callRpc(ctx.session, "moveNodes", {
      boardId: String(body.boardId ?? ""),
      updates: body.updates as Array<Record<string, unknown>>,
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "deleteNode") {
    const rpc = await ctx.orb.callRpc(ctx.session, "deleteNode", {
      boardId: String(body.boardId ?? ""),
      id: String(body.id ?? ""),
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "upsertEdge") {
    const rpc = await ctx.orb.callRpc(ctx.session, "upsertEdge", {
      boardId: String(body.boardId ?? ""),
      edge: body.edge as Record<string, unknown>,
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "deleteEdge") {
    const rpc = await ctx.orb.callRpc(ctx.session, "deleteEdge", {
      boardId: String(body.boardId ?? ""),
      id: String(body.id ?? ""),
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }
  if (intent === "importCanvas") {
    const canvas = parseJsonCanvas(body.canvas);
    const rpc = await ctx.orb.callRpc(ctx.session, "importCanvas", {
      boardId: typeof body.boardId === "string" ? body.boardId : undefined,
      title: String(body.title ?? "Imported Canvas"),
      canvas,
      replace: body.replace !== false,
    });
    return Response.json(rpc, { status: rpc.ok ? 200 : rpc.status });
  }

  return Response.json(
    { ok: false, error: `Unknown intent: ${intent}` },
    { status: 400 },
  );
}

async function handleMultipartAction(
  ctx: SitePluginAdminContext,
): Promise<Response> {
  if (!ctx.orb) return Response.json({ error: "Missing orb" }, { status: 500 });
  const form = await ctx.request.formData();
  const intent = String(form.get("intent") ?? "");
  const baseUrl = `${ctx.url.origin}/${ctx.siteId}/plugins/ref/boards`;

  if (intent === "createBoard") {
    const title = String(form.get("title") ?? "").trim() || "Untitled Board";
    const rpc = await ctx.orb.callRpc(ctx.session, "createBoard", { title });
    const created = rpc.result as { id?: string } | undefined;
    const dest = created?.id
      ? `${baseUrl}?board=${encodeURIComponent(created.id)}`
      : baseUrl;
    return Response.redirect(dest, 303);
  }

  if (intent === "deleteBoard") {
    const id = String(form.get("id") ?? "");
    if (id) {
      await ctx.orb.callRpc(ctx.session, "deleteBoard", { id });
    }
    return Response.redirect(baseUrl, 303);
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
    const x = Number(form.get("x") ?? 120);
    const y = Number(form.get("y") ?? 120);
    const width = Number(form.get("width") ?? 320);
    const height = Number(form.get("height") ?? 240);
    const rpc = await ctx.orb.callRpc(ctx.session, "upsertNode", {
      boardId,
      node: {
        type: "file",
        x: Number.isFinite(x) ? x : 120,
        y: Number.isFinite(y) ? y : 120,
        width: Number.isFinite(width) ? width : 320,
        height: Number.isFinite(height) ? height : 240,
        file: uploaded.asset.url,
      },
    });
    return Response.json(
      { ok: rpc.ok, node: rpc.result, asset: uploaded.asset, error: rpc.error },
      { status: rpc.ok ? 200 : rpc.status },
    );
  }

  if (intent === "importCanvasFile") {
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.redirect(baseUrl, 303);
    }
    const rawText = await file.text();
    const parsed = parseJsonCanvas(JSON.parse(rawText));
    const title =
      String(form.get("title") ?? "").trim() ||
      file.name.replace(/\.canvas$|\.json$/i, "") ||
      "Imported Canvas";
    const rpc = await ctx.orb.callRpc(ctx.session, "importCanvas", {
      title,
      canvas: parsed,
      replace: true,
    });
    const result = rpc.result as { boardId?: string } | undefined;
    const dest = result?.boardId
      ? `${baseUrl}?board=${encodeURIComponent(result.boardId)}`
      : baseUrl;
    return Response.redirect(dest, 303);
  }

  if (intent === "importLegacyArchive") {
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.json(
        { ok: false, error: "Expected a .tar legacy Ref archive" },
        { status: 400 },
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const boards = await parseLegacyRefArchive(bytes);
    let lastBoardId: string | undefined;
    let uploadedAssets = 0;

    for (const board of boards) {
      const uploadedUrlByPlaceholder = new Map<string, string>();
      if (ctx.uploadSiteAsset) {
        for (const asset of board.assets) {
          const blobBytes = new Uint8Array(asset.bytes);
          const f = new File([blobBytes], asset.filename, {
            type: asset.contentType,
          });
          const up = await ctx.uploadSiteAsset(f, asset.targetFolder);
          if (up.ok && up.asset?.url) {
            uploadedAssets++;
            uploadedUrlByPlaceholder.set(asset.placeholderUrl, up.asset.url);
          }
        }
      }
      const rewrittenCanvas = {
        ...board.canvas,
        nodes: board.canvas.nodes.map((node) =>
          node.type === "file"
            ? {
                ...node,
                file: uploadedUrlByPlaceholder.get(node.file) ?? node.file,
              }
            : node,
        ),
      };
      const rewrittenPreviews = board.linkPreviews.map((lp) => ({
        ...lp,
        imageUrl: lp.imageUrl
          ? (uploadedUrlByPlaceholder.get(lp.imageUrl) ?? lp.imageUrl)
          : null,
      }));
      const rpc = await ctx.orb.callRpc(ctx.session, "importCanvas", {
        boardId: board.id,
        title: board.title,
        canvas: rewrittenCanvas,
        linkPreviews: rewrittenPreviews,
        replace: true,
      });
      if (rpc.ok) lastBoardId = board.id;
    }

    const acceptsJson = (ctx.request.headers.get("Accept") ?? "").includes(
      "application/json",
    );
    if (acceptsJson) {
      return Response.json({
        ok: true,
        boardsImported: boards.length,
        uploadedAssets,
        boardId: lastBoardId,
      });
    }
    const dest = lastBoardId
      ? `${baseUrl}?board=${encodeURIComponent(lastBoardId)}`
      : baseUrl;
    return Response.redirect(dest, 303);
  }

  return Response.redirect(baseUrl, 303);
}

const REF_WORKSPACE_CSS = `
.ref-shell {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  height: calc(100vh - 52px);
  min-height: 540px;
  background: var(--hui-canvas, #f5f3f0);
  color: var(--hui-ink, #1d1b19);
  font-family: var(--hui-font-ui, Inter, system-ui, sans-serif);
}
.ref-sidebar {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--hui-border, #e7e4df);
  background: var(--hui-surface, #fbfaf8);
  min-height: 0;
}
.ref-sidebar-head {
  padding: 0.75rem 0.85rem;
  border-bottom: 1px solid var(--hui-border, #e7e4df);
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}
.ref-sidebar-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--hui-muted, #6c665f);
}
.ref-new-form {
  display: flex;
  gap: 0.35rem;
}
.ref-input {
  flex: 1;
  min-width: 0;
  padding: 0.36rem 0.55rem;
  border-radius: 5px;
  border: 1px solid var(--hui-control-border, #d5d0c8);
  background: #fff;
  font-size: 0.82rem;
  color: var(--hui-ink, #1d1b19);
}
.ref-btn {
  appearance: none;
  border: 1px solid var(--hui-control-border, #d5d0c8);
  background: #fff;
  color: var(--hui-ink, #1d1b19);
  border-radius: 5px;
  padding: 0.34rem 0.62rem;
  font-size: 0.78rem;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  white-space: nowrap;
}
.ref-btn:hover { background: var(--hui-hover-surface, #f1eee9); }
.ref-btn-primary {
  background: var(--hui-ink, #1d1b19);
  border-color: var(--hui-ink, #1d1b19);
  color: #fff;
}
.ref-btn-primary:hover { opacity: 0.9; background: var(--hui-ink, #1d1b19); }
.ref-btn-active {
  background: var(--hui-ink, #1d1b19);
  border-color: var(--hui-ink, #1d1b19);
  color: #fff;
}
.ref-board-list {
  flex: 1;
  overflow-y: auto;
  padding: 0.45rem;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.ref-board-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.45rem 0.6rem;
  border-radius: 5px;
  text-decoration: none;
  color: var(--hui-ink, #1d1b19);
  font-size: 0.84rem;
}
.ref-board-link:hover { background: var(--hui-hover-surface, #f1eee9); }
.ref-board-link[data-active="true"] {
  background: var(--hui-selected-surface, #f0ede8);
  font-weight: 600;
}
.ref-board-count {
  font-size: 0.72rem;
  color: var(--hui-muted, #6c665f);
  font-variant-numeric: tabular-nums;
}
.ref-sidebar-foot {
  border-top: 1px solid var(--hui-border, #e7e4df);
  padding: 0.65rem 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.ref-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  position: relative;
}
.ref-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.55rem 0.9rem;
  border-bottom: 1px solid var(--hui-border, #e7e4df);
  background: var(--hui-surface, #fbfaf8);
  flex-wrap: wrap;
}
.ref-toolbar-group {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}
.ref-viewport {
  flex: 1;
  position: relative;
  overflow: hidden;
  cursor: grab;
  background-color: var(--hui-canvas, #f5f3f0);
  background-image: radial-gradient(rgba(29, 27, 25, 0.14) 1px, transparent 1px);
  background-size: 24px 24px;
  user-select: none;
}
.ref-viewport[data-panning="true"] { cursor: grabbing; }
.ref-viewport[data-connect="true"] { cursor: crosshair; }
.ref-stage {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  width: 0;
  height: 0;
}
.ref-edges-svg {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none;
}
.ref-edge-path {
  fill: none;
  stroke: rgba(29, 27, 25, 0.45);
  stroke-width: 2;
  pointer-events: stroke;
  cursor: pointer;
}
.ref-edge-path:hover { stroke: #d64545; stroke-width: 3; }
.ref-node {
  position: absolute;
  box-sizing: border-box;
  border-radius: 7px;
  border: 1px solid var(--hui-control-border, #d5d0c8);
  background: #fff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  cursor: move;
}
.ref-node[data-type="group"] {
  background: rgba(251, 250, 248, 0.55);
  border-style: dashed;
  box-shadow: none;
}
.ref-node[data-selected="true"] {
  outline: 2px solid var(--hui-ink, #1d1b19);
  outline-offset: 1px;
}
.ref-node[data-connect-source="true"] {
  outline: 2px solid #2b8a9e;
  outline-offset: 2px;
}
.ref-node-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
  padding: 0.25rem 0.45rem;
  font-size: 0.72rem;
  color: var(--hui-muted, #6c665f);
  border-bottom: 1px solid var(--hui-border, #e7e4df);
  background: var(--hui-surface, #fbfaf8);
}
.ref-node-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0.55rem 0.65rem;
  font-size: 0.84rem;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}
.ref-node-media {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  overflow: hidden;
}
.ref-node-media img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}
.ref-node-link {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.6rem 0.7rem;
  text-decoration: none;
  color: inherit;
  height: 100%;
  overflow: auto;
}
.ref-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
  background: linear-gradient(135deg, transparent 50%, rgba(29,27,25,0.28) 50%);
}
.ref-status {
  position: absolute;
  right: 0.85rem;
  bottom: 0.75rem;
  padding: 0.28rem 0.55rem;
  border-radius: 5px;
  background: rgba(251, 250, 248, 0.92);
  border: 1px solid var(--hui-border, #e7e4df);
  font-size: 0.74rem;
  color: var(--hui-muted, #6c665f);
  pointer-events: none;
}
.ref-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  color: var(--hui-muted, #6c665f);
  padding: 2rem;
  text-align: center;
}
@media (max-width: 720px) {
  .ref-shell { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
  .ref-sidebar { max-height: 220px; border-right: none; border-bottom: 1px solid var(--hui-border, #e7e4df); }
}
`;

export const refPlugin = defineSitePlugin({
  id: "ref",
  name: "Ref (JSON Canvas)",
  description:
    "Visual reference boards backed by open JSON Canvas 1.0 (.canvas) with R2 media and legacy Ref archive import.",
  defaultSites: ["jack"],
  orb: RefOrb as unknown as SitePluginDefinition["orb"],
  cms: {
    tabs: [
      {
        id: "boards",
        label: "Ref",
        slot: "full",
        async badge({ orb }) {
          if (!orb) return null;
          const views = await orb.readViews();
          const boards = (views.boards as RefBoardRow[]) ?? [];
          return boards.length > 0 ? boards.length : null;
        },
        async render(ctx) {
          const views = (await ctx.orb?.readViews()) ?? {};
          const boards = (views.boards as RefBoardRow[]) ?? [];
          const allNodes = (views.nodes as RefNodeRow[]) ?? [];
          const allEdges = (views.edges as RefEdgeRow[]) ?? [];
          const linkPreviews =
            (views.linkPreviews as RefLinkPreviewRow[]) ?? [];

          const requestedBoardId = ctx.url.searchParams.get("board")?.trim();
          const activeBoard =
            (requestedBoardId
              ? boards.find((b) => b.id === requestedBoardId)
              : undefined) ?? boards[0];

          const boardNodes = activeBoard
            ? allNodes.filter((n) => n.board_id === activeBoard.id)
            : [];
          const boardEdges = activeBoard
            ? allEdges.filter((e) => e.board_id === activeBoard.id)
            : [];

          if (
            activeBoard &&
            ctx.url.searchParams.get("download") === "canvas"
          ) {
            const doc = serializeBoardToJsonCanvas(boardNodes, boardEdges);
            const filename = `${safeSlug(activeBoard.title)}.canvas`;
            return new Response(JSON.stringify(doc, null, 2) + "\n", {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Disposition": `attachment; filename="${filename}"`,
              },
            });
          }

          const nodeCountByBoard = new Map<string, number>();
          for (const n of allNodes) {
            nodeCountByBoard.set(
              n.board_id,
              (nodeCountByBoard.get(n.board_id) ?? 0) + 1,
            );
          }

          const actionBase = `/${ctx.siteId}/plugins/ref/boards`;
          const bootstrap = {
            actionBase,
            sitePublicOrigin: ctx.sitePublicOrigin,
            board: activeBoard ?? null,
            nodes: boardNodes,
            edges: boardEdges,
            linkPreviews,
          };

          return renderHtml(
            <>
              <style>{REF_WORKSPACE_CSS}</style>
              <div class="ref-shell" data-ref-root="1">
                <aside class="ref-sidebar">
                  <div class="ref-sidebar-head">
                    <div class="ref-sidebar-title">
                      <span>Ref Boards</span>
                      <span>{boards.length}</span>
                    </div>
                    <form
                      method="post"
                      action={actionBase}
                      class="ref-new-form"
                    >
                      <input type="hidden" name="intent" value="createBoard" />
                      <input
                        class="ref-input"
                        name="title"
                        required
                        placeholder="New board title..."
                        aria-label="New board title"
                      />
                      <button type="submit" class="ref-btn ref-btn-primary">
                        + New
                      </button>
                    </form>
                  </div>

                  <nav class="ref-board-list" aria-label="Reference boards">
                    {boards.length === 0 ? (
                      <div style="padding:0.65rem;font-size:0.8rem;color:var(--hui-muted)">
                        No boards yet. Create one above or import a .canvas /
                        legacy Ref .tar archive.
                      </div>
                    ) : (
                      boards.map((board) => (
                        <a
                          key={board.id}
                          href={`${actionBase}?board=${encodeURIComponent(board.id)}`}
                          class="ref-board-link"
                          data-active={
                            board.id === activeBoard?.id ? "true" : undefined
                          }
                        >
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                            {board.title}
                          </span>
                          <span class="ref-board-count">
                            {nodeCountByBoard.get(board.id) ?? 0}
                          </span>
                        </a>
                      ))
                    )}
                  </nav>

                  <div class="ref-sidebar-foot">
                    <form
                      method="post"
                      action={actionBase}
                      encType="multipart/form-data"
                      style="display:flex;flex-direction:column;gap:0.3rem"
                    >
                      <input
                        type="hidden"
                        name="intent"
                        value="importCanvasFile"
                      />
                      <label class="ref-btn" style="justify-content:center">
                        <span>Import .canvas</span>
                        <input
                          type="file"
                          name="file"
                          accept=".canvas,.json,application/json"
                          style="display:none"
                          data-ref-auto-submit="1"
                        />
                      </label>
                    </form>
                    <form
                      method="post"
                      action={actionBase}
                      encType="multipart/form-data"
                      style="display:flex;flex-direction:column;gap:0.3rem"
                    >
                      <input
                        type="hidden"
                        name="intent"
                        value="importLegacyArchive"
                      />
                      <label class="ref-btn" style="justify-content:center">
                        <span>Port legacy Ref .tar</span>
                        <input
                          type="file"
                          name="file"
                          accept=".tar,application/x-tar"
                          style="display:none"
                          data-ref-auto-submit="1"
                        />
                      </label>
                    </form>
                  </div>
                </aside>

                <section class="ref-main">
                  {activeBoard ? (
                    <>
                      <div class="ref-toolbar">
                        <div class="ref-toolbar-group">
                          <strong
                            style="font-size:0.92rem;margin-right:0.35rem"
                            data-ref-board-title="1"
                          >
                            {activeBoard.title}
                          </strong>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-add="text"
                          >
                            + Note
                          </button>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-add="link"
                          >
                            + Link
                          </button>
                          <label class="ref-btn">
                            <span>+ Image</span>
                            <input
                              type="file"
                              accept="image/*"
                              style="display:none"
                              data-ref-upload-image="1"
                            />
                          </label>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-add="group"
                          >
                            + Group
                          </button>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-toggle-connect="1"
                          >
                            Connect
                          </button>
                        </div>

                        <div class="ref-toolbar-group">
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-zoom="out"
                            aria-label="Zoom out"
                          >
                            -
                          </button>
                          <span
                            style="font-size:0.76rem;min-width:2.8rem;text-align:center;color:var(--hui-muted)"
                            data-ref-zoom-label="1"
                          >
                            100%
                          </span>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-zoom="in"
                            aria-label="Zoom in"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            class="ref-btn"
                            data-ref-zoom="fit"
                          >
                            Fit
                          </button>
                          <a
                            class="ref-btn"
                            href={`${actionBase}?board=${encodeURIComponent(activeBoard.id)}&download=canvas`}
                            data-rmx-document
                          >
                            Export .canvas
                          </a>
                          <form
                            method="post"
                            action={actionBase}
                            style="margin:0;display:inline"
                          >
                            <input
                              type="hidden"
                              name="intent"
                              value="deleteBoard"
                            />
                            <input
                              type="hidden"
                              name="id"
                              value={activeBoard.id}
                            />
                            <button
                              type="submit"
                              class="ref-btn"
                              data-ref-delete-board="1"
                            >
                              Delete
                            </button>
                          </form>
                        </div>
                      </div>

                      <div class="ref-viewport" data-ref-viewport="1">
                        <div class="ref-stage" data-ref-stage="1">
                          <svg class="ref-edges-svg" data-ref-edges="1">
                            <defs>
                              <marker
                                id="ref-arrow"
                                viewBox="0 0 10 10"
                                refX="8"
                                refY="5"
                                markerWidth="6"
                                markerHeight="6"
                                orient="auto-start-reverse"
                              >
                                <path
                                  d="M 0 1 L 10 5 L 0 9 z"
                                  fill="rgba(29, 27, 25, 0.55)"
                                />
                              </marker>
                            </defs>
                          </svg>
                          <div data-ref-nodes="1" />
                        </div>
                        <div class="ref-status" data-ref-status="1">
                          JSON Canvas 1.0 · Drag to pan · Drop images or paste
                          links
                        </div>
                      </div>
                    </>
                  ) : (
                    <div class="ref-empty">
                      <strong style="font-size:1rem;color:var(--hui-ink)">
                        Ref (JSON Canvas 1.0)
                      </strong>
                      <p style="max-width:28rem;margin:0;font-size:0.86rem">
                        Create your first board on the left, import any Obsidian
                        .canvas file, or port an existing legacy Ref .tar
                        archive.
                      </p>
                    </div>
                  )}
                </section>
              </div>
              <script
                id="ref-canvas-bootstrap"
                type="application/json"
                innerHTML={unsafeHTML(escapeScriptJson(bootstrap))}
              />
              <script type="module" src="/assets/ref-canvas-client.js" />
            </>,
          );
        },
        async handleAction(ctx) {
          const contentType = ctx.request.headers.get("Content-Type") ?? "";
          if (contentType.includes("application/json")) {
            return handleJsonAction(ctx);
          }
          return handleMultipartAction(ctx);
        },
      },
    ],
  },
});
