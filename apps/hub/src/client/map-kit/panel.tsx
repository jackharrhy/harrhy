import { Button } from "@harrhy/ui/native";
import {
  createRoot,
  css,
  on,
  ref,
  type Handle,
  type RemixNode,
} from "remix/component";
import {
  floatPanelStyles,
  floatingDrawerStyles,
  floatingRestoreStyles,
  mapAccordionStyles,
  mapCodeBlockStyles,
  mapDialogStyles,
  mapGrowStyles,
  mapMutedStyles,
  panelToggleBtnStyles,
} from "../../views/map-kit/styles.ts";

const webGlFallbackOuterStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: "100%",
  width: "100%",
  padding: "24px",
  boxSizing: "border-box",
  background: "var(--hui-canvas, #f2efe9)",
  color: "var(--hui-ink, #1f2933)",
  textAlign: "center",
});

const webGlFallbackCardStyles = css({
  maxWidth: "420px",
  padding: "18px 20px",
  background: "var(--hui-surface, #ffffff)",
  border: "1px solid var(--hui-border, #d9dde1)",
  "& strong": {
    display: "block",
    marginBottom: "6px",
    fontSize: "0.9375rem",
  },
  "& p": {
    margin: 0,
    fontSize: "0.875rem",
    lineHeight: 1.5,
    color: "var(--hui-muted, #5f6b76)",
  },
});

function WebGlUnavailable(handle: Handle<{ label?: string }>) {
  return () => {
    const label = handle.props.label ?? "This interactive map";
    return (
      <div role="status" mix={webGlFallbackOuterStyles}>
        <div mix={webGlFallbackCardStyles}>
          <strong>WebGL is unavailable</strong>
          <p>
            {label} requires WebGL. Enable hardware acceleration or WebGL in
            your browser settings and reload.
          </p>
        </div>
      </div>
    );
  };
}

export function mountWebGlFallback(
  container: HTMLElement,
  label = "This interactive map",
): void {
  createRoot(container).render(<WebGlUnavailable label={label} />);
}

/**
 * Shared floating right-hand drawer shell used across Map Kit apps.
 * Matches Where the Plow's exact proportions, mobile collapse behavior, and `<details>` rhythm.
 */
export function MapFloatingPanel(
  handle: Handle<{
    id: string;
    title: string;
    subtitle?: string;
    menuOpen: boolean;
    onToggleMenu: () => void;
    headerExtra?: RemixNode;
    searchSlot?: RemixNode;
    children: RemixNode;
  }>,
) {
  return () => {
    const {
      id,
      title,
      subtitle,
      menuOpen,
      onToggleMenu,
      headerExtra,
      searchSlot,
      children,
    } = handle.props;
    if (!menuOpen) {
      return (
        <button
          id={`${id}-restore`}
          type="button"
          mix={[
            floatPanelStyles,
            floatingRestoreStyles,
            on("click", onToggleMenu),
          ]}
          aria-expanded="false"
          aria-controls={id}
          aria-label={`Show ${title} panel`}
        >
          Show
        </button>
      );
    }

    return (
      <section
        id={id}
        mix={[floatPanelStyles, floatingDrawerStyles]}
        aria-label={title}
      >
        <header>
          <div mix={[mapGrowStyles]}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <h1>{title}</h1>
              <button
                type="button"
                mix={[panelToggleBtnStyles, on("click", onToggleMenu)]}
                aria-expanded="true"
                aria-controls={`${id}-body`}
                aria-label={`Hide ${title} panel`}
              >
                Hide
              </button>
            </div>
            {subtitle ? (
              <p mix={[mapMutedStyles]} aria-live="polite">
                {subtitle}
              </p>
            ) : null}
            {headerExtra}
          </div>
        </header>
        {searchSlot ? <div data-search>{searchSlot}</div> : null}
        <div id={`${id}-body`} data-panel-body>
          {children}
        </div>
      </section>
    );
  };
}

/** Expandable layer group matching Plow's `LayerGroup` `<details>` accordion. */
export function MapLayerAccordion(
  handle: Handle<{
    groupKey: string;
    title: string;
    badge?: string | null;
    open?: boolean;
    onToggle?: (open: boolean) => void;
    children: RemixNode;
  }>,
) {
  return () => {
    const { groupKey, title, badge, open, onToggle, children } = handle.props;
    return (
      <details
        data-layer-group={groupKey}
        open={open ? true : undefined}
        mix={[
          mapAccordionStyles,
          on("toggle", (event) => {
            onToggle?.(event.currentTarget.open);
          }),
        ]}
      >
        <summary>
          {title} {badge ? <small>{badge}</small> : null}
        </summary>
        <div>{children}</div>
      </details>
    );
  };
}

export interface MapSourceDialogData {
  readonly title: string;
  readonly description: string;
  readonly apiOrigin: string;
  readonly apiPath?: string;
  readonly extraApiPaths?: readonly string[];
  readonly apiDocHash?: string;
  readonly upstreamName: string;
  readonly upstreamUrl: string;
  readonly snapshotNote?: string | null;
  readonly onInspect?: () => void;
  readonly extraBody?: RemixNode;
}

/**
 * Native sharp-cornered `<dialog>` explaining a layer/feed's description,
 * `api.harrhy.xyz` endpoint(s), and upstream data source.
 */
export function MapSourceDialog(
  handle: Handle<{
    data: MapSourceDialogData | null;
    onClose: () => void;
  }>,
) {
  let dialogEl: HTMLDialogElement | undefined;

  return () => {
    const { data, onClose } = handle.props;
    if (dialogEl) {
      if (data && !dialogEl.open) dialogEl.showModal();
      else if (!data && dialogEl.open) dialogEl.close();
    }

    return (
      <dialog
        mix={[
          mapDialogStyles,
          ref((node) => {
            dialogEl = node;
            if (handle.props.data && !node.open) node.showModal();
          }),
          on("close", () => {
            if (handle.props.data) handle.props.onClose();
          }),
          on("click", (event) => {
            if (event.target === event.currentTarget) {
              event.currentTarget.close();
            }
          }),
        ]}
        aria-label={data ? `${data.title} source and API info` : undefined}
      >
        {data ? (
          <>
            <header>
              <h2>{data.title}</h2>
              <Button
                type="button"
                variant="secondary"
                mix={on("click", () => {
                  dialogEl?.close();
                  onClose();
                })}
              >
                Close
              </Button>
            </header>
            <div data-dialog-body>
              <p>{data.description}</p>

              {data.apiPath ? (
                <div data-dialog-section>
                  <div data-dialog-label>API on api.harrhy.xyz</div>
                  <code mix={[mapCodeBlockStyles]}>
                    GET {data.apiOrigin}
                    {data.apiPath}
                  </code>
                  {data.extraApiPaths?.map((ep) => (
                    <code key={ep} mix={[mapCodeBlockStyles]}>
                      GET {data.apiOrigin}
                      {ep}
                    </code>
                  ))}
                  {data.apiDocHash ? (
                    <a
                      href={`${data.apiOrigin}/${data.apiDocHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open endpoint documentation on api.harrhy.xyz
                    </a>
                  ) : null}
                </div>
              ) : null}

              <div data-dialog-section>
                <div data-dialog-label>Upstream source</div>
                <p>{data.upstreamName}</p>
                <a
                  href={data.upstreamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {data.upstreamUrl}
                </a>
              </div>

              {data.snapshotNote ? (
                <div data-dialog-section>
                  <div data-dialog-label>Current snapshot</div>
                  <p mix={[mapMutedStyles]}>{data.snapshotNote}</p>
                </div>
              ) : null}

              {data.extraBody}

              {data.onInspect ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    mix={on("click", () => {
                      const fn = data.onInspect;
                      dialogEl?.close();
                      onClose();
                      fn?.();
                    })}
                  >
                    Inspect live records
                  </Button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </dialog>
    );
  };
}
