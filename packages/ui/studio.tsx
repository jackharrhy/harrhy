import { css, type Handle, type RemixNode } from "remix/component";
import { Badge, Button, ButtonLink, Input } from "./components.tsx";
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

// =============================================================================
// Studio Sidebar Navigation & Reusable Orb CRUD Primitives
// =============================================================================

export interface StudioNavItem {
  id: string;
  label: string;
  href: string;
  active?: boolean;
  badge?: string | number | null;
  badgeTone?: "default" | "accent";
}

export interface StudioNavSection {
  title: string;
  items: readonly StudioNavItem[];
}

const studioNavScrollStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "0.65rem 0.55rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.95rem",
});

const studioNavGroupTitleStyles = css({
  fontSize: "0.65rem",
  fontWeight: 600,
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: tokens.muted,
  padding: "0 0.45rem 0.25rem",
});

const studioNavLinkStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  padding: "0.36rem 0.5rem",
  borderRadius: "5px",
  color: tokens.ink,
  textDecoration: "none",
  fontSize: "0.8rem",
  fontWeight: 450,
  lineHeight: 1.25,
  "&:hover": {
    background: tokens.surface,
  },
  "&[data-active='true']": {
    background: tokens.surface,
    boxShadow: `inset 0 0 0 1px ${tokens.border}`,
    fontWeight: 600,
  },
});

const studioNavBadgeStyles = css({
  fontSize: "0.67rem",
  fontFamily: tokens.font.mono,
  padding: "0.05rem 0.38rem",
  borderRadius: "4px",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.canvas,
  "&[data-tone='accent']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

export function StudioSidebarNav(
  handle: Handle<{
    sections: readonly StudioNavSection[];
    footer?: RemixNode;
    id?: string;
  }>,
) {
  return () => {
    const { sections, footer, id } = handle.props;
    return (
      <aside id={id ?? "studio-sidebar"} mix={studioSidebarStyles}>
        <nav aria-label="Workspace navigation" mix={studioNavScrollStyles}>
          {sections.map((section) => (
            <div key={section.title}>
              <div mix={studioNavGroupTitleStyles}>{section.title}</div>
              <div style="display:flex;flex-direction:column;gap:0.15rem">
                {section.items.map((item) => (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    data-active={item.active ? "true" : undefined}
                    data-rmx-prefetch="intent"
                    mix={studioNavLinkStyles}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined &&
                      item.badge !== null &&
                      item.badge !== "" && (
                        <span
                          data-tone={item.badgeTone ?? "default"}
                          mix={studioNavBadgeStyles}
                        >
                          {item.badge}
                        </span>
                      )}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </nav>
        {footer && <div mix={studioSidebarFooterStyles}>{footer}</div>}
      </aside>
    );
  };
}

const studioMainFrameStyles = css({
  position: "relative",
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  background: tokens.canvas,
});

const studioMainScrollStyles = css({
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  overflowY: "auto",
  padding: "1.15rem 1.5rem 3rem",
  "@media (max-width: 52rem)": {
    padding: "0.9rem 1rem 2.5rem",
  },
});

const studioMainInnerStyles = css({
  maxWidth: "68rem",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "1.15rem",
});

export function StudioMainPane(
  handle: Handle<{
    children: RemixNode;
    dialog?: RemixNode;
    maxWidth?: string;
  }>,
) {
  return () => (
    <main mix={studioMainFrameStyles}>
      <div mix={studioMainScrollStyles}>
        <div
          mix={studioMainInnerStyles}
          style={
            handle.props.maxWidth
              ? `max-width:${handle.props.maxWidth}`
              : undefined
          }
        >
          {handle.props.children}
        </div>
      </div>
      {handle.props.dialog}
    </main>
  );
}

export interface CollectionFilterPill {
  label: string;
  href: string;
  active?: boolean;
  count?: number;
}

const toolbarWrapStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.7rem",
  paddingBottom: "0.85rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const toolbarTopRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
});

const toolbarTitleGroupStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.55rem",
});

const toolbarTitleStyles = css({
  margin: 0,
  fontFamily: tokens.font.display,
  fontSize: "1.08rem",
  fontWeight: 650,
  letterSpacing: "-0.015em",
  lineHeight: 1.2,
});

const toolbarControlsRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
});

const pillStripStyles = css({
  display: "inline-flex",
  flexWrap: "wrap",
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.surface,
});

const filterPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  padding: "0.26rem 0.6rem",
  borderRight: `1px solid ${tokens.border}`,
  color: tokens.muted,
  fontSize: "0.76rem",
  fontWeight: 500,
  textDecoration: "none",
  lineHeight: 1.25,
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    color: tokens.ink,
    background: tokens.canvas,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
  },
});

const searchFormStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  flexWrap: "nowrap",
});

export function CollectionToolbar(
  handle: Handle<{
    title: string;
    count?: number;
    description?: string;
    searchAction?: string;
    searchQuery?: string;
    searchPlaceholder?: string;
    hiddenFields?: Record<string, string | undefined>;
    pills?: readonly CollectionFilterPill[];
    createHref?: string;
    createLabel?: string;
    rightSlot?: RemixNode;
  }>,
) {
  return () => {
    const p = handle.props;
    return (
      <div mix={toolbarWrapStyles}>
        <div mix={toolbarTopRowStyles}>
          <div>
            <div mix={toolbarTitleGroupStyles}>
              <h1 mix={toolbarTitleStyles}>{p.title}</h1>
              {p.count !== undefined && <Badge>{p.count}</Badge>}
            </div>
            {p.description && (
              <p style="margin:0.2rem 0 0;color:var(--hui-muted);font-size:0.84rem">
                {p.description}
              </p>
            )}
          </div>
          <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
            {p.rightSlot}
            {p.createHref && (
              <ButtonLink href={p.createHref} variant="primary">
                {p.createLabel ?? "+ New"}
              </ButtonLink>
            )}
          </div>
        </div>

        {(p.pills?.length || p.searchAction) && (
          <div mix={toolbarControlsRowStyles}>
            {p.pills && p.pills.length > 0 ? (
              <div mix={pillStripStyles}>
                {p.pills.map((pill) => (
                  <a
                    key={pill.label}
                    href={pill.href}
                    data-active={pill.active ? "true" : undefined}
                    mix={filterPillStyles}
                  >
                    <span>{pill.label}</span>
                    {pill.count !== undefined && (
                      <span style="opacity:0.75;font-family:var(--hui-font-mono);font-size:0.72rem">
                        {pill.count}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            ) : (
              <div />
            )}

            {p.searchAction && (
              <form method="get" action={p.searchAction} mix={searchFormStyles}>
                {Object.entries(p.hiddenFields ?? {}).map(([k, v]) =>
                  v ? <input key={k} type="hidden" name={k} value={v} /> : null,
                )}
                <Input
                  name="q"
                  value={p.searchQuery ?? ""}
                  placeholder={p.searchPlaceholder ?? "Search..."}
                  style="width:14rem;min-width:10rem"
                />
                <Button type="submit" variant="secondary">
                  Filter
                </Button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  };
}

const editorPanelStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.ink}`,
  borderRadius: "6px",
  padding: "1rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  boxShadow: "0 4px 16px rgb(29 27 25 / 0.06)",
});

const editorPanelHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  paddingBottom: "0.65rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const studioDialogBackdropStyles = css({
  boxSizing: "border-box",
  position: "absolute",
  inset: 0,
  zIndex: 25,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "1.25rem",
  background: "rgba(18, 17, 16, 0.24)",
  backdropFilter: "blur(1.5px)",
});

const studioDialogCardStyles = css({
  boxSizing: "border-box",
  width: "min(44rem, 100%)",
  maxHeight: "min(44rem, 100%)",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "8px",
  boxShadow: "0 18px 48px rgba(0, 0, 0, 0.24)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
});

const studioDialogHeaderStyles = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.75rem 1.05rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const studioDialogBodyStyles = css({
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  padding: "1rem 1.15rem 1.15rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
});

export function StudioEditorDialog(
  handle: Handle<{
    title: string;
    subtitle?: string;
    heroSlot?: RemixNode;
    closeHref: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, subtitle, heroSlot, closeHref, children } = handle.props;
    return (
      <div
        data-studio-dialog-backdrop={closeHref}
        mix={studioDialogBackdropStyles}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-label={title}
          mix={studioDialogCardStyles}
          style="view-transition-name:studio-editor-dialog"
        >
          <div mix={studioDialogHeaderStyles}>
            <div style="display:flex;align-items:center;gap:0.7rem;min-width:0">
              {heroSlot}
              <div style="min-width:0">
                <h2 style="margin:0;font-size:0.98rem;font-weight:650;line-height:1.25">
                  {title}
                </h2>
                {subtitle && (
                  <p style="margin:0.15rem 0 0;font-size:0.76rem;color:var(--hui-muted);font-family:var(--hui-font-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            <ButtonLink href={closeHref} variant="quiet">
              Close
            </ButtonLink>
          </div>
          <div mix={studioDialogBodyStyles}>{children}</div>
        </section>
      </div>
    );
  };
}

export const STUDIO_VIEW_TRANSITION_CSS = `
@view-transition { navigation: auto; }
[data-rmx-pending="true"] {
  opacity: 0.6;
  cursor: progress;
  transition: opacity 120ms ease;
}
::view-transition-group(studio-editor-dialog) {
  animation-duration: 220ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  z-index: 30;
}
::view-transition-group(studio-record-hero) {
  animation-duration: 240ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  z-index: 40;
}
::view-transition-old(studio-record-hero),
::view-transition-new(studio-record-hero) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 6px;
}
`;

export const STUDIO_DIALOG_SCRIPT = `(() => {
  const backdrop = document.querySelector("[data-studio-dialog-backdrop]");
  if (backdrop) {
    const closeHref = backdrop.getAttribute("data-studio-dialog-backdrop");
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && closeHref) window.location.assign(closeHref);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && closeHref) window.location.assign(closeHref);
    });
  }
  document.addEventListener("click", (e) => {
    const link = e.target instanceof Element ? e.target.closest("a[data-vt-hero]") : null;
    if (!link) return;
    const row = link.closest("[data-vt-row]");
    const thumb = row ? row.querySelector("[data-vt-thumb]") : null;
    if (thumb instanceof HTMLElement) {
      thumb.style.viewTransitionName = "studio-record-hero";
    }
  });
})();`;

export function RecordEditorPanel(
  handle: Handle<{
    title: string;
    subtitle?: string;
    closeHref: string;
    children: RemixNode;
  }>,
) {
  return () => {
    const { title, subtitle, closeHref, children } = handle.props;
    return (
      <section aria-label={title} mix={editorPanelStyles}>
        <div mix={editorPanelHeaderStyles}>
          <div>
            <h2 style="margin:0;font-size:0.98rem;font-weight:600">{title}</h2>
            {subtitle && (
              <p style="margin:0.15rem 0 0;font-size:0.78rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
                {subtitle}
              </p>
            )}
          </div>
          <ButtonLink href={closeHref} variant="quiet">
            Close
          </ButtonLink>
        </div>
        {children}
      </section>
    );
  };
}

export interface CollectionJumpCard {
  id: string;
  title: string;
  count?: string | number;
  description: string;
  href: string;
  createHref?: string;
}

const jumpGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(14.5rem, 1fr))",
  gap: "0.75rem",
});

const jumpCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.85rem 1rem",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  gap: "0.75rem",
  "&:hover": {
    borderColor: tokens.ink,
  },
});

export interface StudioSegmentedOption {
  label: string;
  href: string;
  active?: boolean;
}

const segmentedGroupStyles = css({
  display: "inline-flex",
  border: `1px solid ${tokens.border}`,
  borderRadius: "5px",
  overflow: "hidden",
  background: tokens.canvas,
});

const segmentedItemStyles = css({
  padding: "0.2rem 0.5rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  lineHeight: 1.25,
  textDecoration: "none",
  color: tokens.muted,
  borderRight: `1px solid ${tokens.border}`,
  whiteSpace: "nowrap",
  "&:last-child": {
    borderRight: "none",
  },
  "&:hover": {
    color: tokens.ink,
    background: tokens.surface,
  },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
  },
});

export function StudioSegmentedControl(
  handle: Handle<{ options: readonly StudioSegmentedOption[] }>,
) {
  return () => (
    <div mix={segmentedGroupStyles}>
      {handle.props.options.map((opt) => (
        <a
          key={opt.label}
          href={opt.href}
          data-active={opt.active ? "true" : undefined}
          mix={segmentedItemStyles}
        >
          {opt.label}
        </a>
      ))}
    </div>
  );
}

export function CollectionJumpGrid(
  handle: Handle<{ cards: readonly CollectionJumpCard[] }>,
) {
  return () => (
    <div mix={jumpGridStyles}>
      {handle.props.cards.map((card) => (
        <div key={card.id} mix={jumpCardStyles}>
          <div style="display:flex;flex-direction:column;gap:0.35rem">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
              <a
                href={card.href}
                style="font-weight:600;font-size:0.95rem;color:var(--hui-ink);text-decoration:none"
              >
                {card.title}
              </a>
              {card.count !== undefined && <Badge>{card.count}</Badge>}
            </div>
            <p style="margin:0;font-size:0.81rem;color:var(--hui-muted);line-height:1.45">
              {card.description}
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:0.5rem">
            <ButtonLink href={card.href} variant="secondary">
              Open
            </ButtonLink>
            {card.createHref && (
              <ButtonLink href={card.createHref} variant="quiet">
                + New
              </ButtonLink>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Tiny progressive-enhancement script wiring `renderStudioShell`'s sidebar toggle & mobile drawer. */
export const STUDIO_SIDEBAR_TOGGLE_SCRIPT = `
(() => {
  const btn = document.getElementById("studio-sidebar-toggle");
  const grid = document.querySelector("[data-workspace-grid='true']");
  const sidebar = document.getElementById("studio-sidebar");
  const backdrop = document.getElementById("studio-sidebar-backdrop");
  if (!btn || !grid || !sidebar) return;
  const isMobile = () => window.matchMedia("(max-width: 52rem)").matches;
  const closeMobile = () => {
    sidebar.setAttribute("data-open", "false");
    if (backdrop) backdrop.setAttribute("data-open", "false");
  };
  btn.addEventListener("click", () => {
    if (isMobile()) {
      const open = sidebar.getAttribute("data-open") === "true";
      sidebar.setAttribute("data-open", open ? "false" : "true");
      if (backdrop) backdrop.setAttribute("data-open", open ? "false" : "true");
    } else {
      const collapsed = grid.getAttribute("data-sidebar-collapsed") === "true";
      grid.setAttribute("data-sidebar-collapsed", collapsed ? "false" : "true");
    }
  });
  if (backdrop) backdrop.addEventListener("click", closeMobile);
})();
`;
