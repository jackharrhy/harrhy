import { column, eq, table } from "remix/data-table";
import * as s from "remix/data-schema";
import {
  defineSpace,
  spaceMethod,
  type SpaceDefinition,
  type SpaceMethodDef,
  type SpaceViewsMap,
} from "@harrhy/orbit";

// ── Contact Form Space (Andrew & Luke) ──────────────────────────────────────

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

// ── Guestbook Space (Andrew) ────────────────────────────────────────────────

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

export const PLUGIN_SPACE_BY_ID: Record<
  string,
  SpaceDefinition<SpaceViewsMap, Record<string, SpaceMethodDef>>
> = {
  "contact-form": ContactFormSpace as unknown as SpaceDefinition<
    SpaceViewsMap,
    Record<string, SpaceMethodDef>
  >,
  guestbook: GuestbookSpace as unknown as SpaceDefinition<
    SpaceViewsMap,
    Record<string, SpaceMethodDef>
  >,
};
