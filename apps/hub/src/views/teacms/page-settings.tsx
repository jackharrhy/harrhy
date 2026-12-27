import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import type { SiteFeatures } from "../../shared/sites.ts";
import type { TeaCmsPageInspectorItem } from "./chrome.tsx";

export * from "./dialog-styles.ts";

export type ProseFormatCommand =
  | "bold"
  | "italic"
  | "heading"
  | "code"
  | "link"
  | "wikilink"
  | "clear-style";

const COMPONENT_DEFAULTS: Record<string, Record<string, string>> = {
  Image: { src: "", alt: "", caption: "" },
  YouTube: { id: "", title: "", credit: "" },
  AudioEmbed: { title: "", url: "", credit: "" },
  Project: {
    image: "/asset/example.webp",
    link: "https://example.com",
    name: "Project Name",
    description: "Short one-line description.",
    date: "2026",
  },
  Feed: { source: "linkblog", limit: "5" },
  FeedTree: { source: "linkblog" },
  Mug: {},
  NowPlaying: {},
  Letterbird: {},
};

const cmsPropsStripStyles = css({
  flexShrink: 0,
  padding: "0.65rem 1.25rem 0.6rem",
  borderBottom: `1px solid ${tokens.border}`,
  display: "flex",
  flexDirection: "column",
  gap: "0.45rem",
});

const cmsTitleInputStyles = css({
  width: "100%",
  boxSizing: "border-box",
  border: "none",
  outline: "none",
  background: "transparent",
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "1.15rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  padding: 0,
});

const cmsPropsRowStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.3fr) auto",
  gap: "0.75rem",
  alignItems: "center",
  "@media (max-width: 42rem)": {
    gridTemplateColumns: "1fr",
  },
});

const cmsPropFieldStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  fontSize: "0.76rem",
  color: tokens.muted,
  "& input, & select": {
    flex: 1,
    minWidth: 0,
    border: "none",
    outline: "none",
    background: tokens.canvas,
    color: tokens.ink,
    fontFamily: tokens.font.mono,
    fontSize: "0.76rem",
    padding: "0.2rem 0.4rem",
    borderRadius: "3px",
  },
  "& input:focus, & select:focus": {
    boxShadow: `0 0 0 1px ${tokens.control.border}`,
  },
});

const cmsFormatBarStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.25rem",
  padding: "0.35rem 1.1rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  "& button, & select": {
    appearance: "none",
    border: "1px solid transparent",
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.75rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button:hover, & select:hover": {
    background: tokens.hoverSurface,
    borderColor: tokens.border,
  },
});

const cmsFormatSepStyles = css({
  width: "1px",
  height: "0.9rem",
  background: tokens.border,
  margin: "0 0.2rem",
});

export interface TeaCmsPageSettingsProps {
  features: SiteFeatures;
  routeId: string;
  title: string;
  subtitle: string;
  visibility: "public" | "private";
  pageInspectors?: TeaCmsPageInspectorItem[];
  pluginComponents?: SitePluginComponentSpec[];
  onTitleInput?: (next: string) => void;
  onPathInput?: (next: string) => void;
  onSubtitleInput?: (next: string) => void;
  onVisibilityChange?: (next: "public" | "private") => void;
  onFormat?: (command: ProseFormatCommand) => void;
  onOpenAssetPicker?: () => void;
  onTextColorChange?: (color: string) => void;
  onTextSizeChange?: (size: string) => void;
  onTextFontChange?: (fontFamily: string) => void;
  onInsertComponent?: (
    name: string,
    defaultProps: Record<string, string>,
  ) => void;
}

export function TeaCmsPageSettings(handle: Handle<TeaCmsPageSettingsProps>) {
  let textColor = "#6495ed";

  return () => {
    const props = handle.props;
    const isObsidian = props.features.obsidianSync;
    const pluginSpecsByName = new Map(
      (props.pluginComponents ?? []).map((comp) => [comp.name, comp]),
    );

    return (
      <>
        <div mix={cmsPropsStripStyles}>
          <input
            id="page-title"
            value={props.title}
            placeholder="Untitled"
            aria-label="Title"
            mix={[
              cmsTitleInputStyles,
              on("input", (e) => props.onTitleInput?.(e.currentTarget.value)),
            ]}
          />
          <div mix={cmsPropsRowStyles}>
            <label mix={cmsPropFieldStyles}>
              <span>path</span>
              <input
                id="page-path"
                value={props.routeId}
                mix={on("input", (e) =>
                  props.onPathInput?.(e.currentTarget.value),
                )}
              />
            </label>
            <label mix={cmsPropFieldStyles}>
              <span>desc</span>
              <input
                id="page-subtitle"
                value={props.subtitle}
                placeholder="Optional description"
                mix={on("input", (e) =>
                  props.onSubtitleInput?.(e.currentTarget.value),
                )}
              />
            </label>
            <label
              mix={[
                cmsPropFieldStyles,
                on("change", (e) => {
                  if (!(e.target instanceof HTMLSelectElement)) return;
                  const val =
                    e.target.value === "private" ? "private" : "public";
                  props.onVisibilityChange?.(val);
                }),
              ]}
            >
              <span>access</span>
              <select
                id="page-visibility"
                aria-label="Page visibility"
                value={props.visibility}
              >
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </label>
          </div>
        </div>

        {(props.pageInspectors ?? []).length > 0 && (
          <div
            mix={css({
              padding: "0.35rem 1.1rem",
              borderBottom: `1px solid ${tokens.border}`,
              background: tokens.surface,
              fontSize: "0.75rem",
              color: tokens.muted,
              display: "flex",
              flexWrap: "wrap",
              gap: "0.5rem",
              alignItems: "center",
            })}
          >
            {(props.pageInspectors ?? []).map((insp) => (
              <span key={insp.id}>
                <strong>{insp.label}:</strong> {insp.text}
              </span>
            ))}
          </div>
        )}

        <div
          mix={[
            cmsFormatBarStyles,
            on("change", (e) => {
              if (!(e.target instanceof HTMLSelectElement)) return;
              const select = e.target;
              if (select.id === "prose-style-size" && select.value) {
                props.onTextSizeChange?.(select.value);
                select.value = "";
              } else if (select.id === "prose-style-font" && select.value) {
                props.onTextFontChange?.(select.value);
                select.value = "";
              } else if (
                select.id === "component-insert-select" &&
                select.value
              ) {
                const name = select.value;
                const pluginSpec = pluginSpecsByName.get(name);
                const defaults =
                  pluginSpec?.defaultProps ?? COMPONENT_DEFAULTS[name] ?? {};
                props.onInsertComponent?.(name, defaults);
                select.value = "";
              }
            }),
          ]}
          role="toolbar"
          aria-label="Insert"
        >
          <button
            type="button"
            data-fmt="bold"
            title="Bold"
            mix={on("click", () => props.onFormat?.("bold"))}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            data-fmt="italic"
            title="Italic"
            mix={on("click", () => props.onFormat?.("italic"))}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            data-fmt="heading"
            title="Heading"
            mix={on("click", () => props.onFormat?.("heading"))}
          >
            H2
          </button>
          {isObsidian && (
            <button
              type="button"
              data-fmt="code"
              title="Inline code"
              mix={on("click", () => props.onFormat?.("code"))}
            >
              {"<>"}
            </button>
          )}
          <span mix={cmsFormatSepStyles} />
          <button
            type="button"
            data-fmt="link"
            title="Link"
            mix={on("click", () => props.onFormat?.("link"))}
          >
            Link
          </button>
          {isObsidian && (
            <button
              type="button"
              data-fmt="wikilink"
              title="Wikilink"
              mix={on("click", () => props.onFormat?.("wikilink"))}
            >
              {"[[Note]]"}
            </button>
          )}
          <button
            type="button"
            id="asset-picker-open"
            title="Browse & insert media"
            mix={on("click", () => props.onOpenAssetPicker?.())}
          >
            Media…
          </button>
          {props.features.riso && (
            <>
              <span mix={cmsFormatSepStyles} />
              <input
                id="prose-style-color"
                type="color"
                value={textColor}
                title="Text color"
                aria-label="Text color"
                mix={[
                  css({
                    width: "1.6rem",
                    height: "1.45rem",
                    padding: "0.08rem",
                    border: `1px solid ${tokens.border}`,
                    borderRadius: "4px",
                    background: "transparent",
                    cursor: "pointer",
                  }),
                  on("change", (e) => {
                    textColor = e.currentTarget.value;
                    props.onTextColorChange?.(textColor);
                    handle.update();
                  }),
                ]}
              />
              <select
                id="prose-style-size"
                aria-label="Text size"
                title="Text size"
                value=""
              >
                <option value="">Size…</option>
                <option value="0.85rem">Small</option>
                <option value="1rem">Normal</option>
                <option value="1.4rem">Large</option>
                <option value="2rem">Huge</option>
              </select>
              <select
                id="prose-style-font"
                aria-label="Font family"
                title="Font family"
                value=""
              >
                <option value="">Font…</option>
                <option value="math">Math</option>
                <option value="Georgia, serif">Serif</option>
                <option value="ui-monospace, monospace">Mono</option>
                <option value="cursive">Cursive</option>
              </select>
              <button
                type="button"
                data-fmt="clear-style"
                title="Clear text style"
                mix={on("click", () => props.onFormat?.("clear-style"))}
              >
                Reset
              </button>
              <span mix={cmsFormatSepStyles} />
              <button
                id="easel-toggle-btn"
                type="button"
                aria-pressed="false"
                title="Toggle Adornment Easel"
              >
                Easel
              </button>
            </>
          )}
          <span mix={cmsFormatSepStyles} />
          <select
            id="component-insert-select"
            aria-label="Insert component"
            value=""
          >
            <option value="">+ Insert…</option>
            <option value="Image">Image</option>
            <option value="YouTube">YouTube Video</option>
            <option value="AudioEmbed">Audio Embed</option>
            {isObsidian && (
              <>
                <option value="Project">Project card</option>
                <option value="Feed">Feed (recent posts)</option>
                <option value="FeedTree">FeedTree (archive)</option>
                <option value="Mug">Mug (3D cuppa)</option>
                <option value="NowPlaying">NowPlaying (Last.fm)</option>
                <option value="Letterbird">Letterbird (contact)</option>
              </>
            )}
            {(props.pluginComponents ?? []).map((comp) => (
              <option key={comp.name} value={comp.name}>
                {comp.label}
              </option>
            ))}
          </select>
        </div>
      </>
    );
  };
}
