import { css, type RemixNode } from "remix/component";
import type { GuestbookEntryRow } from "../plugins/spaces.ts";
import { parseYouTubeInput } from "../shared/sites.ts";

const pluginFormStyles = css({
  margin: "1.5rem 0",
  padding: "1.25rem 1.4rem",
  border: "1px solid currentColor",
  borderRadius: "6px",
  maxWidth: "36rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  "& h2, & h3": {
    margin: "0 0 0.25rem",
    fontSize: "1.15rem",
  },
  "& label": {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    fontSize: "0.86rem",
  },
  "& input, & textarea": {
    font: "inherit",
    fontSize: "0.94rem",
    padding: "0.45rem 0.6rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    background: "transparent",
    color: "inherit",
    boxSizing: "border-box",
    width: "100%",
  },
  "& button[type='submit']": {
    alignSelf: "flex-start",
    font: "inherit",
    fontSize: "0.9rem",
    fontWeight: 600,
    padding: "0.5rem 1rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
  },
  "& .hp-field": {
    position: "absolute",
    left: "-9999px",
    width: "1px",
    height: "1px",
    opacity: 0,
    pointerEvents: "none",
  },
  "& .plugin-notice": {
    padding: "0.55rem 0.75rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
    fontSize: "0.88rem",
    fontWeight: 500,
  },
});

const guestbookListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  margin: "1rem 0 1.5rem",
  maxWidth: "36rem",
  "& article": {
    padding: "0.85rem 1rem",
    border: "1px solid currentColor",
    borderRadius: "5px",
  },
  "& header": {
    display: "flex",
    justifyContent: "space-between",
    gap: "0.5rem",
    fontSize: "0.84rem",
    marginBottom: "0.35rem",
    opacity: 0.85,
  },
  "& p": {
    margin: 0,
    whiteSpace: "pre-wrap",
    lineHeight: 1.5,
  },
});

const risoFigureStyles = css({
  margin: "1.25rem 0",
  display: "inline-flex",
  flexDirection: "column",
  gap: "0.4rem",
  maxWidth: "100%",
  "& .riso-frame": {
    position: "relative",
    display: "inline-block",
    maxWidth: "100%",
  },
  "& .riso-frame[data-adornment='frame']": {
    border: "4px solid currentColor",
    padding: "0.35rem",
  },
  "& .riso-frame[data-adornment='polaroid']": {
    padding: "0.5rem 0.5rem 1.6rem",
    background: "#ffffff",
    color: "#222222",
    boxShadow: "0 2px 10px rgb(0 0 0 / 0.14)",
  },
  "& .riso-frame[data-adornment='stamp']": {
    border: "2px dashed currentColor",
    padding: "0.45rem",
  },
  "& .riso-frame[data-adornment='tape']::before": {
    content: '""',
    position: "absolute",
    top: "-8px",
    left: "50%",
    transform: "translateX(-50%) rotate(-2deg)",
    width: "54px",
    height: "15px",
    background: "rgb(235 224 190 / 0.82)",
    border: "1px solid rgb(180 165 120 / 0.45)",
    zIndex: 2,
  },
  "& .riso-frame[data-riso='true'] img, & .riso-frame[data-riso='blue'] img": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.55) hue-rotate(200deg) saturate(2.1)",
  },
  "& .riso-frame[data-riso='pink'] img": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.6) hue-rotate(290deg) saturate(2.8)",
  },
  "& .riso-frame[data-riso='sunflower'] img": {
    filter:
      "grayscale(1) contrast(1.1) sepia(0.85) hue-rotate(5deg) saturate(2.4)",
  },
  "& .riso-frame[data-riso='teal'] img": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.6) hue-rotate(140deg) saturate(2.2)",
  },
  "& .riso-frame[data-riso='red'] img": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.75) hue-rotate(325deg) saturate(2.8)",
  },
  "& .riso-frame[data-riso='mint'] img": {
    filter:
      "grayscale(1) contrast(1.08) sepia(0.5) hue-rotate(115deg) saturate(1.9)",
  },
  "& .riso-placed-adornment-img": {
    position: "absolute",
    pointerEvents: "none",
    zIndex: 3,
  },
  "& .riso-placed-tape-png": {
    height: "2rem",
    maxHeight: "2rem",
    width: "auto",
  },
  "& .riso-placed-sticker": {
    position: "absolute",
    pointerEvents: "none",
    zIndex: 3,
    userSelect: "none",
  },
  "& .riso-placed-sticker.sticker-tape": {
    width: "46px",
    height: "14px",
    background: "rgb(235 224 190 / 0.85)",
    border: "1px solid rgb(180 165 120 / 0.45)",
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.08)",
  },
  "& .riso-placed-sticker.sticker-stamp": {
    fontSize: "1.45rem",
    lineHeight: 1,
    color: "#494566",
    textShadow: "0 1px 0 rgb(255 255 255 / 0.7)",
  },
  "& .riso-placed-sticker.sticker-seal": {
    width: "28px",
    height: "28px",
    borderRadius: "999px",
    background: "#c83e4d",
    color: "#fff5f5",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "0.95rem",
    boxShadow: "0 2px 5px rgb(0 0 0 / 0.25)",
  },
  "& .riso-placed-sticker.sticker-heart": {
    fontSize: "1.3rem",
    lineHeight: 1,
    color: "#e84855",
  },
  "& img": {
    display: "block",
    maxWidth: "100%",
    height: "auto",
  },
  "& .riso-corner-label": {
    position: "absolute",
    left: "0.6rem",
    bottom: "0.6rem",
    padding: "0.18rem 0.5rem",
    background: "rgb(20 20 26 / 0.85)",
    color: "#ffffff",
    fontSize: "0.75rem",
    letterSpacing: "0.02em",
    borderRadius: "3px",
  },
  "& figcaption": {
    fontSize: "0.86rem",
    opacity: 0.8,
  },
});

const embedBoxStyles = css({
  margin: "1.25rem 0",
  "& iframe": {
    width: "100%",
    minHeight: "18rem",
    border: "1px solid currentColor",
    borderRadius: "4px",
  },
  "& .embed-title": {
    fontWeight: 600,
    marginBottom: "0.35rem",
  },
  "& .embed-credit": {
    fontSize: "0.84rem",
    opacity: 0.78,
    marginTop: "0.3rem",
  },
});

export interface PublicPluginRenderContext {
  routeId: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
}

function parseLayerStyle(raw?: string): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const decl of raw.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const k = decl
      .slice(0, idx)
      .trim()
      .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    const v = decl.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function renderPublicPluginComponent(
  name: string,
  props: Record<string, string>,
  ctx: PublicPluginRenderContext,
): RemixNode | null {
  if (name === "RisoImage") {
    const src = props.src ?? "";
    const alt = props.alt || props.label || props.caption || "";
    const width = props.width ? Number(props.width) : undefined;
    const risoInk =
      props.riso && props.riso !== "false"
        ? props.riso === "true"
          ? "blue"
          : props.riso
        : "";
    const adornment = props.adornment ?? "";
    const label = props.label ?? "";
    const caption = props.caption ?? "";
    const rotate = props.rotate ? Number(props.rotate) : 0;
    const borderStyle = props.borderStyle ?? "";
    const borderColor = props.borderColor ?? "cornflowerblue";
    const borderWidth =
      props.borderWidth || (borderStyle === "ridge" ? "1.25rem" : "2px");
    const align = props.align ?? "";
    let stickers: Array<{
      id: string;
      kind: string;
      x: number;
      y: number;
      rot?: number;
      imgSrc?: string;
      filter?: string;
    }> = [];
    if (props.stickers) {
      try {
        const parsed = JSON.parse(props.stickers) as unknown;
        if (Array.isArray(parsed)) {
          stickers = parsed as typeof stickers;
        }
      } catch {
        // Ignore malformed stickers
      }
    }
    let adornments: Array<{ src: string; style?: string }> = [];
    if (props.adornments) {
      try {
        const parsed = JSON.parse(props.adornments) as unknown;
        if (Array.isArray(parsed)) {
          adornments = parsed as typeof adornments;
        }
      } catch {
        // Ignore malformed adornments
      }
    }
    const stickerMeta: Record<string, { glyph: string; cls: string }> = {
      "tape-strip": { glyph: "", cls: "sticker-tape" },
      star: { glyph: "✦", cls: "sticker-stamp" },
      note: { glyph: "♪", cls: "sticker-stamp" },
      seal: { glyph: "✿", cls: "sticker-seal" },
      heart: { glyph: "♥", cls: "sticker-heart" },
    };
    if (!src) return null;
    const imgStyle: Record<string, string> = {};
    if (width && Number.isFinite(width)) imgStyle.width = `${width}px`;
    if (borderStyle) {
      imgStyle.border = `${borderWidth} ${borderStyle} ${borderColor}`;
      imgStyle.boxSizing = "border-box";
    }
    const frameStyle =
      Number.isFinite(rotate) && rotate !== 0
        ? { transform: `rotate(${rotate}deg)` }
        : undefined;
    const figureStyle =
      align === "center"
        ? { marginInline: "auto", alignItems: "center" }
        : undefined;
    return (
      <figure mix={risoFigureStyles} style={figureStyle}>
        <div
          className="riso-frame"
          data-adornment={adornment || undefined}
          data-riso={risoInk || undefined}
          style={frameStyle}
        >
          <img
            src={src}
            alt={alt}
            loading="lazy"
            style={Object.keys(imgStyle).length > 0 ? imgStyle : undefined}
          />
          {adornments.map((layer, idx) => (
            <img
              key={`adorn-${idx}`}
              src={layer.src}
              alt=""
              className="riso-placed-adornment-img"
              style={parseLayerStyle(layer.style)}
              aria-hidden="true"
            />
          ))}
          {stickers.map((st) => {
            if (st.imgSrc) {
              return (
                <img
                  key={st.id}
                  src={st.imgSrc}
                  alt=""
                  className="riso-placed-sticker riso-placed-tape-png"
                  style={{
                    left: `${st.x}%`,
                    top: `${st.y}%`,
                    transform: `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`,
                    filter: st.filter,
                  }}
                  aria-hidden="true"
                />
              );
            }
            const meta = stickerMeta[st.kind] ?? {
              glyph: "✦",
              cls: "sticker-stamp",
            };
            return (
              <span
                key={st.id}
                className={`riso-placed-sticker ${meta.cls}`}
                style={{
                  left: `${st.x}%`,
                  top: `${st.y}%`,
                  transform: `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`,
                }}
                aria-hidden="true"
              >
                {meta.glyph}
              </span>
            );
          })}
          {label && <span className="riso-corner-label">{label}</span>}
        </div>
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    );
  }

  if (name === "YouTube") {
    const yt = parseYouTubeInput(props.id || props.url);
    if (!yt) return null;
    const startSec = props.start ? Number(props.start) : yt.start;
    const embedSrc =
      startSec && Number.isFinite(startSec) && startSec > 0
        ? `https://www.youtube-nocookie.com/embed/${yt.id}?start=${Math.floor(startSec)}`
        : yt.embedUrl;
    const customTitle =
      props.title && props.title.trim().toLowerCase() !== "youtube video player"
        ? props.title
        : "";
    return (
      <figure mix={embedBoxStyles}>
        {customTitle && <div className="embed-title">{customTitle}</div>}
        <iframe
          src={embedSrc}
          title={customTitle || "YouTube video"}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          style={{ aspectRatio: "16 / 9", height: "auto" }}
        />
        {props.credit && (
          <figcaption className="embed-credit">{props.credit}</figcaption>
        )}
      </figure>
    );
  }

  if (name === "AudioEmbed") {
    const url = props.url ?? "";
    if (!url) return null;
    const yt = parseYouTubeInput(url);
    if (yt) {
      return renderPublicPluginComponent(
        "YouTube",
        {
          id: yt.id,
          start: yt.start ? String(yt.start) : "",
          title: props.title ?? "",
          credit: props.credit ?? "",
        },
        ctx,
      );
    }
    return (
      <div mix={embedBoxStyles}>
        {props.title && <div className="embed-title">{props.title}</div>}
        <iframe
          src={url}
          title={props.title || "Embedded media"}
          loading="lazy"
          allow="autoplay; encrypted-media; fullscreen"
        />
        {props.credit && <div className="embed-credit">{props.credit}</div>}
      </div>
    );
  }

  if (name === "ContactForm") {
    const heading = props.heading || "Get in touch";
    const buttonLabel = props.buttonLabel || "Send message";
    const sent = ctx.searchParams?.get("contactSent") === "1";
    const err = ctx.searchParams?.get("contactError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    return (
      <form
        method="post"
        action="/_plugins/contact-form/submit"
        mix={pluginFormStyles}
      >
        <h3>{heading}</h3>
        {sent && (
          <div className="plugin-notice" role="status">
            Thanks — your message has been sent.
          </div>
        )}
        {err && (
          <div className="plugin-notice" role="alert">
            {err}
          </div>
        )}
        <input type="hidden" name="returnTo" value={returnTo} />
        <label className="hp-field" aria-hidden="true">
          Leave this blank
          <input type="text" name="_hp" tabIndex={-1} autoComplete="off" />
        </label>
        <label>
          Name
          <input type="text" name="name" required maxLength={120} />
        </label>
        <label>
          Email
          <input type="email" name="email" required maxLength={200} />
        </label>
        <label>
          Subject
          <input type="text" name="subject" maxLength={200} />
        </label>
        <label>
          Message
          <textarea name="message" rows={5} required maxLength={5000} />
        </label>
        <button type="submit">{buttonLabel}</button>
      </form>
    );
  }

  if (name === "Guestbook") {
    const heading = props.heading || "Guestbook";
    const placeholder = props.placeholder || "Leave a note…";
    const signed = ctx.searchParams?.get("guestbookSigned") === "1";
    const err = ctx.searchParams?.get("guestbookError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    const approved = (ctx.guestbookEntries ?? []).filter(
      (e) => e.status === "approved",
    );
    return (
      <section>
        <form
          method="post"
          action="/_plugins/guestbook/sign"
          mix={pluginFormStyles}
        >
          <h3>{heading}</h3>
          {signed && (
            <div className="plugin-notice" role="status">
              Thanks for signing! Your note will appear once approved.
            </div>
          )}
          {err && (
            <div className="plugin-notice" role="alert">
              {err}
            </div>
          )}
          <input type="hidden" name="returnTo" value={returnTo} />
          <label className="hp-field" aria-hidden="true">
            Leave this blank
            <input type="text" name="_hp" tabIndex={-1} autoComplete="off" />
          </label>
          <label>
            Your name
            <input type="text" name="author" required maxLength={80} />
          </label>
          <label>
            Website (optional)
            <input
              type="url"
              name="website"
              placeholder="https://"
              maxLength={200}
            />
          </label>
          <label>
            Note
            <textarea
              name="message"
              rows={3}
              required
              maxLength={1000}
              placeholder={placeholder}
            />
          </label>
          <button type="submit">Sign guestbook</button>
        </form>

        {approved.length > 0 && (
          <div mix={guestbookListStyles}>
            {approved.map((entry) => (
              <article key={entry.id}>
                <header>
                  <strong>
                    {entry.website ? (
                      <a
                        href={entry.website}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {entry.author}
                      </a>
                    ) : (
                      entry.author
                    )}
                  </strong>
                  <span>
                    {new Date(entry.created_at).toLocaleDateString("en-CA")}
                  </span>
                </header>
                <p>{entry.message}</p>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  return null;
}
