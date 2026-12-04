import { desc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as s from "remix/data-schema";
import { defineOrb, orbMethod } from "@harrhy/orbit";

const guestbookEntries = sqliteTable("guestbook_entries", {
  id: text("id").primaryKey(),
  author: text("author").notNull(),
  website: text("website").notNull().default(""),
  message: text("message").notNull(),
  status: text("status").notNull().default("pending"),
  created_at: text("created_at").notNull(),
});

export type GuestbookEntryRow = typeof guestbookEntries.$inferSelect;

export const GuestbookOrb = defineOrb({
  id: "harrhy.teacms.plugin.guestbook",
  schema: { guestbookEntries },
  views: {
    entries: (db): GuestbookEntryRow[] =>
      db
        .select()
        .from(guestbookEntries)
        .orderBy(desc(guestbookEntries.created_at))
        .all(),
  },
  methods: {
    sign: orbMethod(
      s.object({
        author: s.string(),
        website: s.defaulted(s.optional(s.string()), ""),
        message: s.string(),
      }),
      (ctx, input) => {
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
        ctx.db
          .insert(guestbookEntries)
          .values({
            id,
            author,
            website,
            message,
            status: "pending",
            created_at,
          })
          .run();
        ctx.invalidate("entries");
        return { id, status: "pending", created_at };
      },
      { public: true },
    ),

    setStatus: orbMethod(
      s.object({
        id: s.string(),
        status: s.enum_(["pending", "approved", "hidden"]),
      }),
      (ctx, input) => {
        const existing = ctx.db
          .select({ id: guestbookEntries.id })
          .from(guestbookEntries)
          .where(eq(guestbookEntries.id, input.id))
          .get();
        if (!existing) throw new Error("Entry not found");
        ctx.db
          .update(guestbookEntries)
          .set({ status: input.status })
          .where(eq(guestbookEntries.id, input.id))
          .run();
        ctx.invalidate("entries");
        return { id: input.id, status: input.status };
      },
    ),

    remove: orbMethod(s.object({ id: s.string() }), (ctx, input) => {
      ctx.db
        .delete(guestbookEntries)
        .where(eq(guestbookEntries.id, input.id))
        .run();
      ctx.invalidate("entries");
      return { deleted: input.id };
    }),
  },
});
