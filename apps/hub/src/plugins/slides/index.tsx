import {
  Badge,
  Button,
  Inline,
  Notice,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import {
  defineSitePlugin,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { css, type Handle } from "remix/component";
import { renderHtml } from "../../views/html.ts";
import { parseSlidesJson, SLIDE_KINDS, type Slide } from "./deck.ts";
import { SlidesOrb, type SlideDeckRow } from "./orb.ts";
import { SlidesAudiencePage } from "./ssr.tsx";

const workspaceGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(14rem, 18rem) minmax(0, 1fr)",
  gap: "1rem",
  alignItems: "start",
  "@media (max-width: 56rem)": {
    gridTemplateColumns: "1fr",
  },
});

const fieldStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  fontSize: "0.84rem",
  "& input, & textarea, & select": {
    font: "inherit",
    padding: "0.45rem 0.6rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
    color: tokens.ink,
    width: "100%",
    boxSizing: "border-box",
  },
});

const deckLinkStyles = css({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "0.5rem",
  padding: "0.5rem 0.65rem",
  borderRadius: "4px",
  textDecoration: "none",
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  "&[data-active='1']": {
    borderColor: tokens.ink,
    fontWeight: 600,
  },
});

function DeckSidebar(
  handle: Handle<{
    decks: SlideDeckRow[];
    activeDeckId: string | null;
    actionBase: string;
  }>,
) {
  return () => {
    const { decks, activeDeckId, actionBase } = handle.props;
    return (
      <Panel>
        <Stack>
          <h2 mix={css({ margin: 0, fontSize: "1rem" })}>Decks</h2>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="create-deck" />
            <Stack>
              <label mix={fieldStyles}>
                New deck title
                <input
                  type="text"
                  name="title"
                  required
                  maxLength={160}
                  placeholder="Talk title"
                />
              </label>
              <Button type="submit" variant="primary">
                Create deck
              </Button>
            </Stack>
          </form>
          {decks.length === 0 ? (
            <Text tone="muted">No decks yet.</Text>
          ) : (
            <Stack>
              {decks.map((deck) => (
                <a
                  key={deck.id}
                  href={`${actionBase}?deck=${encodeURIComponent(deck.id)}`}
                  data-active={deck.id === activeDeckId ? "1" : "0"}
                  mix={deckLinkStyles}
                >
                  <span>{deck.title}</span>
                  {deck.draft_revision > deck.published_revision && (
                    <Badge>draft</Badge>
                  )}
                </a>
              ))}
            </Stack>
          )}
        </Stack>
      </Panel>
    );
  };
}

function SlideCardEditor(
  handle: Handle<{
    deckId: string;
    slide: Slide;
    index: number;
    total: number;
    actionBase: string;
  }>,
) {
  return () => {
    const { deckId, slide, index, total, actionBase } = handle.props;
    return (
      <Panel>
        <Stack>
          <Inline
            mix={css({
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
            })}
          >
            <Inline>
              <Badge>#{index + 1}</Badge>
              <strong>{slide.title || "(untitled)"}</strong>
              <Badge>{slide.kind}</Badge>
            </Inline>
            <Inline>
              <form method="post" action={actionBase}>
                <input type="hidden" name="intent" value="move-slide" />
                <input type="hidden" name="deckId" value={deckId} />
                <input type="hidden" name="slideId" value={slide.id} />
                <input type="hidden" name="direction" value="up" />
                <Button type="submit" variant="quiet" disabled={index === 0}>
                  ↑
                </Button>
              </form>
              <form method="post" action={actionBase}>
                <input type="hidden" name="intent" value="move-slide" />
                <input type="hidden" name="deckId" value={deckId} />
                <input type="hidden" name="slideId" value={slide.id} />
                <input type="hidden" name="direction" value="down" />
                <Button
                  type="submit"
                  variant="quiet"
                  disabled={index === total - 1}
                >
                  ↓
                </Button>
              </form>
              {total > 1 && (
                <form method="post" action={actionBase}>
                  <input type="hidden" name="intent" value="delete-slide" />
                  <input type="hidden" name="deckId" value={deckId} />
                  <input type="hidden" name="slideId" value={slide.id} />
                  <Button type="submit" variant="quiet">
                    Delete
                  </Button>
                </form>
              )}
            </Inline>
          </Inline>
          <form method="post" action={actionBase}>
            <input type="hidden" name="intent" value="update-slide" />
            <input type="hidden" name="deckId" value={deckId} />
            <input type="hidden" name="slideId" value={slide.id} />
            <Stack>
              <Inline mix={css({ alignItems: "end", flexWrap: "wrap" })}>
                <label mix={[fieldStyles, css({ flex: "2 1 14rem" })]}>
                  Title
                  <input
                    type="text"
                    name="title"
                    value={slide.title}
                    maxLength={240}
                  />
                </label>
                <label mix={[fieldStyles, css({ flex: "1 1 9rem" })]}>
                  Kind
                  <select name="kind" value={slide.kind}>
                    {SLIDE_KINDS.map((kind) => (
                      <option
                        key={kind}
                        value={kind}
                        selected={kind === slide.kind}
                      >
                        {kind}
                      </option>
                    ))}
                  </select>
                </label>
              </Inline>
              <label mix={fieldStyles}>
                Body
                <textarea
                  name="body"
                  rows={3}
                  maxLength={8000}
                  value={slide.body}
                />
              </label>
              <label mix={fieldStyles}>
                Media URL (optional, for image/video slides)
                <input
                  type="text"
                  name="media"
                  value={slide.media ?? ""}
                  maxLength={512}
                  placeholder="/asset/slide.png or https://..."
                />
              </label>
              <div>
                <Button type="submit" variant="quiet">
                  Save slide
                </Button>
              </div>
            </Stack>
          </form>
        </Stack>
      </Panel>
    );
  };
}

function PresenterPanel(
  handle: Handle<{
    deck: SlideDeckRow;
    publishedSlides: Slide[];
    actionBase: string;
    publicUrl: string;
  }>,
) {
  return () => {
    const { deck, publishedSlides, actionBase, publicUrl } = handle.props;
    const liveIdx = Math.max(
      0,
      publishedSlides.findIndex((s) => s.id === deck.current_slide_id),
    );
    const liveSlide = publishedSlides[liveIdx];

    return (
      <Panel>
        <Stack>
          <Inline
            mix={css({
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
            })}
          >
            <Inline>
              <strong>Live Presenter Clicker</strong>
              <Badge>
                {publishedSlides.length > 0
                  ? `Slide ${liveIdx + 1} / ${publishedSlides.length}`
                  : "No slides"}
              </Badge>
              {deck.alternate_mode === 1 && <Badge>Alternate on</Badge>}
            </Inline>
            <a href={publicUrl} target="_blank" rel="noopener noreferrer">
              Open audience view ↗
            </a>
          </Inline>
          {liveSlide && (
            <Text tone="muted">
              On stage: {liveSlide.title || liveSlide.id} ({liveSlide.kind})
            </Text>
          )}
          <Inline>
            <form method="post" action={actionBase}>
              <input type="hidden" name="intent" value="playback" />
              <input type="hidden" name="deckId" value={deck.id} />
              <input type="hidden" name="step" value="-1" />
              <Button type="submit" variant="quiet" disabled={liveIdx <= 0}>
                ← Prev
              </Button>
            </form>
            <form method="post" action={actionBase}>
              <input type="hidden" name="intent" value="playback" />
              <input type="hidden" name="deckId" value={deck.id} />
              <input type="hidden" name="step" value="1" />
              <Button
                type="submit"
                variant="primary"
                disabled={liveIdx >= publishedSlides.length - 1}
              >
                Next →
              </Button>
            </form>
            <form method="post" action={actionBase}>
              <input type="hidden" name="intent" value="playback" />
              <input type="hidden" name="deckId" value={deck.id} />
              <input
                type="hidden"
                name="alternateMode"
                value={deck.alternate_mode === 1 ? "0" : "1"}
              />
              <Button type="submit" variant="quiet">
                {deck.alternate_mode === 1
                  ? "Disable alternate"
                  : "Trigger alternate"}
              </Button>
            </form>
          </Inline>
        </Stack>
      </Panel>
    );
  };
}

export const slidesPlugin = defineSitePlugin({
  id: "slides",
  name: "Slides",
  description:
    "Interactive slide decks with private drafts, published snapshots, and a live presenter clicker.",
  defaultSites: ["jack"],
  orb: SlidesOrb as unknown as SitePluginDefinition["orb"],
  components: [
    {
      name: "SlidesDeck",
      label: "Slides Deck",
      description: "Embed a published slide deck with link to fullscreen view",
      defaultProps: {
        slug: "",
        title: "",
      },
    },
  ],
  public: {
    async handleRequest({ request, url, subpath, orb }) {
      if (request.method !== "GET" || !orb) {
        return new Response("Not found", { status: 404 });
      }
      const parts = subpath.split("/").filter(Boolean);
      if (parts[0] !== "deck" || !parts[1]) {
        return new Response("Not found", { status: 404 });
      }
      const slug = decodeURIComponent(parts[1]);
      const views = await orb.readViews();
      const decks = (views.decks as SlideDeckRow[]) ?? [];
      const deck = decks.find((d) => d.slug === slug);
      if (!deck) {
        return new Response("Deck not found", { status: 404 });
      }
      const slides = parseSlidesJson(deck.published_json);

      if (parts[2] === "state" && parts.length === 3) {
        return Response.json(
          {
            id: deck.id,
            slug: deck.slug,
            title: deck.title,
            publishedRevision: deck.published_revision,
            currentSlideId: deck.current_slide_id,
            alternateMode: deck.alternate_mode === 1,
            slides,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      if (parts.length !== 2) {
        return new Response("Not found", { status: 404 });
      }

      const requestedSlide = url.searchParams.get("slide")?.trim();
      const targetId = requestedSlide || deck.current_slide_id;
      const foundIdx = slides.findIndex((s) => s.id === targetId);
      const slideIndex = foundIdx >= 0 ? foundIdx : 0;

      return renderHtml(
        <SlidesAudiencePage
          deck={deck}
          slideIndex={slideIndex}
          slides={slides}
        />,
      );
    },
  },
  cms: {
    tabs: [
      {
        id: "decks",
        label: "Slides",
        slot: "main",
        async render(ctx) {
          const views = (await ctx.orb?.readViews()) ?? {};
          const decks = (views.decks as SlideDeckRow[]) ?? [];
          const selectedId = ctx.url.searchParams.get("deck");
          const activeDeck =
            decks.find((d) => d.id === selectedId) ?? decks[0] ?? null;
          const actionBase = `/${ctx.siteId}/plugins/slides/decks`;
          const draftSlides = activeDeck
            ? parseSlidesJson(activeDeck.draft_json)
            : [];
          const publishedSlides = activeDeck
            ? parseSlidesJson(activeDeck.published_json)
            : [];
          const isDirty = activeDeck
            ? activeDeck.draft_revision > activeDeck.published_revision
            : false;
          const publicOrigin =
            ctx.siteId === "jack"
              ? ctx.url.origin.replace(/teacms\./i, "")
              : ctx.sitePublicOrigin;
          const publicUrl = activeDeck
            ? `${publicOrigin}/_plugins/slides/deck/${encodeURIComponent(activeDeck.slug)}`
            : "";

          return renderHtml(
            <Stack>
              <Inline>
                <h1>Slides</h1>
                <Badge>{decks.length} decks</Badge>
              </Inline>
              <div mix={workspaceGridStyles}>
                <DeckSidebar
                  decks={decks}
                  activeDeckId={activeDeck?.id ?? null}
                  actionBase={actionBase}
                />
                {!activeDeck ? (
                  <Panel>
                    <Text tone="muted">
                      Create a deck on the left to start building slides.
                    </Text>
                  </Panel>
                ) : (
                  <Stack>
                    <Panel>
                      <Stack>
                        <Inline
                          mix={css({
                            justifyContent: "space-between",
                            alignItems: "center",
                            flexWrap: "wrap",
                          })}
                        >
                          <Inline>
                            <h2 mix={css({ margin: 0 })}>{activeDeck.title}</h2>
                            <Badge>/{activeDeck.slug}</Badge>
                            <Badge>
                              v{activeDeck.published_revision} published
                            </Badge>
                            {isDirty && (
                              <Badge>draft v{activeDeck.draft_revision}</Badge>
                            )}
                          </Inline>
                          <Inline>
                            {isDirty && (
                              <>
                                <form method="post" action={actionBase}>
                                  <input
                                    type="hidden"
                                    name="intent"
                                    value="publish-deck"
                                  />
                                  <input
                                    type="hidden"
                                    name="deckId"
                                    value={activeDeck.id}
                                  />
                                  <Button type="submit" variant="primary">
                                    Publish draft
                                  </Button>
                                </form>
                                <form method="post" action={actionBase}>
                                  <input
                                    type="hidden"
                                    name="intent"
                                    value="discard-draft"
                                  />
                                  <input
                                    type="hidden"
                                    name="deckId"
                                    value={activeDeck.id}
                                  />
                                  <Button type="submit" variant="quiet">
                                    Discard draft
                                  </Button>
                                </form>
                              </>
                            )}
                            <form method="post" action={actionBase}>
                              <input
                                type="hidden"
                                name="intent"
                                value="delete-deck"
                              />
                              <input
                                type="hidden"
                                name="deckId"
                                value={activeDeck.id}
                              />
                              <Button type="submit" variant="quiet">
                                Delete deck
                              </Button>
                            </form>
                          </Inline>
                        </Inline>
                        {isDirty && (
                          <Notice tone="neutral">
                            You have unpublished draft changes. Publish to make
                            them visible to the audience.
                          </Notice>
                        )}
                      </Stack>
                    </Panel>

                    <PresenterPanel
                      deck={activeDeck}
                      publishedSlides={publishedSlides}
                      actionBase={actionBase}
                      publicUrl={publicUrl}
                    />

                    <Panel>
                      <form method="post" action={actionBase}>
                        <input type="hidden" name="intent" value="add-slide" />
                        <input
                          type="hidden"
                          name="deckId"
                          value={activeDeck.id}
                        />
                        <Inline
                          mix={css({ alignItems: "end", flexWrap: "wrap" })}
                        >
                          <label
                            mix={[fieldStyles, css({ flex: "2 1 14rem" })]}
                          >
                            Add slide title
                            <input
                              type="text"
                              name="title"
                              required
                              maxLength={240}
                              placeholder="Slide heading"
                            />
                          </label>
                          <label mix={[fieldStyles, css({ flex: "1 1 8rem" })]}>
                            Kind
                            <select name="kind" value="text">
                              {SLIDE_KINDS.map((kind) => (
                                <option key={kind} value={kind}>
                                  {kind}
                                </option>
                              ))}
                            </select>
                          </label>
                          <Button type="submit" variant="primary">
                            + Add slide
                          </Button>
                        </Inline>
                      </form>
                    </Panel>

                    {draftSlides.map((slide, idx) => (
                      <SlideCardEditor
                        key={slide.id}
                        deckId={activeDeck.id}
                        slide={slide}
                        index={idx}
                        total={draftSlides.length}
                        actionBase={actionBase}
                      />
                    ))}
                  </Stack>
                )}
              </div>
            </Stack>,
          );
        },
        async handleAction(ctx) {
          if (!ctx.orb) return new Response("Missing orb", { status: 500 });
          const form = await ctx.request.formData();
          const intent = String(form.get("intent") ?? "");
          let deckId = String(form.get("deckId") ?? "");

          if (intent === "create-deck") {
            const title = String(form.get("title") ?? "");
            const slug = String(form.get("slug") ?? "");
            const res = await ctx.orb.callRpc(ctx.session, "createDeck", {
              title,
              ...(slug ? { slug } : {}),
            });
            if (res.ok && res.result && typeof res.result === "object") {
              deckId = (res.result as { id?: string }).id ?? "";
            }
          } else if (intent === "delete-deck" && deckId) {
            await ctx.orb.callRpc(ctx.session, "deleteDeck", { id: deckId });
            deckId = "";
          } else if (intent === "add-slide" && deckId) {
            await ctx.orb.callRpc(ctx.session, "addSlide", {
              id: deckId,
              title: String(form.get("title") ?? "New slide"),
              kind: String(form.get("kind") ?? "text"),
            });
          } else if (intent === "update-slide" && deckId) {
            await ctx.orb.callRpc(ctx.session, "updateSlide", {
              id: deckId,
              slideId: String(form.get("slideId") ?? ""),
              kind: String(form.get("kind") ?? "text"),
              title: String(form.get("title") ?? ""),
              body: String(form.get("body") ?? ""),
              media: String(form.get("media") ?? ""),
            });
          } else if (intent === "delete-slide" && deckId) {
            await ctx.orb.callRpc(ctx.session, "deleteSlide", {
              id: deckId,
              slideId: String(form.get("slideId") ?? ""),
            });
          } else if (intent === "move-slide" && deckId) {
            await ctx.orb.callRpc(ctx.session, "moveSlide", {
              id: deckId,
              slideId: String(form.get("slideId") ?? ""),
              direction: String(form.get("direction") ?? "up"),
            });
          } else if (intent === "publish-deck" && deckId) {
            await ctx.orb.callRpc(ctx.session, "publishDeck", { id: deckId });
          } else if (intent === "discard-draft" && deckId) {
            await ctx.orb.callRpc(ctx.session, "discardDraft", { id: deckId });
          } else if (intent === "playback" && deckId) {
            const stepRaw = form.get("step");
            const altRaw = form.get("alternateMode");
            const slideId = String(form.get("slideId") ?? "");
            await ctx.orb.callRpc(ctx.session, "setPlayback", {
              id: deckId,
              ...(slideId ? { slideId } : {}),
              ...(stepRaw !== null ? { step: Number(stepRaw) } : {}),
              ...(altRaw !== null ? { alternateMode: altRaw === "1" } : {}),
            });
          }

          const dest = deckId
            ? `${ctx.url.origin}/${ctx.siteId}/plugins/slides/decks?deck=${encodeURIComponent(deckId)}`
            : `${ctx.url.origin}/${ctx.siteId}/plugins/slides/decks`;
          return Response.redirect(dest, 303);
        },
      },
    ],
  },
});
