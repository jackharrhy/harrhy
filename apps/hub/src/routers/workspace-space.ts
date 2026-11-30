import { table, column } from "remix/data-table";
import * as s from "remix/data-schema";
import { defineSpace, spaceMethod } from "@harrhy/orbit";

const workspaceDocs = table({
  name: "workspace_docs",
  columns: {
    id: column.text().primaryKey(),
    title: column.text(),
    markdown: column.text(),
    updated_at: column.integer(),
    updated_by: column.text(),
  },
});

const workspaceTasks = table({
  name: "workspace_tasks",
  columns: {
    id: column.text().primaryKey(),
    title: column.text(),
    done: column.boolean(),
    created_by: column.text(),
    created_at: column.integer(),
  },
});

export interface WorkspaceDocRow {
  id: string;
  title: string;
  markdown: string;
  updated_at: number;
  updated_by: string;
}

export interface WorkspaceTaskRow {
  id: string;
  title: string;
  done: boolean;
  created_by: string;
  created_at: number;
}

export interface WorkspaceViews {
  docs: WorkspaceDocRow[];
  tasks: WorkspaceTaskRow[];
  [key: string]: unknown;
}

export type WorkspaceEphemeral = {
  typing: boolean;
  activeDocId?: string;
};

export const WorkspaceSpace = defineSpace({
  id: "harrhy.clank.workspace",
  migrations: [
    {
      id: "0001",
      name: "create_workspace_tables",
      up: `
        CREATE TABLE IF NOT EXISTS workspace_docs (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          markdown TEXT NOT NULL DEFAULT '',
          updated_at INTEGER NOT NULL,
          updated_by TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS workspace_tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          done INTEGER NOT NULL DEFAULT 0,
          created_by TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL
        );
      `,
    },
  ],
  views: {
    docs: async (db): Promise<WorkspaceDocRow[]> =>
      (await db.findMany(workspaceDocs, {
        orderBy: ["updated_at", "desc"],
      })) as unknown as WorkspaceDocRow[],
    tasks: async (db): Promise<WorkspaceTaskRow[]> =>
      (await db.findMany(workspaceTasks, {
        orderBy: ["created_at", "asc"],
      })) as unknown as WorkspaceTaskRow[],
  },
  methods: {
    saveDoc: spaceMethod(
      s.object({
        id: s.string(),
        title: s.string(),
        markdown: s.string(),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const now = Date.now();
        const existing = await ctx.db.find(workspaceDocs, input.id);
        if (existing) {
          await ctx.db.update(workspaceDocs, input.id, {
            title: input.title,
            markdown: input.markdown,
            updated_at: now,
            updated_by: ctx.principal.handle,
          });
        } else {
          await ctx.db.create(workspaceDocs, {
            id: input.id,
            title: input.title,
            markdown: input.markdown,
            updated_at: now,
            updated_by: ctx.principal.handle,
          });
        }
        ctx.invalidate("docs");
        return { id: input.id, updatedAt: now };
      },
    ),
    addTask: spaceMethod(
      s.object({ title: s.string() }),
      async (ctx, input) => {
        ctx.require("editor");
        const title = input.title.trim();
        if (!title) throw new Error("Task title is required");
        const id = `t-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
        await ctx.db.create(workspaceTasks, {
          id,
          title,
          done: false,
          created_by: ctx.principal.handle,
          created_at: Date.now(),
        });
        ctx.invalidate("tasks");
        return { id };
      },
    ),
    toggleTask: spaceMethod(
      s.object({ id: s.string(), done: s.boolean() }),
      async (ctx, input) => {
        ctx.require("editor");
        await ctx.db.update(workspaceTasks, input.id, { done: input.done });
        ctx.invalidate("tasks");
        return { id: input.id, done: input.done };
      },
    ),
    deleteTask: spaceMethod(
      s.object({ id: s.string() }),
      async (ctx, input) => {
        ctx.require("editor");
        await ctx.db.delete(workspaceTasks, input.id);
        ctx.invalidate("tasks");
        return { ok: true };
      },
    ),
  },
});
