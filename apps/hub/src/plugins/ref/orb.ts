import { and, asc, desc, eq, or } from "drizzle-orm";
import { defineOrb, orbMethod, z } from "@harrhy/orbit";
import { sanitizeHttpUrl } from "@harrhy/orbit/std";
import {
  MAX_CANVAS_EDGES,
  MAX_CANVAS_ID_LENGTH,
  MAX_CANVAS_LABEL_LENGTH,
  MAX_CANVAS_NODES,
  MAX_CANVAS_NODE_TEXT_LENGTH,
  MAX_CANVAS_URL_LENGTH,
  parseJsonCanvas,
  sanitizeCanvasAssetUrl,
  sanitizeCanvasColor,
  sanitizePreviewImageUrl,
  sanitizePreviewVideoUrl,
  serializeBoardToJsonCanvas,
} from "@harrhy/canvas/json-canvas";
import {
  refBoards,
  refEdges,
  refLinkPreviews,
  refNodes,
  refSchema,
} from "./schema.gen.ts";

export type RefBoardRow = typeof refBoards.$inferSelect;
export type RefNodeRow = typeof refNodes.$inferSelect;
export type RefEdgeRow = typeof refEdges.$inferSelect;
export type RefLinkPreviewRow = typeof refLinkPreviews.$inferSelect;

const canvasNodeInputSchema = z.object({
  id: z.string().optional(),
  type: z.enum(["text", "file", "link", "group"]),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  zIndex: z.number().optional(),
  color: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  file: z.string().nullable().optional(),
  subpath: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  background: z.string().nullable().optional(),
  backgroundStyle: z.enum(["cover", "ratio", "repeat"]).nullable().optional(),
});

const canvasEdgeInputSchema = z.object({
  id: z.string().optional(),
  fromNode: z.string(),
  fromSide: z.enum(["top", "right", "bottom", "left"]).nullable().optional(),
  fromEnd: z.enum(["none", "arrow"]).nullable().optional(),
  toNode: z.string(),
  toSide: z.enum(["top", "right", "bottom", "left"]).nullable().optional(),
  toEnd: z.enum(["none", "arrow"]).nullable().optional(),
  color: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
});

const linkPreviewInputSchema = z.object({
  url: z.string(),
  title: z.string(),
  description: z.string().optional().default(""),
  imageUrl: z.string().nullable().optional(),
  videoUrl: z.string().nullable().optional(),
  siteName: z.string().optional().default(""),
});

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const RefOrb = defineOrb({
  id: "harrhy.teacms.plugin.ref",
  schema: refSchema,
  views: {
    boards: (db): RefBoardRow[] =>
      db.select().from(refBoards).orderBy(desc(refBoards.updated_at)).all(),
    nodes: (db): RefNodeRow[] =>
      db
        .select()
        .from(refNodes)
        .orderBy(asc(refNodes.z_index), asc(refNodes.id))
        .all(),
    edges: (db): RefEdgeRow[] => db.select().from(refEdges).all(),
    linkPreviews: (db): RefLinkPreviewRow[] =>
      db.select().from(refLinkPreviews).all(),
  },
  methods: {
    createBoard: orbMethod(
      z.object({
        id: z.string().optional(),
        title: z.string(),
      }),
      (ctx, input) => {
        const title = input.title.trim().slice(0, 100);
        if (!title) throw new Error("Board title is required.");
        const id = input.id?.trim() || makeId("board");
        const now = Date.now();
        ctx.db
          .insert(refBoards)
          .values({ id, title, created_at: now, updated_at: now })
          .onConflictDoUpdate({
            target: refBoards.id,
            set: { title, updated_at: now },
          })
          .run();
        ctx.invalidate("boards");
        return { id, title, created_at: now, updated_at: now };
      },
    ),

    renameBoard: orbMethod(
      z.object({
        id: z.string(),
        title: z.string(),
      }),
      (ctx, input) => {
        const title = input.title.trim().slice(0, 100);
        if (!title) throw new Error("Board title is required.");
        const now = Date.now();
        ctx.db
          .update(refBoards)
          .set({ title, updated_at: now })
          .where(eq(refBoards.id, input.id))
          .run();
        ctx.invalidate("boards");
        return { id: input.id, title, updated_at: now };
      },
    ),

    deleteBoard: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      ctx.db.delete(refEdges).where(eq(refEdges.board_id, input.id)).run();
      ctx.db.delete(refNodes).where(eq(refNodes.board_id, input.id)).run();
      ctx.db.delete(refBoards).where(eq(refBoards.id, input.id)).run();
      ctx.invalidate("boards");
      ctx.invalidate("nodes");
      ctx.invalidate("edges");
      return { deleted: input.id };
    }),

    upsertNode: orbMethod(
      z.object({
        boardId: z.string(),
        node: canvasNodeInputSchema,
      }),
      (ctx, input) => {
        const board = ctx.db
          .select({ id: refBoards.id })
          .from(refBoards)
          .where(eq(refBoards.id, input.boardId))
          .get();
        if (!board) throw new Error("Board not found.");

        const id =
          input.node.id?.trim().slice(0, MAX_CANVAS_ID_LENGTH) || makeId("n");
        const existing = ctx.db
          .select()
          .from(refNodes)
          .where(and(eq(refNodes.id, id), eq(refNodes.board_id, input.boardId)))
          .get();

        let siblings: Array<{ z_index: number }> | undefined;
        if (!existing) {
          siblings = ctx.db
            .select({ z_index: refNodes.z_index })
            .from(refNodes)
            .where(eq(refNodes.board_id, input.boardId))
            .all();
          if (siblings.length >= MAX_CANVAS_NODES) {
            throw new Error(`Board cannot exceed ${MAX_CANVAS_NODES} nodes.`);
          }
        }

        let zIndex = input.node.zIndex;
        if (zIndex === undefined) {
          if (existing) {
            zIndex = existing.z_index;
          } else {
            const list =
              siblings ??
              ctx.db
                .select({ z_index: refNodes.z_index })
                .from(refNodes)
                .where(eq(refNodes.board_id, input.boardId))
                .all();
            zIndex = list.reduce((max, s) => Math.max(max, s.z_index), -1) + 1;
          }
        }

        let linkUrl: string | null = null;
        if (input.node.type === "link") {
          linkUrl = sanitizeHttpUrl(input.node.url, {
            maxLength: MAX_CANVAS_URL_LENGTH,
          });
          if (!linkUrl) {
            throw new Error(
              "Link node requires a valid http:// or https:// URL.",
            );
          }
        }

        let fileUrl: string | null = null;
        if (input.node.type === "file") {
          fileUrl = sanitizeCanvasAssetUrl(input.node.file);
          if (!fileUrl) {
            throw new Error(
              "File node requires a valid http(s) URL or same-origin relative path.",
            );
          }
        }

        const groupBg =
          input.node.type === "group"
            ? sanitizeCanvasAssetUrl(input.node.background)
            : null;

        const now = Date.now();
        const row: RefNodeRow = {
          id,
          board_id: input.boardId,
          type: input.node.type,
          x: Math.round(input.node.x),
          y: Math.round(input.node.y),
          width: Math.max(80, Math.round(input.node.width)),
          height: Math.max(48, Math.round(input.node.height)),
          z_index: Math.round(zIndex),
          color: sanitizeCanvasColor(input.node.color) ?? null,
          text:
            input.node.type === "text"
              ? (input.node.text ?? "").slice(0, MAX_CANVAS_NODE_TEXT_LENGTH)
              : null,
          file: fileUrl,
          subpath:
            input.node.type === "file" && input.node.subpath
              ? input.node.subpath.trim().slice(0, MAX_CANVAS_LABEL_LENGTH) ||
                null
              : null,
          url: linkUrl,
          label:
            input.node.type === "group" && input.node.label
              ? input.node.label.slice(0, MAX_CANVAS_LABEL_LENGTH)
              : null,
          background: groupBg,
          background_style:
            input.node.type === "group"
              ? (input.node.backgroundStyle ?? null)
              : null,
          updated_at: now,
        };

        ctx.db
          .insert(refNodes)
          .values(row)
          .onConflictDoUpdate({
            target: refNodes.id,
            set: row,
          })
          .run();
        ctx.db
          .update(refBoards)
          .set({ updated_at: now })
          .where(eq(refBoards.id, input.boardId))
          .run();

        ctx.invalidate("nodes");
        ctx.invalidate("boards");
        return row;
      },
    ),

    moveNodes: orbMethod(
      z.object({
        boardId: z.string(),
        updates: z.array(
          z.object({
            id: z.string(),
            x: z.number(),
            y: z.number(),
            width: z.number().optional(),
            height: z.number().optional(),
            zIndex: z.number().optional(),
          }),
        ),
      }),
      (ctx, input) => {
        const now = Date.now();
        for (const u of input.updates) {
          const patch: Partial<RefNodeRow> = {
            x: Math.round(u.x),
            y: Math.round(u.y),
            updated_at: now,
          };
          if (u.width !== undefined) {
            patch.width = Math.max(80, Math.round(u.width));
          }
          if (u.height !== undefined) {
            patch.height = Math.max(48, Math.round(u.height));
          }
          if (u.zIndex !== undefined) {
            patch.z_index = Math.round(u.zIndex);
          }
          ctx.db
            .update(refNodes)
            .set(patch)
            .where(
              and(eq(refNodes.id, u.id), eq(refNodes.board_id, input.boardId)),
            )
            .run();
        }
        ctx.db
          .update(refBoards)
          .set({ updated_at: now })
          .where(eq(refBoards.id, input.boardId))
          .run();
        ctx.invalidate("nodes");
        ctx.invalidate("boards");
        return { updated: input.updates.length };
      },
    ),

    deleteNode: orbMethod(
      z.object({
        boardId: z.string(),
        id: z.string(),
      }),
      (ctx, input) => {
        ctx.db
          .delete(refEdges)
          .where(
            and(
              eq(refEdges.board_id, input.boardId),
              or(
                eq(refEdges.from_node, input.id),
                eq(refEdges.to_node, input.id),
              ),
            ),
          )
          .run();
        ctx.db
          .delete(refNodes)
          .where(
            and(
              eq(refNodes.board_id, input.boardId),
              eq(refNodes.id, input.id),
            ),
          )
          .run();
        ctx.db
          .update(refBoards)
          .set({ updated_at: Date.now() })
          .where(eq(refBoards.id, input.boardId))
          .run();
        ctx.invalidate("nodes");
        ctx.invalidate("edges");
        ctx.invalidate("boards");
        return { deleted: input.id };
      },
    ),

    upsertEdge: orbMethod(
      z.object({
        boardId: z.string(),
        edge: canvasEdgeInputSchema,
      }),
      (ctx, input) => {
        const id =
          input.edge.id?.trim().slice(0, MAX_CANVAS_ID_LENGTH) || makeId("e");
        const existing = ctx.db
          .select({ id: refEdges.id })
          .from(refEdges)
          .where(and(eq(refEdges.id, id), eq(refEdges.board_id, input.boardId)))
          .get();
        if (!existing) {
          const siblings = ctx.db
            .select({ id: refEdges.id })
            .from(refEdges)
            .where(eq(refEdges.board_id, input.boardId))
            .all();
          if (siblings.length >= MAX_CANVAS_EDGES) {
            throw new Error(`Board cannot exceed ${MAX_CANVAS_EDGES} edges.`);
          }
        }
        const row: RefEdgeRow = {
          id,
          board_id: input.boardId,
          from_node: input.edge.fromNode,
          from_side: input.edge.fromSide ?? null,
          from_end: input.edge.fromEnd ?? "none",
          to_node: input.edge.toNode,
          to_side: input.edge.toSide ?? null,
          to_end: input.edge.toEnd ?? "arrow",
          color: sanitizeCanvasColor(input.edge.color) ?? null,
          label:
            input.edge.label?.trim().slice(0, MAX_CANVAS_LABEL_LENGTH) || null,
        };
        ctx.db
          .insert(refEdges)
          .values(row)
          .onConflictDoUpdate({ target: refEdges.id, set: row })
          .run();
        ctx.db
          .update(refBoards)
          .set({ updated_at: Date.now() })
          .where(eq(refBoards.id, input.boardId))
          .run();
        ctx.invalidate("edges");
        ctx.invalidate("boards");
        return row;
      },
    ),

    deleteEdge: orbMethod(
      z.object({
        boardId: z.string(),
        id: z.string(),
      }),
      (ctx, input) => {
        ctx.db
          .delete(refEdges)
          .where(
            and(
              eq(refEdges.board_id, input.boardId),
              eq(refEdges.id, input.id),
            ),
          )
          .run();
        ctx.invalidate("edges");
        return { deleted: input.id };
      },
    ),

    upsertLinkPreview: orbMethod(linkPreviewInputSchema, (ctx, input) => {
      const safeUrl = sanitizeHttpUrl(input.url, {
        maxLength: MAX_CANVAS_URL_LENGTH,
      });
      if (!safeUrl) {
        throw new Error(
          "Link preview requires a valid http:// or https:// URL.",
        );
      }
      const now = Date.now();
      const row: RefLinkPreviewRow = {
        url: safeUrl,
        title: input.title.trim().slice(0, 200),
        description: (input.description ?? "").trim().slice(0, 700),
        image_url: sanitizePreviewImageUrl(input.imageUrl),
        video_url: sanitizePreviewVideoUrl(input.videoUrl),
        site_name: (input.siteName ?? "").trim().slice(0, 100),
        fetched_at: now,
      };
      ctx.db
        .insert(refLinkPreviews)
        .values(row)
        .onConflictDoUpdate({ target: refLinkPreviews.url, set: row })
        .run();
      ctx.invalidate("linkPreviews");
      return row;
    }),

    importCanvas: orbMethod(
      z.object({
        boardId: z.string().optional(),
        title: z.string(),
        canvas: z.unknown(),
        linkPreviews: z.array(linkPreviewInputSchema).optional(),
        replace: z.boolean().optional().default(true),
      }),
      (ctx, input) => {
        const parsed = parseJsonCanvas(input.canvas);
        const title = input.title.trim().slice(0, 100) || "Imported Canvas";
        const boardId = input.boardId?.trim() || makeId("board");
        const now = Date.now();

        ctx.db
          .insert(refBoards)
          .values({ id: boardId, title, created_at: now, updated_at: now })
          .onConflictDoUpdate({
            target: refBoards.id,
            set: { title, updated_at: now },
          })
          .run();

        const boardNodeIds = new Set<string>();
        const boardEdgeIds = new Set<string>();
        if (input.replace) {
          ctx.db.delete(refEdges).where(eq(refEdges.board_id, boardId)).run();
          ctx.db.delete(refNodes).where(eq(refNodes.board_id, boardId)).run();
        } else {
          for (const existing of ctx.db
            .select({ id: refNodes.id })
            .from(refNodes)
            .where(eq(refNodes.board_id, boardId))
            .all()) {
            boardNodeIds.add(existing.id);
          }
          for (const existing of ctx.db
            .select({ id: refEdges.id })
            .from(refEdges)
            .where(eq(refEdges.board_id, boardId))
            .all()) {
            boardEdgeIds.add(existing.id);
          }
        }

        // Prefix node IDs if colliding across boards, keeping edge references consistent
        const idMap = new Map<string, string>();
        const cappedNodes = parsed.nodes.slice(0, MAX_CANVAS_NODES);
        for (let i = 0; i < cappedNodes.length; i++) {
          const n = cappedNodes[i]!;
          const safeLinkUrl =
            n.type === "link"
              ? sanitizeHttpUrl(n.url, { maxLength: MAX_CANVAS_URL_LENGTH })
              : null;
          if (n.type === "link" && !safeLinkUrl) continue;
          const safeFileUrl =
            n.type === "file" ? sanitizeCanvasAssetUrl(n.file) : null;
          if (n.type === "file" && !safeFileUrl) continue;

          const existingOther = ctx.db
            .select({ board_id: refNodes.board_id })
            .from(refNodes)
            .where(eq(refNodes.id, n.id))
            .get();
          const finalId =
            existingOther && existingOther.board_id !== boardId
              ? `${boardId}:${n.id}`
              : n.id;

          if (!boardNodeIds.has(finalId)) {
            if (boardNodeIds.size >= MAX_CANVAS_NODES) break;
            boardNodeIds.add(finalId);
          }
          idMap.set(n.id, finalId);

          const row: RefNodeRow = {
            id: finalId,
            board_id: boardId,
            type: n.type,
            x: n.x,
            y: n.y,
            width: n.width,
            height: n.height,
            z_index: i,
            color: n.color ?? null,
            text:
              n.type === "text"
                ? n.text.slice(0, MAX_CANVAS_NODE_TEXT_LENGTH)
                : null,
            file: safeFileUrl,
            subpath:
              n.type === "file" && n.subpath
                ? n.subpath.slice(0, MAX_CANVAS_LABEL_LENGTH)
                : null,
            url: safeLinkUrl,
            label:
              n.type === "group" && n.label
                ? n.label.slice(0, MAX_CANVAS_LABEL_LENGTH)
                : null,
            background:
              n.type === "group" ? sanitizeCanvasAssetUrl(n.background) : null,
            background_style:
              n.type === "group" ? (n.backgroundStyle ?? null) : null,
            updated_at: now,
          };
          ctx.db
            .insert(refNodes)
            .values(row)
            .onConflictDoUpdate({ target: refNodes.id, set: row })
            .run();
        }

        for (const e of parsed.edges.slice(0, MAX_CANVAS_EDGES)) {
          const fromId = idMap.get(e.fromNode);
          const toId = idMap.get(e.toNode);
          if (!fromId || !toId) continue;
          const existingEdge = ctx.db
            .select({ board_id: refEdges.board_id })
            .from(refEdges)
            .where(eq(refEdges.id, e.id))
            .get();
          const finalEdgeId =
            existingEdge && existingEdge.board_id !== boardId
              ? `${boardId}:${e.id}`
              : e.id;
          if (!boardEdgeIds.has(finalEdgeId)) {
            if (boardEdgeIds.size >= MAX_CANVAS_EDGES) break;
            boardEdgeIds.add(finalEdgeId);
          }
          const row: RefEdgeRow = {
            id: finalEdgeId,
            board_id: boardId,
            from_node: fromId,
            from_side: e.fromSide ?? null,
            from_end: e.fromEnd ?? "none",
            to_node: toId,
            to_side: e.toSide ?? null,
            to_end: e.toEnd ?? "arrow",
            color: e.color ?? null,
            label: e.label ? e.label.slice(0, MAX_CANVAS_LABEL_LENGTH) : null,
          };
          ctx.db
            .insert(refEdges)
            .values(row)
            .onConflictDoUpdate({ target: refEdges.id, set: row })
            .run();
        }

        for (const lp of (input.linkPreviews ?? []).slice(
          0,
          MAX_CANVAS_NODES,
        )) {
          const safeUrl = sanitizeHttpUrl(lp.url, {
            maxLength: MAX_CANVAS_URL_LENGTH,
          });
          if (!safeUrl) continue;
          const row: RefLinkPreviewRow = {
            url: safeUrl,
            title: lp.title.trim().slice(0, 200),
            description: (lp.description ?? "").trim().slice(0, 700),
            image_url: sanitizePreviewImageUrl(lp.imageUrl),
            video_url: sanitizePreviewVideoUrl(lp.videoUrl),
            site_name: (lp.siteName ?? "").trim().slice(0, 100),
            fetched_at: now,
          };
          ctx.db
            .insert(refLinkPreviews)
            .values(row)
            .onConflictDoUpdate({ target: refLinkPreviews.url, set: row })
            .run();
        }

        ctx.invalidate("boards");
        ctx.invalidate("nodes");
        ctx.invalidate("edges");
        ctx.invalidate("linkPreviews");

        const savedNodes = ctx.db
          .select()
          .from(refNodes)
          .where(eq(refNodes.board_id, boardId))
          .all();
        const savedEdges = ctx.db
          .select()
          .from(refEdges)
          .where(eq(refEdges.board_id, boardId))
          .all();

        return {
          boardId,
          title,
          nodeCount: savedNodes.length,
          edgeCount: savedEdges.length,
          canvas: serializeBoardToJsonCanvas(savedNodes, savedEdges),
        };
      },
    ),
  },
});
