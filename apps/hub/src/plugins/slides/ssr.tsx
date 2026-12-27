import { css, type Handle } from "remix/component";
import { tokens } from "@harrhy/ui/theme";
import { isSafeSlideMediaUrl, parseSlidesJson, type Slide } from "./deck.ts";
import type { SlideDeckRow } from "./orb.ts";

const stageFrameStyles = css({
  width: "min(100vw, calc((100svh - 3.5rem) * 16 / 9))",
  aspectRatio: "16 / 9",
  containerType: "size",
  overflow: "clip",
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  padding: "6cqh 7cqw",
  boxSizing: "border-box",
  "&[data-poster='1']": {
    alignItems: "center",
    textAlign: "center",
  },
  "& h1": {
    margin: 0,
    fontSize: "clamp(2.4cqw, min(7.2cqw, 11cqh), 9.5cqw)",
    lineHeight: 1.04,
    letterSpacing: "-0.03em",
    textWrap: "balance",
    maxInlineSize: "18ch",
  },
  "&[data-stretch='1'] h1": {
    transform: "scaleY(1.12)",
    letterSpacing: "-0.04em",
  },
  "& .slide-body": {
    margin: "1.1em 0 0",
    fontSize: "clamp(1.35cqw, min(2.6cqw, 4.2cqh), 3.4cqw)",
    lineHeight: 1.38,
    maxInlineSize: "48ch",
    whiteSpace: "pre-wrap",
  },
  "& .slide-media": {
    marginTop: "3cqh",
    maxHeight: "56cqh",
    maxWidth: "100%",
    objectFit: "contain",
    borderRadius: "4px",
  },
});

const audienceShellStyles = css({
  margin: 0,
  minHeight: "100svh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.75rem",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  padding: "0.75rem",
  boxSizing: "border-box",
});

const audienceControlsStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.65rem",
  fontSize: "0.86rem",
  color: tokens.muted,
  "& a": {
    color: tokens.ink,
    textDecoration: "none",
    padding: "0.3rem 0.65rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.surface,
  },
  "& a[aria-disabled='true']": {
    opacity: 0.4,
    pointerEvents: "none",
  },
});

const embedCardStyles = css({
  margin: "1.5rem 0",
  padding: "1.25rem",
  border: "1px solid currentColor",
  borderRadius: "6px",
  display: "flex",
  flexDirection: "column",
  gap: "0.65rem",
  "& .embed-meta": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "0.75rem",
    fontSize: "0.86rem",
  },
});

function SlideStage(
  handle: Handle<{
    slide: Slide;
    alternateMode?: boolean;
  }>,
) {
  return () => {
    const { slide, alternateMode } = handle.props;
    const isPoster = slide.kind === "poster" || slide.kind === "stretch";
    const isStretch = slide.kind === "stretch";
    const hasSafeMedia = isSafeSlideMediaUrl(slide.media);

    return (
      <section
        mix={stageFrameStyles}
        data-kind={slide.kind}
        data-poster={isPoster ? "1" : "0"}
        data-stretch={isStretch ? "1" : "0"}
        data-alternate={alternateMode ? "1" : "0"}
      >
        <h1>{slide.title}</h1>
        {slide.body.trim() && <p className="slide-body">{slide.body}</p>}
        {slide.kind === "image" && hasSafeMedia && (
          <img
            className="slide-media"
            src={slide.media}
            alt={slide.title || "Slide image"}
          />
        )}
        {slide.kind === "video" && hasSafeMedia && (
          <video
            className="slide-media"
            src={slide.media}
            controls
            playsInline
          />
        )}
      </section>
    );
  };
}

export function SlidesAudiencePage(
  handle: Handle<{
    deck: SlideDeckRow;
    slideIndex: number;
    slides: Slide[];
  }>,
) {
  return () => {
    const { deck, slideIndex, slides } = handle.props;
    const safeIdx = Math.min(
      Math.max(0, slideIndex),
      Math.max(0, slides.length - 1),
    );
    const current = slides[safeIdx];
    const prev = safeIdx > 0 ? slides[safeIdx - 1] : null;
    const next = safeIdx < slides.length - 1 ? slides[safeIdx + 1] : null;
    const baseHref = `/_plugins/slides/deck/${encodeURIComponent(deck.slug)}`;

    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{deck.title}</title>
        </head>
        <body mix={audienceShellStyles}>
          <main aria-label={deck.title}>
            {current ? (
              <SlideStage
                slide={current}
                alternateMode={deck.alternate_mode === 1}
              />
            ) : (
              <p>This deck has no published slides yet.</p>
            )}
          </main>
          <nav mix={audienceControlsStyles} aria-label="Slide navigation">
            <a
              href={
                prev ? `${baseHref}?slide=${encodeURIComponent(prev.id)}` : "#"
              }
              aria-disabled={prev ? undefined : "true"}
            >
              Prev
            </a>
            <span>
              {slides.length > 0
                ? `${safeIdx + 1} / ${slides.length}`
                : "0 / 0"}
            </span>
            <a
              href={
                next ? `${baseHref}?slide=${encodeURIComponent(next.id)}` : "#"
              }
              aria-disabled={next ? undefined : "true"}
            >
              Next
            </a>
            <a href={baseHref}>Live</a>
          </nav>
        </body>
      </html>
    );
  };
}

export function SlidesDeckPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: {
      slideDecks?: SlideDeckRow[];
    };
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const slug = (props.slug ?? "").trim();
    const deck = (ctx.slideDecks ?? []).find((d) => d.slug === slug);
    const title = props.title || deck?.title || slug || "Slides";
    const slides = deck ? parseSlidesJson(deck.published_json) : [];
    const cover = slides[0];
    const deckHref = slug
      ? `/_plugins/slides/deck/${encodeURIComponent(slug)}`
      : "";

    return (
      <section mix={embedCardStyles}>
        <div className="embed-meta">
          <strong>{title}</strong>
          <span>
            {slides.length} {slides.length === 1 ? "slide" : "slides"}
          </span>
        </div>
        {cover && <SlideStage slide={cover} />}
        {deckHref && (
          <div>
            <a href={deckHref}>Open presentation →</a>
          </div>
        )}
      </section>
    );
  };
}
