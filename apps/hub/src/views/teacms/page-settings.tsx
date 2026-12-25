import { Inline, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import type { SitePluginComponentSpec } from "@harrhy/teacms/plugins";
import { css, type Handle } from "remix/component";
import type { GardenNote } from "../../shared/garden.ts";
import type { SiteKit } from "../../shared/sites.ts";
import type { TeaCmsPageInspectorItem } from "./chrome.tsx";
import {
  cmsIconBtnStyles,
  cmsSaveBtnStyles,
  cmsSearchInputStyles,
  cmsSidebarToolbarStyles,
  cmsTopLinkStyles,
} from "./styles.ts";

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
    border: `1px solid transparent`,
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

const cmsContextMenuStyles = css({
  position: "fixed",
  zIndex: 60,
  minWidth: "11.5rem",
  padding: "0.25rem",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  boxShadow: "0 10px 28px rgb(0 0 0 / 0.16)",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  "&[hidden]": {
    display: "none !important",
  },
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.ink,
    fontFamily: tokens.font.ui,
    fontSize: "0.8rem",
    textAlign: "left",
    padding: "0.35rem 0.55rem",
    borderRadius: "4px",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  },
  "& button:hover": {
    background: tokens.hoverSurface,
  },
  "& button[data-danger='true']": {
    color: tokens.danger,
  },
  "& button[data-danger='true']:hover": {
    background: tokens.dangerSurface,
  },
  "& hr": {
    border: "none",
    borderTop: `1px solid ${tokens.border}`,
    margin: "0.2rem 0",
  },
});

const cmsConfirmDialogStyles = css({
  width: "min(26rem, 90vw)",
  padding: "1.25rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
  "& h2": {
    margin: "0 0 0.5rem",
    fontSize: "1rem",
    fontWeight: 700,
  },
  "& p": {
    margin: "0 0 1.1rem",
    fontSize: "0.85rem",
    color: tokens.muted,
    lineHeight: 1.5,
  },
});

const cmsDangerBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.danger}`,
  background: tokens.danger,
  color: tokens.onDanger,
  fontFamily: tokens.font.ui,
  fontSize: "0.8rem",
  fontWeight: 600,
  padding: "0.35rem 0.75rem",
  borderRadius: "4px",
  cursor: "pointer",
  "&:hover": {
    opacity: 0.9,
  },
  "&:disabled": {
    opacity: 0.55,
    cursor: "wait",
  },
});

const cmsAssetDialogStyles = css({
  width: "min(52rem, 92vw)",
  maxHeight: "82dvh",
  padding: 0,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: "0 16px 48px rgb(0 0 0 / 0.18)",
  "&::backdrop": {
    background: "rgb(29 27 25 / 0.35)",
  },
});

const cmsAssetGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(8.5rem, 1fr))",
  gap: "0.6rem",
  padding: "0.85rem",
  overflowY: "auto",
  maxHeight: "calc(82dvh - 4rem)",
  "& button": {
    appearance: "none",
    display: "flex",
    flexDirection: "column",
    gap: "0.3rem",
    padding: "0.35rem",
    border: `1px solid ${tokens.border}`,
    borderRadius: "4px",
    background: tokens.canvas,
    color: tokens.ink,
    textAlign: "left",
    cursor: "pointer",
    overflow: "hidden",
  },
  "& button:hover": {
    borderColor: tokens.ink,
    background: tokens.hoverSurface,
  },
  "& img, & video": {
    width: "100%",
    height: "5.25rem",
    objectFit: "cover",
    borderRadius: "3px",
    background: "#e7e4df",
    display: "block",
  },
  "& span": {
    fontSize: "0.7rem",
    fontFamily: tokens.font.mono,
    color: tokens.muted,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    width: "100%",
  },
});

export function TeaCmsPageSettings(
  handle: Handle<{
    site: SiteKit;
    routeId: string;
    title: string;
    subtitle: string;
    note?: GardenNote;
    pageInspectors?: TeaCmsPageInspectorItem[];
    pluginComponents?: SitePluginComponentSpec[];
  }>,
) {
  return () => {
    const props = handle.props;
    const { site, routeId, title, subtitle, note } = props;
    const isObsidian = site.features.obsidianSync;

    return (
      <>
        <div mix={cmsPropsStripStyles}>
          <input
            id="page-title"
            value={title}
            placeholder="Untitled"
            aria-label="Title"
            mix={cmsTitleInputStyles}
          />
          <div mix={cmsPropsRowStyles}>
            <label mix={cmsPropFieldStyles}>
              <span>path</span>
              <input id="page-path" value={routeId} />
            </label>
            <label mix={cmsPropFieldStyles}>
              <span>desc</span>
              <input
                id="page-subtitle"
                value={subtitle}
                placeholder="Optional description"
              />
            </label>
            <label mix={cmsPropFieldStyles}>
              <span>access</span>
              <select id="page-visibility" aria-label="Page visibility">
                <option
                  value="public"
                  selected={(note?.visibility ?? "public") !== "private"}
                >
                  Public
                </option>
                <option
                  value="private"
                  selected={note?.visibility === "private"}
                >
                  Private
                </option>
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

        <div mix={cmsFormatBarStyles} role="toolbar" aria-label="Insert">
          <button type="button" data-fmt="bold" title="Bold">
            <strong>B</strong>
          </button>
          <button type="button" data-fmt="italic" title="Italic">
            <em>I</em>
          </button>
          <button type="button" data-fmt="heading" title="Heading">
            H2
          </button>
          {isObsidian && (
            <button type="button" data-fmt="code" title="Inline code">
              {"<>"}
            </button>
          )}
          <span mix={cmsFormatSepStyles} />
          <button type="button" data-fmt="link" title="Link">
            Link
          </button>
          {isObsidian && (
            <button type="button" data-fmt="wikilink" title="Wikilink">
              {"[[Note]]"}
            </button>
          )}
          <button
            type="button"
            id="asset-picker-open"
            title="Browse & insert media"
          >
            Media…
          </button>
          {site.features.riso && (
            <>
              <span mix={cmsFormatSepStyles} />
              <input
                id="prose-style-color"
                type="color"
                value="#6495ed"
                title="Text color"
                aria-label="Text color"
                mix={css({
                  width: "1.6rem",
                  height: "1.45rem",
                  padding: "0.08rem",
                  border: `1px solid ${tokens.border}`,
                  borderRadius: "4px",
                  background: "transparent",
                  cursor: "pointer",
                })}
              />
              <select
                id="prose-style-size"
                aria-label="Text size"
                title="Text size"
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
          <select id="component-insert-select" aria-label="Insert component">
            <option value="">+ Insert…</option>
            <option
              value="YouTube"
              data-default-props={JSON.stringify({
                id: "",
                title: "",
                credit: "",
              })}
            >
              YouTube Video
            </option>
            <option
              value="AudioEmbed"
              data-default-props={JSON.stringify({
                title: "",
                url: "",
                credit: "",
              })}
            >
              Audio Embed
            </option>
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
              <option
                key={comp.name}
                value={comp.name}
                data-default-props={
                  comp.defaultProps
                    ? JSON.stringify(comp.defaultProps)
                    : undefined
                }
              >
                {comp.label}
              </option>
            ))}
          </select>
        </div>
      </>
    );
  };
}

export function TeaCmsEditorDialogs(
  handle: Handle<{
    routeId: string;
    liveUrl: string;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <>
        <dialog id="asset-picker-dialog" mix={cmsAssetDialogStyles}>
          <div mix={cmsSidebarToolbarStyles}>
            <input
              id="asset-picker-search"
              type="search"
              placeholder="Search vault images, GIFs, and videos…"
              aria-label="Search assets"
              mix={cmsSearchInputStyles}
            />
            <button
              id="asset-picker-close"
              type="button"
              aria-label="Close"
              mix={cmsIconBtnStyles}
            >
              ×
            </button>
          </div>
          <div id="asset-picker-grid" mix={cmsAssetGridStyles} />
        </dialog>

        <div
          id="tree-context-menu"
          role="menu"
          hidden
          mix={cmsContextMenuStyles}
        >
          <button type="button" role="menuitem" data-ctx="open">
            Open
          </button>
          <button type="button" role="menuitem" data-ctx="live">
            Open live ↗
          </button>
          <hr />
          <button type="button" role="menuitem" data-ctx="new-in-folder">
            New file in folder…
          </button>
          <button type="button" role="menuitem" data-ctx="move">
            Rename / Move…
          </button>
          <hr />
          <button
            type="button"
            role="menuitem"
            data-ctx="delete"
            data-danger="true"
          >
            Delete…
          </button>
        </div>

        <dialog id="move-file-dialog" mix={cmsConfirmDialogStyles}>
          <h2>Rename / Move file</h2>
          <p>
            Update the file path (change the filename to rename, or change the
            folder prefix to move).
          </p>
          <form id="move-file-form">
            <Stack>
              <input
                id="move-file-input"
                type="text"
                required
                placeholder="posts/new-name"
                mix={cmsSearchInputStyles}
              />
              <Inline>
                <button
                  id="move-file-cancel"
                  type="button"
                  mix={[
                    cmsTopLinkStyles,
                    css({
                      appearance: "none",
                      border: `1px solid ${tokens.border}`,
                      background: tokens.canvas,
                      color: tokens.ink,
                      padding: "0.35rem 0.75rem",
                      cursor: "pointer",
                    }),
                  ]}
                >
                  Cancel
                </button>
                <button
                  id="move-file-submit"
                  type="submit"
                  mix={cmsSaveBtnStyles}
                >
                  Rename / Move
                </button>
              </Inline>
            </Stack>
          </form>
        </dialog>

        <dialog id="delete-confirm-dialog" mix={cmsConfirmDialogStyles}>
          <h2 id="delete-confirm-title">Delete {props.routeId}.md?</h2>
          <p>
            This removes <code id="delete-confirm-url">{props.liveUrl}</code>{" "}
            from your site immediately. This cannot be undone from the browser.
          </p>
          <Inline>
            <button
              id="delete-confirm-cancel"
              type="button"
              mix={[
                cmsTopLinkStyles,
                css({
                  appearance: "none",
                  border: `1px solid ${tokens.border}`,
                  background: tokens.canvas,
                  color: tokens.ink,
                  padding: "0.35rem 0.75rem",
                  cursor: "pointer",
                }),
              ]}
            >
              Cancel
            </button>
            <button
              id="delete-confirm-submit"
              type="button"
              mix={cmsDangerBtnStyles}
            >
              Delete page
            </button>
          </Inline>
        </dialog>
      </>
    );
  };
}
