import { css, type RemixNode } from "remix/component";
import { tokens } from "./theme.ts";

export const studioBodyStyles = css({
  margin: 0,
  height: "100dvh",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  background: tokens.canvas,
  color: tokens.ink,
  fontFamily: tokens.font.ui,
  fontSize: "0.875rem",
});

const studioTopBarStyles = css({
  height: "2.75rem",
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0 0.75rem",
  background: tokens.surface,
  borderBottom: `1px solid ${tokens.border}`,
  minWidth: 0,
});

const studioTopGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  minWidth: 0,
});

const studioIconBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  color: tokens.ink,
  borderRadius: "4px",
  width: "1.85rem",
  height: "1.85rem",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  flexShrink: 0,
  "&:hover": {
    background: tokens.canvas,
  },
});

export const studioTopSlashStyles = css({
  color: tokens.border,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  userSelect: "none",
  flexShrink: 0,
});

export const studioTopCrumbStyles = css({
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  lineHeight: 1.2,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const studioWorkspaceGridStyles = css({
  flex: 1,
  minHeight: 0,
  position: "relative",
  display: "grid",
  gridTemplateColumns: "15.5rem minmax(0, 1fr)",
  "&[data-sidebar-collapsed='true']": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  "@media (max-width: 52rem)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

export const studioSidebarStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  background: tokens.canvas,
  borderRight: `1px solid ${tokens.border}`,
  "[data-sidebar-collapsed='true'] &": {
    display: "none",
  },
  "@media (max-width: 52rem)": {
    "[data-sidebar-collapsed='true'] &": {
      display: "flex",
    },
    position: "fixed",
    top: "2.75rem",
    bottom: 0,
    left: 0,
    width: "min(17.5rem, 85vw)",
    zIndex: 40,
    boxShadow: "0 12px 36px rgb(0 0 0 / 0.18)",
    transform: "translateX(-100%)",
    transition: "transform 160ms ease",
  },
  "&[data-open='true']": {
    "@media (max-width: 52rem)": {
      transform: "translateX(0)",
    },
  },
});

const studioSidebarBackdropStyles = css({
  display: "none",
  "@media (max-width: 52rem)": {
    position: "fixed",
    inset: "2.75rem 0 0 0",
    background: "rgb(29 27 25 / 0.3)",
    zIndex: 35,
  },
  "&[data-open='true']": {
    "@media (max-width: 52rem)": {
      display: "block",
    },
  },
});

export const studioSidebarFooterStyles = css({
  flexShrink: 0,
  padding: "0.45rem 0.65rem",
  borderTop: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
});

export const studioSidebarFooterRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  minWidth: 0,
});

export const studioFooterLinkStyles = css({
  color: tokens.muted,
  textDecoration: "none",
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  "&:hover": {
    color: tokens.ink,
  },
});

export interface StudioShellProps {
  topLeft: RemixNode;
  topRight?: RemixNode;
  sidebar?: RemixNode;
  main: RemixNode;
  workspaceId?: string;
  workspaceAttrs?: Record<string, string | undefined>;
  hideSidebar?: boolean;
  sidebarToggleId?: string;
  sidebarBackdropId?: string;
  sidebarToggleLabel?: string;
}

export function renderStudioShell(props: StudioShellProps) {
  const toggleId = props.sidebarToggleId ?? "studio-sidebar-toggle";
  const backdropId = props.sidebarBackdropId ?? "studio-sidebar-backdrop";
  const toggleLabel = props.sidebarToggleLabel ?? "Toggle sidebar";
  return (
    <>
      <header mix={studioTopBarStyles}>
        <div mix={studioTopGroupStyles}>
          {!props.hideSidebar && (
            <button
              id={toggleId}
              type="button"
              aria-label={toggleLabel}
              title={toggleLabel}
              mix={studioIconBtnStyles}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2.5 3.5h11v9h-11v-9ZM6 3.5v9"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {props.topLeft}
        </div>
        {props.topRight && (
          <div mix={studioTopGroupStyles}>{props.topRight}</div>
        )}
      </header>

      <div
        id={props.workspaceId}
        data-workspace-grid="true"
        data-sidebar-collapsed={props.hideSidebar ? "true" : undefined}
        {...props.workspaceAttrs}
        mix={studioWorkspaceGridStyles}
      >
        {!props.hideSidebar && (
          <div
            id={backdropId}
            data-open="false"
            mix={studioSidebarBackdropStyles}
          />
        )}
        {!props.hideSidebar && props.sidebar}
        {props.main}
      </div>
    </>
  );
}
