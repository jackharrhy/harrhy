import { useStore } from "@harrhy/orbit/remix";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { prettyJson } from "./format.ts";
import type { TelemetryStudioStore } from "./studio-store.ts";

const paneBackdropStyles = css({
  position: "fixed",
  inset: 0,
  zIndex: 55,
  background: "rgba(15, 17, 23, 0.56)",
  backdropFilter: "blur(3px)",
  display: "none",
  "&[data-open='true']": { display: "block" },
});

const inspectorDrawerStyles = css({
  position: "fixed",
  top: "2.75rem",
  right: 0,
  bottom: 0,
  width: "min(30rem, 92vw)",
  background: tokens.surface,
  borderLeft: `1px solid ${tokens.border}`,
  boxShadow: "-8px 0 32px rgb(0 0 0 / 0.12)",
  zIndex: 70,
  display: "none",
  flexDirection: "column",
  "&[data-open='true']": { display: "flex" },
});

const inspectorHeadStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.65rem 0.9rem",
  borderBottom: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const inspectorTitleStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.8rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const inspectorCloseBtnStyles = css({
  appearance: "none",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  borderRadius: "4px",
  padding: "0.2rem 0.45rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  cursor: "pointer",
  "&:hover": { background: tokens.surface },
});

const inspectorBodyStyles = css({
  flex: 1,
  overflowY: "auto",
  padding: "0.85rem 0.95rem",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  lineHeight: 1.5,
  "& pre": {
    margin: "0.5rem 0 0",
    padding: "0.65rem",
    background: tokens.canvas,
    border: `1px solid ${tokens.border}`,
    borderRadius: "6px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    fontSize: "0.71rem",
  },
});

const traceLinkWrapStyles = css({
  marginBottom: "0.65rem",
  "& a": {
    fontWeight: 600,
  },
});

export function TelemetryOverlays(
  handle: Handle<{ store?: TelemetryStudioStore }>,
) {
  useStore(handle, handle.props.store);

  handle.queueTask(() => {
    const store = handle.props.store;
    if (!store || handle.signal.aborted) return;

    if (typeof window !== "undefined") {
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Escape") return;
          if (store.inspector) {
            store.closeInspector();
            return;
          }
          store.collapsePane();
        },
        { signal: handle.signal },
      );
    }
  });

  return () => {
    const store = handle.props.store;
    const inspected = store?.inspector ?? null;
    const hasExpandedPane = Boolean(store?.expandedPaneId);

    return (
      <>
        <div
          id="telemetry-pane-backdrop"
          data-open={String(hasExpandedPane)}
          aria-hidden="true"
          mix={[
            paneBackdropStyles,
            on("click", () => {
              store?.collapsePane();
            }),
          ]}
        />

        <aside
          id="telemetry-inspector"
          data-open={String(Boolean(inspected))}
          aria-label="Event & span inspector"
          mix={inspectorDrawerStyles}
        >
          <div mix={inspectorHeadStyles}>
            <strong id="telemetry-inspector-title" mix={inspectorTitleStyles}>
              {inspected?.title || "Inspector"}
            </strong>
            <button
              id="telemetry-inspector-close"
              type="button"
              mix={[
                inspectorCloseBtnStyles,
                on("click", () => {
                  store?.closeInspector();
                }),
              ]}
            >
              Close (Esc)
            </button>
          </div>
          <div id="telemetry-inspector-body" mix={inspectorBodyStyles}>
            {inspected ? (
              <>
                {inspected.traceId ? (
                  <div mix={traceLinkWrapStyles}>
                    <a
                      href={`/traces/${encodeURIComponent(inspected.traceId)}`}
                    >
                      {`Open trace waterfall (${inspected.traceId.slice(0, 16)}…)`}
                    </a>
                  </div>
                ) : null}
                <pre>{prettyJson(inspected.rawJson)}</pre>
              </>
            ) : null}
          </div>
        </aside>
      </>
    );
  };
}
