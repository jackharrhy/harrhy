import { css, type Handle } from "remix/component";
import { resolveRisoImageLayout } from "../../shared/component-layout.ts";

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
  "& .riso-frame[data-riso='true'] img.riso-photo, & .riso-frame[data-riso='blue'] img.riso-photo":
    {
      filter:
        "grayscale(1) contrast(1.15) sepia(0.55) hue-rotate(200deg) saturate(2.1)",
    },
  "& .riso-frame[data-riso='pink'] img.riso-photo": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.6) hue-rotate(290deg) saturate(2.8)",
  },
  "& .riso-frame[data-riso='sunflower'] img.riso-photo": {
    filter:
      "grayscale(1) contrast(1.1) sepia(0.85) hue-rotate(5deg) saturate(2.4)",
  },
  "& .riso-frame[data-riso='teal'] img.riso-photo": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.6) hue-rotate(140deg) saturate(2.2)",
  },
  "& .riso-frame[data-riso='red'] img.riso-photo": {
    filter:
      "grayscale(1) contrast(1.15) sepia(0.75) hue-rotate(325deg) saturate(2.8)",
  },
  "& .riso-frame[data-riso='mint'] img.riso-photo": {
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

export function RisoImagePublic(
  handle: Handle<{ props: Record<string, string> }>,
) {
  return () => {
    const { props } = handle.props;
    const {
      src,
      alt,
      width,
      risoInk,
      adornment,
      label,
      caption,
      rotate,
      borderCss,
      align,
      stickers,
      adornments,
    } = resolveRisoImageLayout(props);
    const stickerMeta: Record<string, { glyph: string; cls: string }> = {
      "tape-strip": { glyph: "", cls: "sticker-tape" },
      star: { glyph: "✦", cls: "sticker-stamp" },
      note: { glyph: "♪", cls: "sticker-stamp" },
      seal: { glyph: "✿", cls: "sticker-seal" },
      heart: { glyph: "♥", cls: "sticker-heart" },
    };
    if (!src) return null;
    const imgStyle: Record<string, string> = {};
    if (width) imgStyle.width = `${width}px`;
    if (borderCss) {
      imgStyle.border = borderCss;
      imgStyle.boxSizing = "border-box";
    }
    const frameStyle =
      rotate !== 0 ? { transform: `rotate(${rotate}deg)` } : undefined;
    const figureStyle =
      align === "center"
        ? {
            display: "flex",
            width: "100%",
            marginInline: "auto",
            alignItems: "center",
          }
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
            className="riso-photo"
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
  };
}
