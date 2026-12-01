import { column, eq, table } from "remix/data-table";
import * as s from "remix/data-schema";
import { defineSpace, spaceMethod } from "@harrhy/orbit";

export interface GuestbookEntryRow {
  id: string;
  author: string;
  website: string;
  message: string;
  status: string; // "pending" | "approved" | "hidden"
  created_at: string;
}

const guestbookEntries = table({
  name: "guestbook_entries",
  primaryKey: "id",
  columns: {
    id: column.text().primaryKey(),
    author: column.text(),
    website: column.text(),
    message: column.text(),
    status: column.text(),
    created_at: column.text(),
  },
});

export const GuestbookSpace = defineSpace({
  id: "harrhy.teacms.plugin.guestbook",
  migrations: [
    {
      id: "0001",
      name: "create_guestbook_entries",
      up: `
        CREATE TABLE IF NOT EXISTS guestbook_entries (
          id TEXT PRIMARY KEY,
          author TEXT NOT NULL,
          website TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL
        );
      `,
    },
  ],
  views: {
    async entries(db): Promise<GuestbookEntryRow[]> {
      const rows = (await db.findMany(guestbookEntries)) as GuestbookEntryRow[];
      return rows.toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    },
  },
  methods: {
    sign: spaceMethod(
      s.object({
        author: s.string(),
        website: s.defaulted(s.optional(s.string()), ""),
        message: s.string(),
      }),
      async (ctx, input) => {
        const author = input.author.trim().slice(0, 80);
        const rawWebsite = (input.website ?? "").trim().slice(0, 200);
        const website =
          rawWebsite &&
          (rawWebsite.startsWith("https://") ||
            rawWebsite.startsWith("http://"))
            ? rawWebsite
            : "";
        const message = input.message.trim().slice(0, 1000);
        if (!author) throw new Error("Please include your name.");
        if (!message) throw new Error("Please include a note.");
        const id = `gb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const created_at = new Date().toISOString();
        await ctx.db.create(guestbookEntries, {
          id,
          author,
          website,
          message,
          status: "pending",
          created_at,
        });
        ctx.invalidate("entries");
        return { id, status: "pending", created_at };
      },
      { public: true },
    ),

    setStatus: spaceMethod(
      s.object({
        id: s.string(),
        status: s.enum_(["pending", "approved", "hidden"]),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = await ctx.db.findOne(guestbookEntries, {
          where: eq(guestbookEntries.id, input.id),
        });
        if (!existing) throw new Error("Entry not found");
        await ctx.db.update(guestbookEntries, input.id, {
          status: input.status,
        });
        ctx.invalidate("entries");
        return { id: input.id, status: input.status };
      },
    ),

    remove: spaceMethod(s.object({ id: s.string() }), async (ctx, input) => {
      ctx.require("editor");
      await ctx.db.delete(guestbookEntries, input.id);
      ctx.invalidate("entries");
      return { deleted: input.id };
    }),
  },
});
