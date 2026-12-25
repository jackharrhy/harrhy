import { and, asc, desc, eq, or } from "drizzle-orm";
import { defineOrb, orbMethod, z } from "@harrhy/orbit";
import {
  parseJsonCanvas,
  sanitizeCanvasColor,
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

        const id = input.node.id?.trim() || makeId("n");
        const existing = ctx.db
          .select()
          .from(refNodes)
          .where(and(eq(refNodes.id, id), eq(refNodes.board_id, input.boardId)))
          .get();

        let zIndex = input.node.zIndex;
        if (zIndex === undefined) {
          if (existing) {
            zIndex = existing.z_index;
          } else {
            const siblings = ctx.db
              .select({ z_index: refNodes.z_index })
              .from(refNodes)
              .where(eq(refNodes.board_id, input.boardId))
              .all();
            zIndex =
              siblings.reduce((max, s) => Math.max(max, s.z_index), -1) + 1;
          }
        }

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
          text: input.node.type === "text" ? (input.node.text ?? "") : null,
          file: input.node.type === "file" ? (input.node.file ?? null) : null,
          subpath:
            input.node.type === "file" ? (input.node.subpath ?? null) : null,
          url: input.node.type === "link" ? (input.node.url ?? null) : null,
          label:
            input.node.type === "group" ? (input.node.label ?? null) : null,
          background:
            input.node.type === "group"
              ? (input.node.background ?? null)
              : null,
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
        const id = input.edge.id?.trim() || makeId("e");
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
          label: input.edge.label?.trim() || null,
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
      const now = Date.now();
      const row: RefLinkPreviewRow = {
        url: input.url.trim(),
        title: input.title.trim().slice(0, 200),
        description: (input.description ?? "").trim().slice(0, 700),
        image_url: input.imageUrl ?? null,
        video_url: input.videoUrl ?? null,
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

        if (input.replace) {
          ctx.db.delete(refEdges).where(eq(refEdges.board_id, boardId)).run();
          ctx.db.delete(refNodes).where(eq(refNodes.board_id, boardId)).run();
        }

        // Prefix node IDs if colliding across boards, keeping edge references consistent
        const idMap = new Map<string, string>();
        for (let i = 0; i < parsed.nodes.length; i++) {
          const n = parsed.nodes[i]!;
          const existingOther = ctx.db
            .select({ board_id: refNodes.board_id })
            .from(refNodes)
            .where(eq(refNodes.id, n.id))
            .get();
          const finalId =
            existingOther && existingOther.board_id !== boardId
              ? `${boardId}:${n.id}`
              : n.id;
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
            text: n.type === "text" ? n.text : null,
            file: n.type === "file" ? n.file : null,
            subpath: n.type === "file" ? (n.subpath ?? null) : null,
            url: n.type === "link" ? n.url : null,
            label: n.type === "group" ? (n.label ?? null) : null,
            background: n.type === "group" ? (n.background ?? null) : null,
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

        for (const e of parsed.edges) {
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
            label: e.label ?? null,
          };
          ctx.db
            .insert(refEdges)
            .values(row)
            .onConflictDoUpdate({ target: refEdges.id, set: row })
            .run();
        }

        for (const lp of input.linkPreviews ?? []) {
          const row: RefLinkPreviewRow = {
            url: lp.url.trim(),
            title: lp.title.trim().slice(0, 200),
            description: (lp.description ?? "").trim().slice(0, 700),
            image_url: lp.imageUrl ?? null,
            video_url: lp.videoUrl ?? null,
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
