import { desc, eq } from "drizzle-orm";
import { defineOrb, orbMethod, z } from "@harrhy/orbit";
import {
  letterIssues,
  letterSettings,
  lettersSchema,
  letterSubmissions,
} from "./schema.gen.ts";

export type LetterIssueRow = typeof letterIssues.$inferSelect;
export type LetterSubmissionRow = typeof letterSubmissions.$inferSelect;

export const LETTER_FONTS = ["handwritten", "book", "plain"] as const;
export type LetterFontKey = (typeof LETTER_FONTS)[number];

export interface LetterSettingsView {
  is_enabled: boolean;
  updated_at: number;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const LettersOrb = defineOrb({
  id: "harrhy.teacms.plugin.letters",
  schema: lettersSchema,
  views: {
    submissions: (db): LetterSubmissionRow[] =>
      db
        .select()
        .from(letterSubmissions)
        .orderBy(desc(letterSubmissions.created_at))
        .all(),
    issues: (db): LetterIssueRow[] =>
      db
        .select()
        .from(letterIssues)
        .orderBy(desc(letterIssues.created_at))
        .all(),
    settings: (db): LetterSettingsView => {
      const row = db
        .select()
        .from(letterSettings)
        .where(eq(letterSettings.id, "default"))
        .get();
      return {
        is_enabled: row ? row.is_enabled === 1 : false,
        updated_at: row?.updated_at ?? 0,
      };
    },
  },
  methods: {
    submit: orbMethod(
      z.object({
        author: z.string(),
        email: z.string().optional().default(""),
        body: z.string(),
        fontKey: z.enum(LETTER_FONTS).optional().default("handwritten"),
        canPublish: z.boolean().optional().default(true),
      }),
      (ctx, input) => {
        const settings = ctx.db
          .select()
          .from(letterSettings)
          .where(eq(letterSettings.id, "default"))
          .get();
        if (!settings || settings.is_enabled !== 1) {
          throw new Error("Letters are currently closed.");
        }
        const author = input.author.trim().slice(0, 120);
        const email = input.email.trim().slice(0, 200);
        const body = input.body.trim().slice(0, 10000);
        if (!author) throw new Error("Please sign your letter with a name.");
        if (!body) throw new Error("Please write a letter before sending.");
        if (email && !email.includes("@")) {
          throw new Error(
            "Please enter a valid email address or leave it blank.",
          );
        }
        const id = makeId("ltr");
        const created_at = Date.now();
        ctx.db
          .insert(letterSubmissions)
          .values({
            id,
            author,
            email: email || null,
            body,
            font_key: input.fontKey,
            can_publish: input.canPublish ? 1 : 0,
            state: "inbox",
            issue_id: null,
            created_at,
          })
          .run();
        ctx.invalidate("submissions");
        return { id, created_at };
      },
      { public: true },
    ),

    setEnabled: orbMethod(z.object({ enabled: z.boolean() }), (ctx, input) => {
      const now = Date.now();
      const existing = ctx.db
        .select({ id: letterSettings.id })
        .from(letterSettings)
        .where(eq(letterSettings.id, "default"))
        .get();
      if (existing) {
        ctx.db
          .update(letterSettings)
          .set({ is_enabled: input.enabled ? 1 : 0, updated_at: now })
          .where(eq(letterSettings.id, "default"))
          .run();
      } else {
        ctx.db
          .insert(letterSettings)
          .values({
            id: "default",
            is_enabled: input.enabled ? 1 : 0,
            updated_at: now,
          })
          .run();
      }
      ctx.invalidate("settings");
      return { is_enabled: input.enabled, updated_at: now };
    }),

    setSubmissionState: orbMethod(
      z.object({
        id: z.string(),
        state: z.enum(["inbox", "archived"]),
      }),
      (ctx, input) => {
        const existing = ctx.db
          .select({ id: letterSubmissions.id })
          .from(letterSubmissions)
          .where(eq(letterSubmissions.id, input.id))
          .get();
        if (!existing) throw new Error("Letter not found.");
        ctx.db
          .update(letterSubmissions)
          .set({ state: input.state, issue_id: null })
          .where(eq(letterSubmissions.id, input.id))
          .run();
        ctx.invalidate("submissions");
        return { id: input.id, state: input.state };
      },
    ),

    deleteSubmission: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      ctx.db
        .delete(letterSubmissions)
        .where(eq(letterSubmissions.id, input.id))
        .run();
      ctx.invalidate("submissions");
      return { deleted: input.id };
    }),

    createIssue: orbMethod(
      z.object({
        title: z.string(),
        response: z.string().optional().default(""),
        submissionIds: z.array(z.string()).optional().default([]),
      }),
      (ctx, input) => {
        const title = input.title.trim().slice(0, 200);
        if (!title) throw new Error("Issue title is required.");
        const response = input.response.trim().slice(0, 20000);
        const now = Date.now();
        const id = makeId("iss");
        ctx.db
          .insert(letterIssues)
          .values({
            id,
            title,
            response,
            state: "draft",
            created_at: now,
            updated_at: now,
            published_at: null,
          })
          .run();
        for (const subId of input.submissionIds) {
          ctx.db
            .update(letterSubmissions)
            .set({ issue_id: id, state: "draft" })
            .where(eq(letterSubmissions.id, subId))
            .run();
        }
        ctx.invalidate("issues");
        if (input.submissionIds.length > 0) ctx.invalidate("submissions");
        return { id, title };
      },
    ),

    updateIssue: orbMethod(
      z.object({
        id: z.string(),
        title: z.string(),
        response: z.string(),
      }),
      (ctx, input) => {
        const existing = ctx.db
          .select({ id: letterIssues.id })
          .from(letterIssues)
          .where(eq(letterIssues.id, input.id))
          .get();
        if (!existing) throw new Error("Issue not found.");
        const title = input.title.trim().slice(0, 200);
        if (!title) throw new Error("Issue title is required.");
        ctx.db
          .update(letterIssues)
          .set({
            title,
            response: input.response.trim().slice(0, 20000),
            updated_at: Date.now(),
          })
          .where(eq(letterIssues.id, input.id))
          .run();
        ctx.invalidate("issues");
        return { id: input.id, title };
      },
    ),

    assignSubmission: orbMethod(
      z.object({
        submissionId: z.string(),
        issueId: z.string().nullable(),
      }),
      (ctx, input) => {
        const sub = ctx.db
          .select({ id: letterSubmissions.id })
          .from(letterSubmissions)
          .where(eq(letterSubmissions.id, input.submissionId))
          .get();
        if (!sub) throw new Error("Letter not found.");
        if (!input.issueId) {
          ctx.db
            .update(letterSubmissions)
            .set({ issue_id: null, state: "inbox" })
            .where(eq(letterSubmissions.id, input.submissionId))
            .run();
          ctx.invalidate("submissions");
          return { submissionId: input.submissionId, issueId: null };
        }
        const issue = ctx.db
          .select()
          .from(letterIssues)
          .where(eq(letterIssues.id, input.issueId))
          .get();
        if (!issue) throw new Error("Issue not found.");
        ctx.db
          .update(letterSubmissions)
          .set({
            issue_id: issue.id,
            state: issue.state === "published" ? "published" : "draft",
          })
          .where(eq(letterSubmissions.id, input.submissionId))
          .run();
        ctx.invalidate("submissions");
        return { submissionId: input.submissionId, issueId: issue.id };
      },
    ),

    publishIssue: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      const issue = ctx.db
        .select()
        .from(letterIssues)
        .where(eq(letterIssues.id, input.id))
        .get();
      if (!issue) throw new Error("Issue not found.");
      const now = Date.now();
      ctx.db
        .update(letterIssues)
        .set({ state: "published", published_at: now, updated_at: now })
        .where(eq(letterIssues.id, input.id))
        .run();
      ctx.db
        .update(letterSubmissions)
        .set({ state: "published" })
        .where(eq(letterSubmissions.issue_id, input.id))
        .run();
      ctx.invalidate("issues");
      ctx.invalidate("submissions");
      return { id: input.id, state: "published", published_at: now };
    }),

    unpublishIssue: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      const issue = ctx.db
        .select()
        .from(letterIssues)
        .where(eq(letterIssues.id, input.id))
        .get();
      if (!issue) throw new Error("Issue not found.");
      ctx.db
        .update(letterIssues)
        .set({ state: "draft", published_at: null, updated_at: Date.now() })
        .where(eq(letterIssues.id, input.id))
        .run();
      ctx.db
        .update(letterSubmissions)
        .set({ state: "draft" })
        .where(eq(letterSubmissions.issue_id, input.id))
        .run();
      ctx.invalidate("issues");
      ctx.invalidate("submissions");
      return { id: input.id, state: "draft" };
    }),

    deleteIssue: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      ctx.db
        .update(letterSubmissions)
        .set({ issue_id: null, state: "inbox" })
        .where(eq(letterSubmissions.issue_id, input.id))
        .run();
      ctx.db.delete(letterIssues).where(eq(letterIssues.id, input.id)).run();
      ctx.invalidate("issues");
      ctx.invalidate("submissions");
      return { deleted: input.id };
    }),
  },
});
