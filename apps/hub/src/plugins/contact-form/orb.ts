import { desc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as s from "remix/data-schema";
import { defineOrb, orbMethod } from "@harrhy/orbit";

const contactSubmissions = sqliteTable("contact_submissions", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  subject: text("subject").notNull().default(""),
  message: text("message").notNull(),
  status: text("status").notNull().default("unread"),
  created_at: text("created_at").notNull(),
});

export type ContactSubmissionRow = typeof contactSubmissions.$inferSelect;

export const ContactFormOrb = defineOrb({
  id: "harrhy.teacms.plugin.contact-form",
  schema: { contactSubmissions },
  views: {
    submissions: (db): ContactSubmissionRow[] =>
      db
        .select()
        .from(contactSubmissions)
        .orderBy(desc(contactSubmissions.created_at))
        .all(),
  },
  methods: {
    submit: orbMethod(
      s.object({
        name: s.string(),
        email: s.string(),
        subject: s.defaulted(s.optional(s.string()), ""),
        message: s.string(),
      }),
      (ctx, input) => {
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
        ctx.db
          .insert(contactSubmissions)
          .values({
            id,
            name,
            email,
            subject,
            message,
            status: "unread",
            created_at,
          })
          .run();
        ctx.invalidate("submissions");
        return { id, created_at };
      },
      { public: true },
    ),

    setStatus: orbMethod(
      s.object({
        id: s.string(),
        status: s.enum_(["unread", "read", "archived"]),
      }),
      (ctx, input) => {
        const existing = ctx.db
          .select({ id: contactSubmissions.id })
          .from(contactSubmissions)
          .where(eq(contactSubmissions.id, input.id))
          .get();
        if (!existing) throw new Error("Submission not found");
        ctx.db
          .update(contactSubmissions)
          .set({ status: input.status })
          .where(eq(contactSubmissions.id, input.id))
          .run();
        ctx.invalidate("submissions");
        return { id: input.id, status: input.status };
      },
    ),

    remove: orbMethod(s.object({ id: s.string() }), (ctx, input) => {
      ctx.db
        .delete(contactSubmissions)
        .where(eq(contactSubmissions.id, input.id))
        .run();
      ctx.invalidate("submissions");
      return { deleted: input.id };
    }),
  },
});
