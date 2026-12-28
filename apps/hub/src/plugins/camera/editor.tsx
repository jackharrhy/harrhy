import type { ProseComponentRenderer } from "@harrhy/prose";
import { encodeProseAssetSrc } from "@harrhy/prose/markdown";
import { css, on, type Handle } from "remix/component";
import { mountProseNodeComponent } from "../../client/prose-node-ui.tsx";

const PHOTO_VARIANTS = [
  { value: "default", label: "Standard (full-viewport)" },
  { value: "zombie", label: "Zombie (black background)" },
  { value: "dino", label: "Dino insert (terracotta border)" },
  { value: "stickers", label: "Stickers insert (gold border)" },
  { value: "sparkles", label: "Sparkles (✨ flanking)" },
  { value: "trading", label: "Trading card (tilt & zoom)" },
  { value: "wellness", label: "Wellness (with download button)" },
] as const;

const PAIR_VARIANTS = [
  { value: "", label: "Standard pair" },
  { value: "posters", label: "Posters (dark backdrop)" },
  { value: "knobs", label: "Knobs (5:3 spread)" },
  { value: "chris-setup", label: "Chris setup" },
  { value: "planes-double-1", label: "Planes double 1" },
  { value: "planes-double-2", label: "Planes double 2" },
] as const;

const BANNER_VARIANTS = [
  { value: "demo-night-header", label: "Demo Night header card" },
  { value: "demo-night-notice", label: "Demo Night notice" },
  { value: "fly-fest-header", label: "Fly Fest poster header" },
  { value: "fly-fest-notice", label: "Fly Fest red notice" },
  { value: "headstone", label: "Headstone divider (🪦)" },
] as const;

const cameraEditorStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.45rem",
  width: "100%",
  fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
  "& .cam-bar": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5rem",
    minWidth: 0,
  },
  "& .cam-bar-left": {
    display: "flex",
    alignItems: "center",
    gap: "0.4rem",
    minWidth: 0,
    flex: 1,
  },
  "& .cam-badge": {
    display: "inline-flex",
    alignItems: "center",
    padding: "0.12rem 0.42rem",
    borderRadius: "4px",
    fontSize: "0.68rem",
    fontWeight: 650,
    letterSpacing: "0.01em",
    background: "rgba(17, 17, 17, 0.07)",
    color: "#1c1b1a",
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  "& .cam-variant-pill": {
    display: "inline-flex",
    alignItems: "center",
    padding: "0.1rem 0.36rem",
    borderRadius: "999px",
    fontSize: "0.65rem",
    fontWeight: 550,
    background: "rgba(37, 99, 199, 0.1)",
    color: "#1d4ed8",
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  "& .cam-key": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.74rem",
    fontWeight: 600,
    color: "#1c1b1a",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& .cam-actions": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    flexShrink: 0,
  },
  "& .cam-btn": {
    appearance: "none",
    border: "1px solid var(--prose-border, #d8d3cb)",
    background: "var(--prose-surface, #ffffff)",
    color: "var(--prose-ink, #1c1b1a)",
    borderRadius: "4px",
    padding: "0.18rem 0.5rem",
    fontSize: "0.72rem",
    fontWeight: 550,
    lineHeight: 1.3,
    cursor: "pointer",
  },
  "& .cam-btn:hover": {
    background: "rgba(0, 0, 0, 0.04)",
  },
  "& .cam-btn-danger": {
    color: "#b42318",
    borderColor: "rgba(180, 35, 24, 0.25)",
  },
  "& .cam-btn-danger:hover": {
    background: "rgba(180, 35, 24, 0.07)",
  },
  "& .cam-photo-stage": {
    display: "flex",
    alignItems: "center",
    gap: "0.85rem",
    padding: "0.55rem",
    borderRadius: "6px",
    background: "rgba(17, 17, 17, 0.025)",
    border: "1px solid rgba(17, 17, 17, 0.07)",
  },
  "& .cam-photo-stage.is-dark": {
    background: "#0d0d0d",
    borderColor: "#262626",
    color: "rgba(255, 255, 255, 0.85)",
  },
  "& .cam-photo-stage.is-dark .cam-meta-sub": {
    color: "rgba(255, 255, 255, 0.58)",
  },
  "& .cam-thumb-wrap": {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    maxWidth: "220px",
    maxHeight: "150px",
    borderRadius: "4px",
    overflow: "hidden",
    background: "rgba(0, 0, 0, 0.04)",
  },
  "& .cam-thumb-wrap img": {
    display: "block",
    width: "auto",
    height: "auto",
    maxWidth: "220px",
    maxHeight: "150px",
    objectFit: "contain",
  },
  "& .cam-thumb-wrap.is-dino img": {
    border: "3px solid #d27b4f",
  },
  "& .cam-thumb-wrap.is-stickers img": {
    border: "3px solid #dc9400",
  },
  "& .cam-thumb-empty": {
    width: "120px",
    height: "84px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "0.72rem",
    color: "#6f6e69",
    border: "1px dashed #c8c4bc",
    borderRadius: "4px",
  },
  "& .cam-meta": {
    display: "flex",
    flexDirection: "column",
    gap: "0.22rem",
    minWidth: 0,
    flex: 1,
  },
  "& .cam-meta-title": {
    fontSize: "0.84rem",
    fontWeight: 600,
    lineHeight: 1.3,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  "& .cam-meta-sub": {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "0.71rem",
    color: "#575653",
    lineHeight: 1.35,
    wordBreak: "break-word",
  },
  "& .cam-pair-grid": {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "0.65rem",
    padding: "0.55rem",
    borderRadius: "6px",
    background: "rgba(17, 17, 17, 0.025)",
    border: "1px solid rgba(17, 17, 17, 0.07)",
  },
  "& .cam-pair-grid.is-posters": {
    background: "#191c1d",
    borderColor: "#2d3234",
    color: "rgba(255, 255, 255, 0.85)",
  },
  "& .cam-pair-grid.is-posters .cam-meta-sub": {
    color: "rgba(255, 255, 255, 0.58)",
  },
  "& .cam-pair-cell": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "0.3rem",
    minWidth: 0,
  },
  "& .cam-pair-cell img": {
    display: "block",
    width: "auto",
    height: "auto",
    maxWidth: "100%",
    maxHeight: "145px",
    objectFit: "contain",
    borderRadius: "3px",
  },
  "& .cam-banner-demo-header": {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    padding: "0.75rem 0.95rem",
    borderRadius: "6px",
    border: "2px solid #000000",
    boxShadow: "2px 2px 0 0 #000000",
    background: "oklch(96.47% 0.0401 157.79)",
    color: "#111111",
    fontSize: "0.82rem",
    lineHeight: 1.4,
  },
  "& .cam-banner-demo-header strong": {
    fontSize: "1.05rem",
    fontWeight: 700,
  },
  "& .cam-banner-demo-header .cam-def": {
    fontSize: "0.74rem",
    fontStyle: "italic",
    opacity: 0.8,
  },
  "& .cam-banner-demo-notice": {
    padding: "0.6rem 0.85rem",
    borderRadius: "6px",
    background: "rgba(17, 17, 17, 0.03)",
    border: "1px solid rgba(17, 17, 17, 0.08)",
    fontSize: "0.8rem",
    lineHeight: 1.45,
  },
  "& .cam-banner-demo-notice strong": {
    display: "block",
    marginBottom: "0.2rem",
  },
  "& .cam-banner-fly-notice": {
    padding: "0.55rem 0.85rem",
    borderRadius: "6px",
    background: "rgba(255, 0, 0, 0.14)",
    textAlign: "center",
    fontSize: "0.8rem",
    lineHeight: 1.4,
  },
  "& .cam-banner-fly-notice .cam-notice-tag": {
    fontStyle: "italic",
    fontWeight: 600,
    color: "rgba(0, 0, 0, 0.55)",
    fontSize: "0.85rem",
  },
  "& .cam-banner-headstone": {
    textAlign: "center",
    fontSize: "2rem",
    padding: "0.25rem 0",
  },
  "& .cam-drawer": {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "0.35rem 0.55rem",
    padding: "0.55rem",
    borderRadius: "5px",
    border: "1px solid var(--prose-border, #e5e2d8)",
    background: "var(--prose-surface, #ffffff)",
    "@media (max-width: 34rem)": {
      gridTemplateColumns: "1fr",
    },
  },
  "& .cam-field": {
    display: "flex",
    flexDirection: "column",
    gap: "0.14rem",
    minWidth: 0,
  },
  "& .cam-field.is-full": {
    gridColumn: "1 / -1",
  },
  "& .cam-field label": {
    fontSize: "0.68rem",
    fontWeight: 600,
    color: "#575653",
  },
  "& .cam-field input, & .cam-field select": {
    display: "block",
    width: "100%",
    height: "1.8rem",
    boxSizing: "border-box",
    fontFamily: "inherit",
    fontSize: "0.76rem",
    padding: "0.2rem 0.42rem",
    borderRadius: "4px",
    border: "1px solid var(--prose-border, #d8d3cb)",
    background: "#ffffff",
    color: "#1c1b1a",
  },
});

function Field(
  handle: Handle<{
    label: string;
    value: string;
    placeholder?: string;
    full?: boolean;
    onChange: (next: string) => void;
  }>,
) {
  return () => {
    const { label, value, placeholder, full, onChange } = handle.props;
    return (
      <div className={full ? "cam-field is-full" : "cam-field"}>
        <label>{label}</label>
        <input
          type="text"
          value={value}
          placeholder={placeholder}
          mix={on<HTMLInputElement>("change", (e) => {
            onChange(e.currentTarget.value.trim());
          })}
        />
      </div>
    );
  };
}

function SelectField(
  handle: Handle<{
    label: string;
    value: string;
    options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    full?: boolean;
    onChange: (next: string) => void;
  }>,
) {
  return () => {
    const { label, value, options, full, onChange } = handle.props;
    return (
      <div
        className={full ? "cam-field is-full" : "cam-field"}
        mix={on<HTMLDivElement>("change", (e) => {
          const target = e.target as HTMLSelectElement | null;
          if (target && target.tagName === "SELECT") {
            onChange(target.value);
          }
        })}
      >
        <label>{label}</label>
        <select value={value}>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  };
}

interface EditorNodeProps {
  props: Record<string, string>;
  siteId: string;
  updateProps: (patch: Record<string, string>) => void;
  deleteNode: () => void;
}

function CameraPhotoCard(handle: Handle<EditorNodeProps>) {
  let open = false;
  return () => {
    const { props, siteId, updateProps, deleteNode } = handle.props;
    const rawSrc = (props.small || props.full || props.src || "").trim();
    const imgSrc = rawSrc ? encodeProseAssetSrc(rawSrc, siteId) : "";
    const variant = (props.variant || "default").trim();
    const isDark = variant === "zombie";
    const thumbClass =
      variant === "dino"
        ? "cam-thumb-wrap is-dino"
        : variant === "stickers"
          ? "cam-thumb-wrap is-stickers"
          : "cam-thumb-wrap";
    const dims =
      props.fullW && props.fullH ? `${props.fullW}×${props.fullH}` : "";

    return (
      <div mix={cameraEditorStyles}>
        <div className="cam-bar">
          <div className="cam-bar-left">
            <span className="cam-badge">Photo</span>
            <span className="cam-key">{props.key || "untitled"}</span>
            {variant && variant !== "default" ? (
              <span className="cam-variant-pill">{variant}</span>
            ) : null}
          </div>
          <div className="cam-actions">
            <button
              type="button"
              className="cam-btn"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                open = !open;
                void handle.update();
              })}
            >
              {open ? "Hide" : "Edit"}
            </button>
            <button
              type="button"
              className="cam-btn cam-btn-danger"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteNode();
              })}
            >
              Remove
            </button>
          </div>
        </div>

        <div className={isDark ? "cam-photo-stage is-dark" : "cam-photo-stage"}>
          {variant === "sparkles" ? (
            <span aria-hidden="true" style={{ fontSize: "1.4rem" }}>
              ✨
            </span>
          ) : null}
          {imgSrc ? (
            <div className={thumbClass}>
              <img
                src={imgSrc}
                alt={props.alt || props.key || ""}
                loading="lazy"
              />
            </div>
          ) : (
            <div className="cam-thumb-empty">No image set</div>
          )}
          {variant === "sparkles" ? (
            <span aria-hidden="true" style={{ fontSize: "1.4rem" }}>
              ✨
            </span>
          ) : null}
          <div className="cam-meta">
            <div className="cam-meta-title">
              {props.alt || props.key || "Untitled photo"}
            </div>
            {props.exif ? (
              <div className="cam-meta-sub">{props.exif}</div>
            ) : null}
            {dims ? <div className="cam-meta-sub">{dims}</div> : null}
            {variant === "wellness" && props.downloadLabel ? (
              <div className="cam-meta-sub">⬇ {props.downloadLabel}</div>
            ) : null}
          </div>
        </div>

        {open ? (
          <div className="cam-drawer">
            <Field
              label="Key (darkroom URL slug)"
              value={props.key ?? ""}
              onChange={(key) => updateProps({ key })}
            />
            <SelectField
              label="Layout variant"
              value={variant}
              options={PHOTO_VARIANTS}
              onChange={(next) => updateProps({ variant: next })}
            />
            <Field
              label="Alt text"
              value={props.alt ?? ""}
              onChange={(alt) => updateProps({ alt })}
            />
            <Field
              label="EXIF caption"
              value={props.exif ?? ""}
              placeholder="FUJIFILM X-T2 / ISO 400 / f1.2 / 56mm / 1/250s"
              onChange={(exif) => updateProps({ exif })}
            />
            <Field
              label="Gallery image (small)"
              value={props.small ?? ""}
              full
              onChange={(small) => updateProps({ small })}
            />
            <Field
              label="Full-res image (darkroom)"
              value={props.full ?? ""}
              full
              onChange={(full) => updateProps({ full })}
            />
            {variant === "wellness" ? (
              <>
                <Field
                  label="Download URL"
                  value={props.downloadUrl ?? ""}
                  onChange={(downloadUrl) => updateProps({ downloadUrl })}
                />
                <Field
                  label="Download button label"
                  value={props.downloadLabel ?? ""}
                  onChange={(downloadLabel) => updateProps({ downloadLabel })}
                />
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };
}

function CameraPairCard(handle: Handle<EditorNodeProps>) {
  let open = false;
  return () => {
    const { props, siteId, updateProps, deleteNode } = handle.props;
    const variant = (props.variant ?? "").trim();
    const leftRaw = (props.leftSmall || props.leftFull || "").trim();
    const rightRaw = (props.rightSmall || props.rightFull || "").trim();
    const leftSrc = leftRaw ? encodeProseAssetSrc(leftRaw, siteId) : "";
    const rightSrc = rightRaw ? encodeProseAssetSrc(rightRaw, siteId) : "";

    return (
      <div mix={cameraEditorStyles}>
        <div className="cam-bar">
          <div className="cam-bar-left">
            <span className="cam-badge">Photo Pair</span>
            <span className="cam-key">
              {[props.leftKey, props.rightKey].filter(Boolean).join(" + ") ||
                "pair"}
            </span>
            {variant ? (
              <span className="cam-variant-pill">{variant}</span>
            ) : null}
          </div>
          <div className="cam-actions">
            <button
              type="button"
              className="cam-btn"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                open = !open;
                void handle.update();
              })}
            >
              {open ? "Hide" : "Edit"}
            </button>
            <button
              type="button"
              className="cam-btn cam-btn-danger"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteNode();
              })}
            >
              Remove
            </button>
          </div>
        </div>

        <div
          className={
            variant === "posters" ? "cam-pair-grid is-posters" : "cam-pair-grid"
          }
        >
          <div className="cam-pair-cell">
            {leftSrc ? (
              <img
                src={leftSrc}
                alt={props.leftAlt || props.leftKey || ""}
                loading="lazy"
              />
            ) : (
              <div className="cam-thumb-empty">Left image</div>
            )}
            <div className="cam-meta-sub">{props.leftKey || "left"}</div>
          </div>
          <div className="cam-pair-cell">
            {rightSrc ? (
              <img
                src={rightSrc}
                alt={props.rightAlt || props.rightKey || ""}
                loading="lazy"
              />
            ) : (
              <div className="cam-thumb-empty">Right image</div>
            )}
            <div className="cam-meta-sub">{props.rightKey || "right"}</div>
          </div>
        </div>

        {open ? (
          <div className="cam-drawer">
            <SelectField
              label="Pair variant"
              value={variant}
              options={PAIR_VARIANTS}
              full
              onChange={(next) => updateProps({ variant: next })}
            />
            <Field
              label="Left key"
              value={props.leftKey ?? ""}
              onChange={(leftKey) => updateProps({ leftKey })}
            />
            <Field
              label="Right key"
              value={props.rightKey ?? ""}
              onChange={(rightKey) => updateProps({ rightKey })}
            />
            <Field
              label="Left small URL"
              value={props.leftSmall ?? ""}
              onChange={(leftSmall) => updateProps({ leftSmall })}
            />
            <Field
              label="Right small URL"
              value={props.rightSmall ?? ""}
              onChange={(rightSmall) => updateProps({ rightSmall })}
            />
            <Field
              label="Left full URL"
              value={props.leftFull ?? ""}
              onChange={(leftFull) => updateProps({ leftFull })}
            />
            <Field
              label="Right full URL"
              value={props.rightFull ?? ""}
              onChange={(rightFull) => updateProps({ rightFull })}
            />
            <Field
              label="Left EXIF"
              value={props.leftExif ?? ""}
              onChange={(leftExif) => updateProps({ leftExif })}
            />
            <Field
              label="Right EXIF"
              value={props.rightExif ?? ""}
              onChange={(rightExif) => updateProps({ rightExif })}
            />
          </div>
        ) : null}
      </div>
    );
  };
}

function CameraArtistCard(handle: Handle<EditorNodeProps>) {
  let open = false;
  return () => {
    const { props, siteId, updateProps, deleteNode } = handle.props;
    const rawSrc = (props.src || "").trim();
    const imgSrc = rawSrc ? encodeProseAssetSrc(rawSrc, siteId) : "";

    return (
      <div mix={cameraEditorStyles}>
        <div className="cam-bar">
          <div className="cam-bar-left">
            <span className="cam-badge">CD Card</span>
            <span className="cam-key">
              {props.label || props.key || "artist"}
            </span>
          </div>
          <div className="cam-actions">
            <button
              type="button"
              className="cam-btn"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                open = !open;
                void handle.update();
              })}
            >
              {open ? "Hide" : "Edit"}
            </button>
            <button
              type="button"
              className="cam-btn cam-btn-danger"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteNode();
              })}
            >
              Remove
            </button>
          </div>
        </div>

        <div className="cam-photo-stage">
          {imgSrc ? (
            <div className="cam-thumb-wrap" style={{ maxHeight: "100px" }}>
              <img
                src={imgSrc}
                alt={props.alt || props.label || ""}
                loading="lazy"
                style={{ maxHeight: "100px" }}
              />
            </div>
          ) : (
            <div className="cam-thumb-empty">No CD art</div>
          )}
          <div className="cam-meta">
            <div className="cam-meta-title">📷 {props.label || "Untitled"}</div>
            {props.href ? (
              <div className="cam-meta-sub">{props.href}</div>
            ) : null}
          </div>
        </div>

        {open ? (
          <div className="cam-drawer">
            <Field
              label="Label"
              value={props.label ?? ""}
              onChange={(label) => updateProps({ label })}
            />
            <Field
              label="Key"
              value={props.key ?? ""}
              onChange={(key) => updateProps({ key })}
            />
            <Field
              label="Link URL"
              value={props.href ?? ""}
              full
              onChange={(href) => updateProps({ href })}
            />
            <Field
              label="CD artwork URL"
              value={props.src ?? ""}
              full
              onChange={(src) => updateProps({ src })}
            />
          </div>
        ) : null}
      </div>
    );
  };
}

function CameraBannerCard(handle: Handle<EditorNodeProps>) {
  let open = false;
  return () => {
    const { props, siteId, updateProps, deleteNode } = handle.props;
    const variant = (props.variant || "demo-night-header").trim();
    const rawSrc = (props.small || props.full || props.src || "").trim();
    const imgSrc = rawSrc ? encodeProseAssetSrc(rawSrc, siteId) : "";

    return (
      <div mix={cameraEditorStyles}>
        <div className="cam-bar">
          <div className="cam-bar-left">
            <span className="cam-badge">Banner</span>
            <span className="cam-variant-pill">{variant}</span>
            {props.title ? (
              <span className="cam-key">{props.title}</span>
            ) : null}
          </div>
          <div className="cam-actions">
            <button
              type="button"
              className="cam-btn"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                open = !open;
                void handle.update();
              })}
            >
              {open ? "Hide" : "Edit"}
            </button>
            <button
              type="button"
              className="cam-btn cam-btn-danger"
              mix={on<HTMLButtonElement>("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteNode();
              })}
            >
              Remove
            </button>
          </div>
        </div>

        {variant === "demo-night-header" ? (
          <div className="cam-banner-demo-header">
            <strong>{props.title || "Gallery Title"}</strong>
            {props.definition ? (
              <span className="cam-def">{props.definition}</span>
            ) : null}
            {props.body ? <span>{props.body}</span> : null}
            {props.linkHref ? (
              <span>
                {props.linkPrefix ? `${props.linkPrefix} ` : ""}
                <u>{props.linkLabel || props.linkHref}</u>
              </span>
            ) : null}
          </div>
        ) : variant === "demo-night-notice" ? (
          <div className="cam-banner-demo-notice">
            {props.title ? <strong>{props.title}</strong> : null}
            {props.body ? <span>{props.body}</span> : null}
          </div>
        ) : variant === "fly-fest-header" ? (
          <div className="cam-photo-stage">
            {imgSrc ? (
              <div className="cam-thumb-wrap">
                <img src={imgSrc} alt={props.alt || "Poster"} loading="lazy" />
              </div>
            ) : (
              <div className="cam-thumb-empty">Poster</div>
            )}
            <div className="cam-meta">
              <div className="cam-meta-title">
                {props.alt || "Poster Header"}
              </div>
              {props.body ? (
                <div className="cam-meta-sub">
                  {props.body} {props.linkLabel || ""}
                </div>
              ) : null}
            </div>
          </div>
        ) : variant === "fly-fest-notice" ? (
          <div className="cam-banner-fly-notice">
            <div className="cam-notice-tag">{props.title || "NOTICE!"}</div>
            {props.body ? <div>{props.body}</div> : null}
            {props.body2 ? <div>{props.body2}</div> : null}
            <div className="cam-notice-tag">{props.title || "NOTICE!"}</div>
          </div>
        ) : (
          <div className="cam-banner-headstone">{props.title || "🪦"}</div>
        )}

        {open ? (
          <div className="cam-drawer">
            <SelectField
              label="Banner variant"
              value={variant}
              options={BANNER_VARIANTS}
              full
              onChange={(next) => updateProps({ variant: next })}
            />
            {variant !== "fly-fest-header" ? (
              <Field
                label="Title"
                value={props.title ?? ""}
                onChange={(title) => updateProps({ title })}
              />
            ) : null}
            {variant === "demo-night-header" ? (
              <Field
                label="Definition / subtitle"
                value={props.definition ?? ""}
                onChange={(definition) => updateProps({ definition })}
              />
            ) : null}
            {variant !== "headstone" ? (
              <Field
                label="Body text"
                value={props.body ?? ""}
                full
                onChange={(body) => updateProps({ body })}
              />
            ) : null}
            {variant === "fly-fest-notice" ? (
              <Field
                label="Second paragraph"
                value={props.body2 ?? ""}
                full
                onChange={(body2) => updateProps({ body2 })}
              />
            ) : null}
            {variant === "fly-fest-header" ? (
              <>
                <Field
                  label="Poster key"
                  value={props.key ?? ""}
                  onChange={(key) => updateProps({ key })}
                />
                <Field
                  label="Poster alt"
                  value={props.alt ?? ""}
                  onChange={(alt) => updateProps({ alt })}
                />
                <Field
                  label="Poster image (small)"
                  value={props.small ?? ""}
                  full
                  onChange={(small) => updateProps({ small })}
                />
                <Field
                  label="Poster image (full)"
                  value={props.full ?? ""}
                  full
                  onChange={(full) => updateProps({ full })}
                />
              </>
            ) : null}
            {variant === "demo-night-header" ||
            variant === "fly-fest-header" ? (
              <>
                <Field
                  label="Link label"
                  value={props.linkLabel ?? ""}
                  onChange={(linkLabel) => updateProps({ linkLabel })}
                />
                <Field
                  label="Link URL"
                  value={props.linkHref ?? ""}
                  onChange={(linkHref) => updateProps({ linkHref })}
                />
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };
}

export const renderCameraPhotoNode: ProseComponentRenderer = (dom, ctx) =>
  mountProseNodeComponent(
    dom,
    <CameraPhotoCard
      props={{ ...ctx.props }}
      siteId={ctx.siteId}
      updateProps={(patch) => ctx.updateProps({ ...ctx.props, ...patch })}
      deleteNode={ctx.deleteNode}
    />,
  );

export const renderCameraPairNode: ProseComponentRenderer = (dom, ctx) =>
  mountProseNodeComponent(
    dom,
    <CameraPairCard
      props={{ ...ctx.props }}
      siteId={ctx.siteId}
      updateProps={(patch) => ctx.updateProps({ ...ctx.props, ...patch })}
      deleteNode={ctx.deleteNode}
    />,
  );

export const renderCameraCardNode: ProseComponentRenderer = (dom, ctx) =>
  mountProseNodeComponent(
    dom,
    <CameraArtistCard
      props={{ ...ctx.props }}
      siteId={ctx.siteId}
      updateProps={(patch) => ctx.updateProps({ ...ctx.props, ...patch })}
      deleteNode={ctx.deleteNode}
    />,
  );

export const renderCameraBannerNode: ProseComponentRenderer = (dom, ctx) =>
  mountProseNodeComponent(
    dom,
    <CameraBannerCard
      props={{ ...ctx.props }}
      siteId={ctx.siteId}
      updateProps={(patch) => ctx.updateProps({ ...ctx.props, ...patch })}
      deleteNode={ctx.deleteNode}
    />,
  );
