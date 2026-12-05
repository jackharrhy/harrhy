import { desc, eq } from "drizzle-orm";
import { defineOrb, orbMethod, z } from "@harrhy/orbit";
import { contactFormSchema, contactSubmissions } from "./schema.gen.ts";

export type ContactSubmissionRow = typeof contactSubmissions.$inferSelect;

export const ContactFormOrb = defineOrb({
  id: "harrhy.teacms.plugin.contact-form",
  schema: contactFormSchema,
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
      z.object({
        name: z.string(),
        email: z.string(),
        subject: z.string().optional().default(""),
        message: z.string(),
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
      z.object({
        id: z.string(),
        status: z.enum(["unread", "read", "archived"]),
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

    remove: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      ctx.db
        .delete(contactSubmissions)
        .where(eq(contactSubmissions.id, input.id))
        .run();
      ctx.invalidate("submissions");
      return { deleted: input.id };
    }),
  },
});
