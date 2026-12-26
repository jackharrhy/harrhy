import { recallStorage, rememberStorage } from "@harrhy/orbit/remix";
import { tokens } from "@harrhy/ui/theme";
import { css, on, ref, type Handle, type RemixNode } from "remix/component";
import { isMobileViewport } from "./helpers.ts";

export type EditorViewMode = "edit" | "split" | "preview";

const cmsSegmentedStyles = css({
  display: "inline-flex",
  alignItems: "center",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  padding: "2px",
  gap: "2px",
  flexShrink: 0,
  "& button": {
    appearance: "none",
    border: "none",
    background: "transparent",
    color: tokens.muted,
    fontFamily: tokens.font.ui,
    fontSize: "0.74rem",
    fontWeight: 500,
    padding: "0.2rem 0.45rem",
    borderRadius: "3px",
    cursor: "pointer",
  },
  "& button[aria-pressed='true']": {
    background: tokens.surface,
    color: tokens.ink,
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.06)",
  },
  "& button[data-view-btn='split']": {
    "@media (max-width: 52rem)": {
      display: "none",
    },
  },
});

const cmsPanesStyles = css({
  display: "grid",
  gridTemplateColumns:
    "minmax(240px, var(--cms-split, 50%)) 7px minmax(240px, 1fr)",
  minHeight: 0,
  "&[data-resizing='true']": {
    userSelect: "none",
    cursor: "col-resize",
    "& iframe": {
      pointerEvents: "none",
    },
  },
  "&[data-view='edit']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='edit'] [data-preview-pane], &[data-view='edit'] [data-split-handle]":
    {
      display: "none !important",
    },
  "&[data-view='preview']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "&[data-view='preview'] [data-editor-pane], &[data-view='preview'] [data-split-handle]":
    {
      display: "none !important",
    },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
    "& [data-split-handle]": {
      display: "none !important",
    },
    "&[data-view='split'] [data-preview-pane]": {
      display: "none !important",
    },
  },
});

const cmsSplitHandleStyles = css({
  position: "relative",
  cursor: "col-resize",
  touchAction: "none",
  background: tokens.canvas,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  transition: "background 120ms ease",
  "&::before": {
    content: '""',
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "50%",
    width: "1px",
    transform: "translateX(-50%)",
    background: tokens.border,
    transition: "background 120ms ease, width 120ms ease",
  },
  "&::after": {
    content: '""',
    position: "relative",
    zIndex: 1,
    width: "3px",
    height: "28px",
    borderRadius: "999px",
    background: tokens.border,
    opacity: 0.7,
    transition: "background 120ms ease, opacity 120ms ease",
  },
  "&:hover, &:focus-visible, &[data-dragging='true']": {
    background: tokens.hoverSurface,
    outline: "none",
  },
  "&:hover::before, &:focus-visible::before, &[data-dragging='true']::before": {
    background: tokens.accent,
    width: "2px",
  },
  "&:hover::after, &:focus-visible::after, &[data-dragging='true']::after": {
    background: tokens.accent,
    opacity: 1,
  },
});

const cmsEditorPaneStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  background: tokens.surface,
});

const cmsPreviewPaneStyles = css({
  containerType: "inline-size",
  position: "relative",
  minHeight: 0,
  minWidth: 0,
  overflowY: "auto",
  background: "#fffcf0",
  color: "#100f0f",
  padding: "0 1.5rem 2rem",
  fontFamily: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  fontSize: "1.08rem",
  lineHeight: 1.78,
});

export function TeaCmsViewModeToggle(
  handle: Handle<{
    mode: EditorViewMode;
    onChange: (next: EditorViewMode) => void;
  }>,
) {
  return () => {
    const { mode, onChange } = handle.props;
    return (
      <div mix={cmsSegmentedStyles} role="group" aria-label="Editor view">
        {(
          [
            ["edit", "Edit"],
            ["split", "Split"],
            ["preview", "Preview"],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            data-view-btn={val}
            aria-pressed={mode === val}
            mix={on("click", () => onChange(val))}
          >
            {label}
          </button>
        ))}
      </div>
    );
  };
}

export function TeaCmsSplitPanes(
  handle: Handle<{
    viewMode: EditorViewMode;
    siteId: string;
    siteBackground: string;
    siteInk: string;
    editorChildren: RemixNode;
    previewChildren: RemixNode;
  }>,
) {
  let splitPct = 50;
  let dragging = false;
  let activePointerId: number | null = null;
  let panesEl: HTMLElement | null = null;

  const setSplit = (pct: number, persist: boolean) => {
    splitPct = Math.max(20, Math.min(80, pct));
    if (persist) {
      rememberStorage("teacms:split-pct", Number(splitPct.toFixed(2)), {
        storage: "session",
      });
    }
    handle.update();
  };

  handle.queueTask(() => {
    const savedPct = recallStorage("teacms:split-pct", Number.NaN, {
      storage: "session",
    });
    if (Number.isFinite(savedPct) && savedPct >= 20 && savedPct <= 80) {
      splitPct = savedPct;
      handle.update();
    }
  });

  const finishDrag = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    setSplit(splitPct, true);
  };

  return () => {
    const props = handle.props;
    return (
      <div
        id="cms-panes"
        data-view={props.viewMode}
        data-resizing={dragging ? "true" : "false"}
        style={{ "--cms-split": `${splitPct.toFixed(2)}%` }}
        mix={[
          cmsPanesStyles,
          ref((el) => {
            panesEl = el;
          }),
        ]}
      >
        <section data-editor-pane="true" mix={cmsEditorPaneStyles}>
          {props.editorChildren}
        </section>

        <div
          id="cms-split-handle"
          data-split-handle="true"
          data-dragging={dragging ? "true" : "false"}
          role="separator"
          aria-orientation="vertical"
          aria-valuenow={Math.round(splitPct)}
          aria-label="Resize editor and preview panes"
          title="Drag to resize · double-click to reset"
          tabIndex={0}
          mix={[
            cmsSplitHandleStyles,
            on("pointerdown", (e) => {
              if (e.button !== 0 || isMobileViewport()) return;
              e.preventDefault();
              dragging = true;
              activePointerId = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              handle.update();
            }),
            on("pointermove", (e) => {
              if (!dragging || e.pointerId !== activePointerId || !panesEl) {
                return;
              }
              const rect = panesEl.getBoundingClientRect();
              if (rect.width <= 0) return;
              const pct = ((e.clientX - rect.left) / rect.width) * 100;
              setSplit(pct, false);
            }),
            on("pointerup", (e) => finishDrag(e)),
            on("pointercancel", (e) => finishDrag(e)),
            on("dblclick", () => setSplit(50, true)),
            on("keydown", (e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                setSplit(splitPct - 4, true);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                setSplit(splitPct + 4, true);
              } else if (e.key === "Home" || e.key === "Enter") {
                e.preventDefault();
                setSplit(50, true);
              }
            }),
          ]}
        />

        <section
          data-preview-pane="true"
          mix={[
            cmsPreviewPaneStyles,
            props.siteId !== "jack"
              ? css({
                  background: `var(--site-canvas, ${props.siteBackground})`,
                  color: `var(--site-ink, ${props.siteInk})`,
                  padding: 0,
                })
              : undefined,
            ref((previewPaneEl, signal) => {
              let lastCompact: boolean | null = null;
              const syncPreviewMenus = () => {
                const width = previewPaneEl.getBoundingClientRect().width;
                if (width <= 0) return;
                const isCompact = width <= 760;
                if (isCompact === lastCompact) return;
                lastCompact = isCompact;
                for (const details of previewPaneEl.querySelectorAll<HTMLDetailsElement>(
                  "details.site-menu",
                )) {
                  details.open = !isCompact;
                }
              };
              syncPreviewMenus();
              if (typeof ResizeObserver !== "undefined") {
                const observer = new ResizeObserver(syncPreviewMenus);
                observer.observe(previewPaneEl);
                signal.addEventListener("abort", () => observer.disconnect());
              }
            }),
          ]}
        >
          {props.previewChildren}
        </section>
      </div>
    );
  };
}
