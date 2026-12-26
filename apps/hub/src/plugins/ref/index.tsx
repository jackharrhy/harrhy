import { css, unsafeHTML } from "remix/component";
import { BoardCanvas } from "@harrhy/canvas/canvas";
import {
  parseJsonCanvas,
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

interface RefBoardSnapshot {
  boards: RefBoardRow[];
  nodes: RefNodeRow[];
  edges: RefEdgeRow[];
  linkPreviews: RefLinkPreviewRow[];
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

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

function buildBoardCanvas(
  snapshot: RefBoardSnapshot,
  boardId: string,
): {
  canvas: JsonCanvasDocument;
  linkPreviews: Record<string, BoardLinkPreview>;
} {
  const boardNodes = snapshot.nodes.filter((n) => n.board_id === boardId);
  const boardEdges = snapshot.edges.filter((e) => e.board_id === boardId);
  const canvas = serializeBoardToJsonCanvas(boardNodes, boardEdges);
  const linkPreviews: Record<string, BoardLinkPreview> = {};
  for (const row of snapshot.linkPreviews) {
    linkPreviews[row.url] = {
      url: row.url,
      title: row.title,
      description: row.description,
      imageUrl: row.image_url,
      videoUrl: row.video_url,
      siteName: row.site_name,
    };
  }
  return { canvas, linkPreviews };
}

async function handleJsonMutation(
  ctx: SitePluginAdminContext,
  body: Record<string, unknown>,
): Promise<Response> {
  if (!ctx.orb) return Response.json({ error: "Missing orb" }, { status: 500 });
  const intent = String(body.intent ?? "");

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
    const rawNode = body.node as { type?: unknown; url?: unknown } | null;
    if (
      rawNode?.type === "link" &&
      typeof rawNode.url === "string" &&
      rawNode.url.trim()
    ) {
      const targetUrl = rawNode.url.trim();
      const fetched = await previewLink(targetUrl);
      if (fetched) {
        const cached = await cacheLinkPreviewImage(
          fetched,
          boardId,
          ctx.uploadSiteAsset,
        );
        await ctx.orb.callRpc(ctx.session, "upsertLinkPreview", {
          url: targetUrl,
          title: cached.title || targetUrl,
          description: cached.description ?? "",
          imageUrl: cached.imageUrl ?? null,
          videoUrl: cached.videoUrl ?? null,
          siteName: cached.siteName ?? "",
        });
        linkPreview = { ...cached, url: targetUrl };
      }
    }
    return Response.json(
      { ok: true, result: rpc.result, ...(linkPreview ? { linkPreview } : {}) },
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
    const created = rpc.result as { id?: string } | undefined;
    return Response.json({
      ok: rpc.ok,
      node: created?.id
        ? {
            id: created.id,
            type: "file",
            x: Number.isFinite(x) ? x : 120,
            y: Number.isFinite(y) ? y : 120,
            width: Number.isFinite(width) ? width : 320,
            height: Number.isFinite(height) ? height : 240,
            file: uploaded.asset.url,
          }
        : undefined,
    });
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

  return Response.redirect(baseUrl, 303);
}

const refShellStyles = css({
  display: "grid",
  gridTemplateColumns: "232px minmax(0, 1fr)",
  height: "calc(100dvh - 48px)",
  minHeight: "540px",
  position: "relative",
  overflow: "hidden",
  background: "var(--hui-canvas, #f4f2ee)",
  color: "var(--hui-ink, #1d1b19)",
  fontFamily: "var(--hui-font-ui, Inter, system-ui, sans-serif)",
  "& .ref-drawer-backdrop": {
    display: "none",
  },
  "& .ref-mobile-only": {
    display: "none",
  },
  "& .ref-sidebar": {
    display: "flex",
    flexDirection: "column",
    borderRight: "1px solid var(--hui-border, #e7e4df)",
    background: "var(--hui-surface, #fbfaf8)",
    minHeight: 0,
  },
  "@media (max-width: 820px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    minHeight: 0,
    height: "calc(100dvh - 44px)",
    "& .ref-mobile-only": {
      display: "inline-flex",
    },
    "& .ref-desktop-only": {
      display: "none",
    },
    "& .ref-drawer-backdrop": {
      position: "fixed",
      inset: 0,
      background: "rgba(20, 18, 15, 0.42)",
      zIndex: 55,
      opacity: 0,
      pointerEvents: "none",
      transition: "opacity 160ms ease",
      display: "block",
    },
    "&[data-drawer-open='1'] .ref-drawer-backdrop": {
      opacity: 1,
      pointerEvents: "auto",
    },
    "& .ref-sidebar": {
      position: "fixed",
      top: 0,
      left: 0,
      bottom: 0,
      width: "min(84vw, 300px)",
      zIndex: 60,
      boxShadow: "0 12px 36px rgba(20, 18, 15, 0.24)",
      transform: "translateX(-100%)",
      transition: "transform 180ms ease",
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
    },
    "&[data-drawer-open='1'] .ref-sidebar": {
      transform: "translateX(0)",
    },
    "& .ref-input": {
      fontSize: "16px",
      padding: "8px 10px",
    },
    "& .ref-board-item": {
      padding: "11px 12px",
      fontSize: "14px",
    },
    "& .ref-toolbar": {
      flexWrap: "nowrap",
      padding: "6px 10px",
      gap: "6px",
    },
    "& .ref-toolbar-group": {
      flexWrap: "nowrap",
      minWidth: 0,
    },
    "& .ref-toolbar-title-group": {
      flex: "1 1 auto",
      minWidth: 0,
      overflow: "hidden",
    },
    "& .ref-board-title": {
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      margin: 0,
      fontSize: "13.5px",
    },
    "& .ref-add-tools": {
      position: "fixed",
      left: "10px",
      right: "10px",
      bottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
      zIndex: 25,
      padding: "6px",
      borderRadius: "14px",
      background: "rgba(251, 250, 248, 0.96)",
      backdropFilter: "blur(10px)",
      border: "1px solid var(--hui-border, #dedad3)",
      boxShadow: "0 8px 28px rgba(20, 18, 15, 0.18)",
      gap: "6px",
    },
    "& .ref-add-form": {
      width: "100%",
    },
    "& .ref-add-tools .ref-btn": {
      minHeight: "40px",
      padding: "7px 12px",
      fontSize: "13.5px",
      flexShrink: 0,
    },
    "& .ref-add-input": {
      fontSize: "16px",
      minHeight: "40px",
      padding: "8px 10px",
    },
    "& .ref-btn": {
      minHeight: "34px",
      padding: "6px 10px",
    },
  },
  "& .ref-add-form": {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    flex: "1 1 280px",
    minWidth: 0,
  },
  "& .ref-add-input": {
    flex: "1 1 auto",
    minWidth: "140px",
    padding: "5px 10px",
    borderRadius: "6px",
    border: "1px solid var(--hui-control-border, #d5d0c8)",
    background: "#fff",
    fontSize: "12.5px",
    color: "inherit",
    boxSizing: "border-box",
  },
  "& .ref-add-input:focus": {
    outline: "2px solid var(--hui-accent, #4b7862)",
    outlineOffset: "-1px",
  },
  "& .ref-sidebar-head": {
    padding: "12px 14px",
    borderBottom: "1px solid var(--hui-border, #e7e4df)",
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  "& .ref-sidebar-title": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: "11px",
    fontWeight: 600,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "var(--hui-muted, #6b665f)",
  },
  "& .ref-create-form": {
    display: "flex",
    gap: "6px",
  },
  "& .ref-input": {
    flex: "1 1 auto",
    minWidth: 0,
    padding: "6px 9px",
    borderRadius: "6px",
    border: "1px solid var(--hui-control-border, #d5d0c8)",
    background: "#fff",
    fontSize: "12.5px",
    color: "inherit",
  },
  "& .ref-btn": {
    appearance: "none",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "5px",
    padding: "5px 10px",
    borderRadius: "6px",
    border: "1px solid var(--hui-control-border, #d5d0c8)",
    background: "#fff",
    color: "inherit",
    fontSize: "12.5px",
    fontWeight: 500,
    cursor: "pointer",
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  "& .ref-btn:hover": {
    background: "#f2efe9",
  },
  "& .ref-btn-primary": {
    background: "#1d1b19",
    color: "#fff",
    borderColor: "#1d1b19",
  },
  "& .ref-btn-primary:hover": {
    background: "#35312c",
  },
  "& .ref-btn[data-active='1']": {
    background: "var(--hui-accent, #4b7862)",
    color: "#fff",
    borderColor: "var(--hui-accent, #4b7862)",
  },
  "& .ref-board-list": {
    flex: "1 1 auto",
    overflowY: "auto",
    padding: "8px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  "& .ref-board-item": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    padding: "7px 10px",
    borderRadius: "6px",
    textDecoration: "none",
    color: "inherit",
    fontSize: "13px",
  },
  "& .ref-board-item:hover": {
    background: "rgba(29, 27, 25, 0.05)",
  },
  "& .ref-board-item[data-active='1']": {
    background: "rgba(29, 27, 25, 0.08)",
    fontWeight: 600,
  },
  "& .ref-board-name": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& .ref-board-count": {
    fontSize: "11px",
    color: "var(--hui-muted, #6b665f)",
    flexShrink: 0,
  },
  "& .ref-main": {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    position: "relative",
  },
  "& .ref-toolbar": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    padding: "8px 14px",
    borderBottom: "1px solid var(--hui-border, #e7e4df)",
    background: "var(--hui-surface, #fbfaf8)",
    flexWrap: "wrap",
  },
  "& .ref-toolbar-group": {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    flexWrap: "wrap",
  },
  "& .ref-board-title": {
    fontSize: "13.5px",
    fontWeight: 600,
    margin: "0 6px 0 0",
  },
  "& .ref-zoom-label": {
    fontSize: "12px",
    color: "var(--hui-muted, #6b665f)",
    minWidth: "40px",
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  "& .ref-menu": {
    position: "relative",
  },
  "& .ref-menu summary": {
    listStyle: "none",
  },
  "& .ref-menu summary::-webkit-details-marker": {
    display: "none",
  },
  "& .ref-menu-panel": {
    position: "absolute",
    right: 0,
    top: "calc(100% + 6px)",
    minWidth: "172px",
    padding: "5px",
    background: "#fff",
    border: "1px solid var(--hui-border, #dedad3)",
    borderRadius: "8px",
    boxShadow: "0 10px 28px rgba(20, 18, 15, 0.12)",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    zIndex: 40,
  },
  "& .ref-menu-item": {
    appearance: "none",
    display: "flex",
    alignItems: "center",
    width: "100%",
    padding: "7px 10px",
    border: "none",
    borderRadius: "6px",
    background: "transparent",
    color: "#1d1b19",
    fontSize: "12.5px",
    textAlign: "left",
    textDecoration: "none",
    cursor: "pointer",
    boxSizing: "border-box",
  },
  "& .ref-menu-item:hover": {
    background: "#f4f2ee",
  },
  "& .ref-menu-danger": {
    color: "#b42318",
  },
  "& .ref-menu-danger:hover": {
    background: "rgba(180, 35, 24, 0.08)",
  },
  "& .ref-empty": {
    flex: "1 1 auto",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "8px",
    padding: "32px",
    textAlign: "center",
    color: "var(--hui-muted, #6b665f)",
  },
});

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
        async handleAction(ctx: SitePluginAdminContext) {
          const contentType = ctx.request.headers.get("content-type") ?? "";
          if (contentType.includes("application/json")) {
            const body = (await ctx.request.json().catch(() => ({}))) as Record<
              string,
              unknown
            >;
            return handleJsonMutation(ctx, body);
          }
          return handleFormMutation(ctx);
        },
        async render(ctx: SitePluginAdminContext) {
          const snapshot = await readRefSnapshot(ctx);
          const requestedBoard = ctx.url.searchParams.get("board");
          const activeBoard =
            snapshot.boards.find((b) => b.id === requestedBoard) ??
            snapshot.boards[0] ??
            null;

          if (
            activeBoard &&
            ctx.url.searchParams.get("download") === "canvas"
          ) {
            const { canvas } = buildBoardCanvas(snapshot, activeBoard.id);
            const slug =
              activeBoard.title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-+|-+$/g, "") || activeBoard.id;
            return new Response(JSON.stringify(canvas, null, 2) + "\n", {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Disposition": `attachment; filename="${slug}.canvas"`,
                "Cache-Control": "no-store",
              },
            });
          }

          const basePath = `/${ctx.siteId}/plugins/ref/boards`;
          const countByBoard = new Map<string, number>();
          for (const n of snapshot.nodes) {
            countByBoard.set(
              n.board_id,
              (countByBoard.get(n.board_id) ?? 0) + 1,
            );
          }

          const activeData = activeBoard
            ? buildBoardCanvas(snapshot, activeBoard.id)
            : null;

          const bootPayload =
            activeBoard && activeData
              ? {
                  boardId: activeBoard.id,
                  postUrl: basePath,
                  canvas: activeData.canvas,
                  linkPreviews: activeData.linkPreviews,
                }
              : null;

          return renderHtml(
            <div mix={refShellStyles} data-ref-shell data-drawer-open="0">
              <div class="ref-drawer-backdrop" data-ref-drawer-backdrop />
              <aside class="ref-sidebar" aria-label="Reference boards">
                <div class="ref-sidebar-head">
                  <div class="ref-sidebar-title">
                    <span>Boards ({snapshot.boards.length})</span>
                    <button
                      type="button"
                      class="ref-btn ref-mobile-only"
                      data-ref-drawer-close
                      aria-label="Close boards drawer"
                      style="min-height:28px;padding:2px 8px"
                    >
                      ×
                    </button>
                  </div>
                  <form
                    method="post"
                    action={basePath}
                    class="ref-create-form"
                    data-rmx-document
                  >
                    <input type="hidden" name="intent" value="createBoard" />
                    <input
                      type="text"
                      name="title"
                      placeholder="New board..."
                      class="ref-input"
                      required
                    />
                    <button type="submit" class="ref-btn ref-btn-primary">
                      + New
                    </button>
                  </form>
                </div>

                <div class="ref-board-list">
                  {snapshot.boards.length === 0 ? (
                    <p style="font-size:12.5px;color:#6b665f;padding:12px 8px;margin:0">
                      Create a board to start collecting images and links.
                    </p>
                  ) : (
                    snapshot.boards.map((board) => (
                      <a
                        key={board.id}
                        href={`${basePath}?board=${encodeURIComponent(board.id)}`}
                        class="ref-board-item"
                        data-active={activeBoard?.id === board.id ? "1" : "0"}
                        data-rmx-document
                      >
                        <span class="ref-board-name">{board.title}</span>
                        <span class="ref-board-count">
                          {countByBoard.get(board.id) ?? 0}
                        </span>
                      </a>
                    ))
                  )}
                </div>
              </aside>

              <section class="ref-main">
                {activeBoard && activeData ? (
                  <>
                    <header class="ref-toolbar">
                      <div class="ref-toolbar-group ref-toolbar-title-group">
                        <button
                          type="button"
                          class="ref-btn ref-mobile-only"
                          data-ref-drawer-open
                          aria-label="Open boards list"
                        >
                          ☰ Boards
                        </button>
                        <h2 class="ref-board-title">{activeBoard.title}</h2>
                        <div class="ref-toolbar-group ref-add-tools">
                          <form class="ref-add-form" data-ref-add-form>
                            <button
                              type="button"
                              class="ref-btn"
                              data-ref-add-image
                              title="Upload image"
                              aria-label="Upload image"
                            >
                              + Img
                            </button>
                            <input
                              type="text"
                              class="ref-add-input"
                              placeholder="Paste link or note..."
                              autoComplete="off"
                              data-ref-add-input
                            />
                            <button
                              type="submit"
                              class="ref-btn ref-btn-primary"
                              data-ref-add-submit
                            >
                              Add
                            </button>
                          </form>
                          <button
                            type="button"
                            class="ref-btn ref-desktop-only"
                            data-ref-add-group
                          >
                            + Group
                          </button>
                          <button
                            type="button"
                            class="ref-btn ref-desktop-only"
                            data-ref-connect
                          >
                            Connect
                          </button>
                        </div>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          style="display:none"
                          data-ref-upload-input
                        />
                      </div>

                      <div class="ref-toolbar-group">
                        <button
                          type="button"
                          class="ref-btn ref-desktop-only"
                          data-ref-zoom-out
                        >
                          −
                        </button>
                        <span
                          class="ref-zoom-label ref-desktop-only"
                          data-ref-zoom
                        >
                          100%
                        </span>
                        <button
                          type="button"
                          class="ref-btn ref-desktop-only"
                          data-ref-zoom-in
                        >
                          +
                        </button>
                        <button type="button" class="ref-btn" data-ref-fit>
                          Fit
                        </button>

                        <details class="ref-menu">
                          <summary class="ref-btn" aria-label="Board menu">
                            ···
                          </summary>
                          <div class="ref-menu-panel">
                            <button
                              type="button"
                              class="ref-menu-item ref-mobile-only"
                              data-ref-add-group
                            >
                              + Add group
                            </button>
                            <button
                              type="button"
                              class="ref-menu-item ref-mobile-only"
                              data-ref-connect
                            >
                              Connect items
                            </button>
                            <a
                              class="ref-menu-item"
                              href={`${basePath}?board=${encodeURIComponent(activeBoard.id)}&download=canvas`}
                              download
                            >
                              Export .canvas
                            </a>
                            <form
                              method="post"
                              action={basePath}
                              encType="multipart/form-data"
                              data-rmx-document
                            >
                              <input
                                type="hidden"
                                name="intent"
                                value="importCanvasFile"
                              />
                              <input
                                type="file"
                                name="file"
                                accept=".canvas,.json,application/json"
                                style="display:none"
                                data-ref-import-canvas-input
                              />
                              <button
                                type="button"
                                class="ref-menu-item"
                                data-ref-import-canvas-btn
                              >
                                Import .canvas
                              </button>
                            </form>
                            <form
                              method="post"
                              action={basePath}
                              data-rmx-document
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
                                class="ref-menu-item ref-menu-danger"
                              >
                                Delete board
                              </button>
                            </form>
                          </div>
                        </details>
                      </div>
                    </header>

                    <BoardCanvas
                      canvas={activeData.canvas}
                      linkPreviews={activeData.linkPreviews}
                      boardId={activeBoard.id}
                    />

                    <script
                      id="ref-board-data"
                      type="application/json"
                      innerHTML={unsafeHTML(safeJsonForScript(bootPayload))}
                    />
                    <script type="module" src="/assets/ref-canvas-client.js" />
                  </>
                ) : (
                  <div class="ref-empty">
                    <button
                      type="button"
                      class="ref-btn ref-btn-primary ref-mobile-only"
                      data-ref-drawer-open
                    >
                      ☰ Open Boards
                    </button>
                    <h2 style="margin:0;font-size:15px;color:#1d1b19">
                      No boards yet
                    </h2>
                    <p style="margin:0;font-size:13px;max-width:300px">
                      Create a board in the sidebar to start collecting images,
                      links, and notes.
                    </p>
                  </div>
                )}
              </section>
            </div>,
          );
        },
      },
    ],
  },
});
