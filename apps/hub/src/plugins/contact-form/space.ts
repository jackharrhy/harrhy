import { column, eq, table } from "remix/data-table";
import * as s from "remix/data-schema";
import { defineSpace, spaceMethod } from "@harrhy/orbit";

export interface ContactSubmissionRow {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: string; // "unread" | "read" | "archived"
  created_at: string;
}

const contactSubmissions = table({
  name: "contact_submissions",
  primaryKey: "id",
  columns: {
    id: column.text().primaryKey(),
    name: column.text(),
    email: column.text(),
    subject: column.text(),
    message: column.text(),
    status: column.text(),
    created_at: column.text(),
  },
});

export const ContactFormSpace = defineSpace({
  id: "harrhy.teacms.plugin.contact-form",
  migrations: [
    {
      id: "0001",
      name: "create_contact_submissions",
      up: `
        CREATE TABLE IF NOT EXISTS contact_submissions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'unread',
          created_at TEXT NOT NULL
        );
      `,
    },
  ],
  views: {
    async submissions(db): Promise<ContactSubmissionRow[]> {
      const rows = (await db.findMany(
        contactSubmissions,
      )) as ContactSubmissionRow[];
      return rows.toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    },
  },
  methods: {
    submit: spaceMethod(
      s.object({
        name: s.string(),
        email: s.string(),
        subject: s.defaulted(s.optional(s.string()), ""),
        message: s.string(),
      }),
      async (ctx, input) => {
        const name = input.name.trim().slice(0, 120);
        const email = input.email.trim().slice(0, 200);
        const subject = (input.subject ?? "").trim().slice(0, 200);
        const message = input.message.trim().slice(0, 5000);
        if (!name) throw new Error("Please include your name.");
        if (!email || !email.includes("@")) {
          throw new Error("Please include a valid email address.");
        }
        if (!message) throw new Error("Please include a message.");
        const id = `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const created_at = new Date().toISOString();
        await ctx.db.create(contactSubmissions, {
          id,
          name,
          email,
          subject,
          message,
          status: "unread",
          created_at,
        });
        ctx.invalidate("submissions");
        return { id, created_at };
      },
      { public: true },
    ),

    setStatus: spaceMethod(
      s.object({
        id: s.string(),
        status: s.enum_(["unread", "read", "archived"]),
      }),
      async (ctx, input) => {
        ctx.require("editor");
        const existing = await ctx.db.findOne(contactSubmissions, {
          where: eq(contactSubmissions.id, input.id),
        });
        if (!existing) throw new Error("Submission not found");
        await ctx.db.update(contactSubmissions, input.id, {
          status: input.status,
        });
        ctx.invalidate("submissions");
        return { id: input.id, status: input.status };
      },
    ),

    remove: spaceMethod(s.object({ id: s.string() }), async (ctx, input) => {
      ctx.require("editor");
      await ctx.db.delete(contactSubmissions, input.id);
      ctx.invalidate("submissions");
      return { deleted: input.id };
    }),
  },
});
