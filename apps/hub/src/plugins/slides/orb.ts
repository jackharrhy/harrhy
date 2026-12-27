import { desc, eq } from "drizzle-orm";
import { defineOrb, orbMethod, z } from "@harrhy/orbit";
import {
  freshSlide,
  normalizeDeckSlug,
  parseSlidesJson,
  sanitizeSlide,
  seedSlides,
  SLIDE_KINDS,
  type Slide,
} from "./deck.ts";
import { slideDecks, slidesSchema } from "./schema.gen.ts";

export type SlideDeckRow = typeof slideDecks.$inferSelect;

const slideKindSchema = z.enum(SLIDE_KINDS);

const slideInputSchema = z.object({
  id: z.string(),
  kind: slideKindSchema,
  title: z.string(),
  body: z.string().optional().default(""),
  media: z.string().optional(),
  x: z.number().optional().default(6),
  y: z.number().optional().default(20),
  width: z.number().optional().default(88),
});

function makeDeckId(): string {
  return `deck-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeSlideId(): string {
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function ensureUniqueSlug(
  existingSlugs: readonly string[],
  candidate: string,
): string {
  const taken = new Set(existingSlugs);
  if (!taken.has(candidate)) return candidate;
  let suffix = 2;
  while (taken.has(`${candidate}-${suffix}`)) suffix++;
  return `${candidate}-${suffix}`;
}

export const SlidesOrb = defineOrb({
  id: "harrhy.teacms.plugin.slides",
  schema: slidesSchema,
  views: {
    decks: (db): SlideDeckRow[] =>
      db.select().from(slideDecks).orderBy(desc(slideDecks.updated_at)).all(),
  },
  methods: {
    createDeck: orbMethod(
      z.object({
        title: z.string(),
        slug: z.string().optional(),
      }),
      (ctx, input) => {
        const title = input.title.trim().slice(0, 160);
        if (!title) throw new Error("Deck title is required.");
        const existing = ctx.db
          .select({ slug: slideDecks.slug })
          .from(slideDecks)
          .all()
          .map((r) => r.slug);
        const slug = ensureUniqueSlug(
          existing,
          normalizeDeckSlug(input.slug?.trim() || title),
        );
        const slides = seedSlides(title);
        const json = JSON.stringify(slides);
        const now = Date.now();
        const id = makeDeckId();
        ctx.db
          .insert(slideDecks)
          .values({
            id,
            slug,
            title,
            draft_json: json,
            published_json: json,
            draft_revision: 1,
            published_revision: 1,
            current_slide_id: slides[0]?.id ?? "",
            alternate_mode: 0,
            created_at: now,
            updated_at: now,
          })
          .run();
        ctx.invalidate("decks");
        return { id, slug, title };
      },
    ),

    deleteDeck: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      ctx.db.delete(slideDecks).where(eq(slideDecks.id, input.id)).run();
      ctx.invalidate("decks");
      return { deleted: input.id };
    }),

    renameDeck: orbMethod(
      z.object({
        id: z.string(),
        title: z.string(),
        slug: z.string().optional(),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const title = input.title.trim().slice(0, 160);
        if (!title) throw new Error("Deck title is required.");
        let slug = row.slug;
        if (input.slug?.trim()) {
          const normalized = normalizeDeckSlug(input.slug);
          if (normalized !== row.slug) {
            const others = ctx.db
              .select({ slug: slideDecks.slug })
              .from(slideDecks)
              .all()
              .map((r) => r.slug)
              .filter((s) => s !== row.slug);
            slug = ensureUniqueSlug(others, normalized);
          }
        }
        ctx.db
          .update(slideDecks)
          .set({ title, slug, updated_at: Date.now() })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return { id: input.id, title, slug };
      },
    ),

    saveDraft: orbMethod(
      z.object({
        id: z.string(),
        slides: z.array(slideInputSchema).min(1).max(200),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const cleaned = input.slides
          .map((s, idx) => sanitizeSlide(s, idx))
          .filter((s): s is Slide => s !== null);
        if (cleaned.length === 0) {
          throw new Error("A deck must have at least one slide.");
        }
        const nextRev = row.draft_revision + 1;
        ctx.db
          .update(slideDecks)
          .set({
            draft_json: JSON.stringify(cleaned),
            draft_revision: nextRev,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return { id: input.id, draft_revision: nextRev };
      },
    ),

    addSlide: orbMethod(
      z.object({
        id: z.string(),
        kind: slideKindSchema.optional().default("text"),
        title: z.string().optional().default("New slide"),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const slides = parseSlidesJson(row.draft_json);
        const slide = freshSlide(
          makeSlideId(),
          input.kind,
          input.title.trim().slice(0, 240) || "New slide",
        );
        slides.push(slide);
        const nextRev = row.draft_revision + 1;
        ctx.db
          .update(slideDecks)
          .set({
            draft_json: JSON.stringify(slides),
            draft_revision: nextRev,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return { id: input.id, slideId: slide.id, draft_revision: nextRev };
      },
    ),

    updateSlide: orbMethod(
      z.object({
        id: z.string(),
        slideId: z.string(),
        kind: slideKindSchema,
        title: z.string(),
        body: z.string().optional().default(""),
        media: z.string().optional(),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const slides = parseSlidesJson(row.draft_json);
        const idx = slides.findIndex((s) => s.id === input.slideId);
        if (idx === -1) throw new Error("Slide not found.");
        const existing = slides[idx]!;
        const media = input.media?.trim().slice(0, 512) || undefined;
        slides[idx] = {
          ...existing,
          kind: input.kind,
          title: input.title.trim().slice(0, 240),
          body: input.body.slice(0, 8000),
          ...(media ? { media } : { media: undefined }),
        };
        const nextRev = row.draft_revision + 1;
        ctx.db
          .update(slideDecks)
          .set({
            draft_json: JSON.stringify(slides),
            draft_revision: nextRev,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return {
          id: input.id,
          slideId: input.slideId,
          draft_revision: nextRev,
        };
      },
    ),

    deleteSlide: orbMethod(
      z.object({
        id: z.string(),
        slideId: z.string(),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const slides = parseSlidesJson(row.draft_json);
        if (slides.length <= 1) {
          throw new Error("Cannot delete the last slide in a deck.");
        }
        const filtered = slides.filter((s) => s.id !== input.slideId);
        if (filtered.length === slides.length) {
          throw new Error("Slide not found.");
        }
        const nextRev = row.draft_revision + 1;
        ctx.db
          .update(slideDecks)
          .set({
            draft_json: JSON.stringify(filtered),
            draft_revision: nextRev,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return { id: input.id, deletedSlideId: input.slideId };
      },
    ),

    moveSlide: orbMethod(
      z.object({
        id: z.string(),
        slideId: z.string(),
        direction: z.enum(["up", "down"]),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const slides = parseSlidesJson(row.draft_json);
        const idx = slides.findIndex((s) => s.id === input.slideId);
        if (idx === -1) throw new Error("Slide not found.");
        const target = input.direction === "up" ? idx - 1 : idx + 1;
        if (target < 0 || target >= slides.length) {
          return { id: input.id, moved: false };
        }
        const [item] = slides.splice(idx, 1);
        slides.splice(target, 0, item!);
        const nextRev = row.draft_revision + 1;
        ctx.db
          .update(slideDecks)
          .set({
            draft_json: JSON.stringify(slides),
            draft_revision: nextRev,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return { id: input.id, moved: true, draft_revision: nextRev };
      },
    ),

    publishDeck: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      const row = ctx.db
        .select()
        .from(slideDecks)
        .where(eq(slideDecks.id, input.id))
        .get();
      if (!row) throw new Error("Deck not found.");
      const slides = parseSlidesJson(row.draft_json);
      const currentStillExists = slides.some(
        (s) => s.id === row.current_slide_id,
      );
      const nextCurrent = currentStillExists
        ? row.current_slide_id
        : (slides[0]?.id ?? "");
      ctx.db
        .update(slideDecks)
        .set({
          published_json: row.draft_json,
          published_revision: row.draft_revision,
          current_slide_id: nextCurrent,
          updated_at: Date.now(),
        })
        .where(eq(slideDecks.id, input.id))
        .run();
      ctx.invalidate("decks");
      return {
        id: input.id,
        published_revision: row.draft_revision,
        current_slide_id: nextCurrent,
      };
    }),

    discardDraft: orbMethod(z.object({ id: z.string() }), (ctx, input) => {
      const row = ctx.db
        .select()
        .from(slideDecks)
        .where(eq(slideDecks.id, input.id))
        .get();
      if (!row) throw new Error("Deck not found.");
      ctx.db
        .update(slideDecks)
        .set({
          draft_json: row.published_json,
          draft_revision: row.published_revision,
          updated_at: Date.now(),
        })
        .where(eq(slideDecks.id, input.id))
        .run();
      ctx.invalidate("decks");
      return { id: input.id, revision: row.published_revision };
    }),

    setPlayback: orbMethod(
      z.object({
        id: z.string(),
        slideId: z.string().optional(),
        step: z.number().int().min(-1).max(1).optional(),
        alternateMode: z.boolean().optional(),
      }),
      (ctx, input) => {
        const row = ctx.db
          .select()
          .from(slideDecks)
          .where(eq(slideDecks.id, input.id))
          .get();
        if (!row) throw new Error("Deck not found.");
        const slides = parseSlidesJson(row.published_json);
        if (slides.length === 0) {
          throw new Error("Deck has no published slides.");
        }
        let nextSlideId = row.current_slide_id || slides[0]!.id;
        if (input.slideId) {
          const match = slides.find((s) => s.id === input.slideId);
          if (match) nextSlideId = match.id;
        } else if (input.step) {
          const idx = Math.max(
            0,
            slides.findIndex((s) => s.id === nextSlideId),
          );
          const nextIdx = Math.min(
            slides.length - 1,
            Math.max(0, idx + input.step),
          );
          nextSlideId = slides[nextIdx]!.id;
        }
        const nextAlt =
          input.alternateMode !== undefined
            ? input.alternateMode
              ? 1
              : 0
            : row.alternate_mode;
        ctx.db
          .update(slideDecks)
          .set({
            current_slide_id: nextSlideId,
            alternate_mode: nextAlt,
            updated_at: Date.now(),
          })
          .where(eq(slideDecks.id, input.id))
          .run();
        ctx.invalidate("decks");
        return {
          id: input.id,
          current_slide_id: nextSlideId,
          alternate_mode: nextAlt === 1,
        };
      },
    ),
  },
});
