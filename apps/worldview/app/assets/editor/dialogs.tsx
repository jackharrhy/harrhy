import { Dialog } from "@harrhy/ui/interactive";
import { css, on, ref, type Handle } from "remix/component";
import { downloadMapCopy } from "../editor-files.ts";
import { summarizeTimings } from "../editor-performance.ts";
import { compareSources } from "../editor-source-compare.ts";
import type { EditorController } from "./controller.ts";

export function EditorStatusbarAndOverlays(
  handle: Handle<{ readonly controller: EditorController }>,
) {
  let perfReport = "";
  let contextMenuEl: HTMLDivElement | null = null;
  let wasContextMenuVisible = false;

  function contextMenuButtons(): HTMLButtonElement[] {
    return contextMenuEl
      ? [
          ...contextMenuEl.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        ]
      : [];
  }

  function positionContextMenu(x: number, y: number) {
    if (!contextMenuEl) return;
    contextMenuEl.style.left = `${Math.max(8, Math.min(x, window.innerWidth - contextMenuEl.offsetWidth - 8))}px`;
    contextMenuEl.style.top = `${Math.max(8, Math.min(y, window.innerHeight - contextMenuEl.offsetHeight - 8))}px`;
    contextMenuButtons()[0]?.focus();
  }

  function handleContextKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      handle.props.controller.hideContextMenu(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = contextMenuButtons();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : event.key === "ArrowDown"
            ? (current + 1) % items.length
            : (current + items.length - 1) % items.length;
    items[index]?.focus();
  }

  return () => {
    const controller = handle.props.controller;
    const issues = controller.session.issues;
    const errors = issues.filter((issue) => issue.severity === "error").length;
    const warnings = issues.length - errors;
    const pointer = controller.latestPointer;

    const perf = controller.performanceDiagnostics.state();
    const stats = summarizeTimings(perf.samples);
    const captured = summarizeTimings(perf.capture);
    const points = perf.samples
      .slice(-120)
      .map(
        (sample, index) => `${index * 2},${60 - Math.min(60, sample.frameMs)}`,
      )
      .join(" ");

    const cm = controller.contextMenu;
    if (cm.visible && !wasContextMenuVisible) {
      handle.queueTask(() => positionContextMenu(cm.x, cm.y));
    }
    wasContextMenuVisible = cm.visible;

    const compare = controller.compareDialog;
    const comparison = compare
      ? compareSources(compare.localSource, compare.hostedSource)
      : null;
    const compareSummary =
      !compare || !comparison
        ? ""
        : comparison.same
          ? `Sources match exactly · hosted version ${compare.hostedVersion}`
          : `Sources differ at line ${comparison.firstDifferentLine ?? "end"} · local ${comparison.localLines} lines · hosted ${comparison.hostedLines} lines · hosted version ${compare.hostedVersion}`;

    const versions = controller.versionsDialog;
    const hostedSource = controller.hostedSourceDialog;

    return (
      <div mix={css({ display: "contents" })}>
        <footer class="editor-statusbar">
          <span id="editor-status" role="status">
            {controller.statusText}
          </span>
          <button
            id="issue-status"
            type="button"
            aria-controls="issue-browser"
            data-state={errors ? "error" : warnings ? "warning" : "clean"}
            mix={on("click", () => {
              controller.setActiveTab("map");
              handle.queueTask(() => {
                const browser =
                  document.querySelector<HTMLDetailsElement>("#issue-browser");
                if (browser) {
                  browser.open = true;
                  requestAnimationFrame(() =>
                    browser.scrollIntoView({ block: "nearest" }),
                  );
                }
              });
            })}
          >
            Issues · {errors} errors · {warnings} warnings
          </button>
          <output id="pointer-context" aria-label="Map pointer position">
            {pointer
              ? `${pointer.viewport.toUpperCase()} · ${pointer.point.map((value) => Math.round(value)).join(", ")}`
              : "Map pointer —"}
          </output>
        </footer>

        <section
          id="performance-panel"
          aria-label="Performance diagnostics"
          hidden={!perf.enabled}
        >
          <strong id="performance-heading">
            Performance · {stats.fps.toFixed(0)} browser FPS
          </strong>
          <span id="performance-frames">
            Last {stats.frames} frames · p95 {stats.p95Ms.toFixed(1)} ms · worst{" "}
            {stats.maxMs.toFixed(1)} ms
          </span>
          <svg
            viewBox="0 0 240 60"
            role="img"
            aria-label="Frame time graph, 0 to 60 milliseconds"
          >
            <path class="performance-budget" d="M0 43.33H240 M0 26.66H240" />
            <polyline id="performance-graph" fill="none" points={points} />
          </svg>
          <span id="performance-slow">
            Slow frames: {stats.over33Ms} above 33 ms · {stats.over50Ms} above
            50 ms
          </span>
          <span id="performance-render">
            Editor: {stats.renderCalls} render calls ·{" "}
            {stats.meanRenderCpuMs.toFixed(2)} ms CPU/call
          </span>
          <small>
            Browser cadence includes idle time. Editor draws on demand. CPU
            timing excludes GPU execution. Graph guides: 16.7 / 33.3 ms.
          </small>
          <div class="performance-actions">
            <button
              id="performance-record"
              type="button"
              mix={on("click", () => {
                perfReport = "";
                controller.performanceDiagnostics.toggleRecord();
              })}
            >
              {perf.recording ? "Stop recording" : "Record 30 seconds"}
            </button>
            <button
              id="performance-report"
              type="button"
              disabled={perf.recording || perf.capture.length === 0}
              mix={on("click", () => {
                perfReport = JSON.stringify(
                  {
                    version: 1,
                    summary: captured,
                    description:
                      "Visible-tab animation frame cadence and editor CPU submission timing; not GPU timings.",
                    samples: perf.capture,
                  },
                  null,
                  2,
                );
                handle.update();
              })}
            >
              Show capture JSON
            </button>
          </div>
          <span id="performance-capture">
            {perf.recording
              ? "Recording — move around the viewport"
              : "Capture"}
            : {captured.frames} frames · {captured.over50Ms} above 50 ms · worst{" "}
            {captured.maxMs.toFixed(1)} ms
          </span>
          <textarea
            id="performance-json"
            aria-label="Performance capture JSON"
            readOnly
            hidden={!perfReport}
            value={perfReport}
          />
        </section>

        <div
          id="viewport-context-menu"
          role="menu"
          aria-label="Map view actions"
          hidden={!cm.visible}
          mix={[
            ref<HTMLDivElement>((node) => {
              contextMenuEl = node;
            }),
            on<HTMLDivElement>("keydown", (event) => {
              if ("key" in event) handleContextKeydown(event as KeyboardEvent);
            }),
          ]}
        >
          {cm.sections.map((section) => (
            <div role="group" aria-label={section.label}>
              <div class="context-heading">{section.label}</div>
              {section.actions.map((action) => (
                <button
                  type="button"
                  role="menuitem"
                  disabled={action.disabled ?? false}
                  mix={on(
                    "click",
                    () => void controller.runContextAction(action.run),
                  )}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ))}
        </div>

        <Dialog
          id="switch-map-dialog"
          open={controller.switchDialogOpen}
          title="Save this map?"
          description="Choose what to do with changes before opening another map."
          onClose={() => controller.resolveSwitchDialog("cancel")}
        >
          <div
            class="switch-map-actions"
            mix={css({ display: "flex", gap: "0.5rem" })}
          >
            <button
              type="button"
              mix={on("click", () => controller.resolveSwitchDialog("save"))}
            >
              Save
            </button>
            <button
              type="button"
              mix={on("click", () => controller.resolveSwitchDialog("discard"))}
            >
              Discard
            </button>
            <button
              type="button"
              mix={on("click", () => controller.resolveSwitchDialog("cancel"))}
            >
              Cancel
            </button>
          </div>
        </Dialog>

        <Dialog
          id="versions-dialog"
          open={versions.open}
          title="Recovery versions"
          description="Local restores open a copy to save to a file. Hosted checkpoints record map versions."
          mix={css({
            width: "min(42rem, calc(100vw - 2rem))",
            maxWidth: "none",
          })}
          onClose={() => controller.closeVersions()}
        >
          <div id="versions-list">
            {versions.mapId
              ? versions.hostedVersions.map((checkpoint) => (
                  <div class="version-row">
                    <span>
                      {checkpoint.name} · hosted v{checkpoint.mapVersion} ·{" "}
                      {new Date(checkpoint.createdAt).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      disabled={versions.busy}
                      mix={on(
                        "click",
                        () =>
                          void controller.restoreVersion({
                            kind: "hosted",
                            mapId: versions.mapId!,
                            checkpointId: checkpoint.id,
                          }),
                      )}
                    >
                      Restore copy
                    </button>
                  </div>
                ))
              : versions.localVersions.map((version) => (
                  <div class="version-row">
                    <span>
                      {version.protected ? "★ " : ""}
                      {version.fileName} · {version.label} ·{" "}
                      {new Date(version.createdAt).toLocaleString()}
                    </span>
                    <div class="version-actions">
                      <button
                        type="button"
                        disabled={versions.busy}
                        mix={on(
                          "click",
                          () =>
                            void controller.restoreVersion({
                              kind: "local",
                              version,
                            }),
                        )}
                      >
                        Restore copy
                      </button>
                      <button
                        type="button"
                        disabled={versions.busy}
                        mix={on(
                          "click",
                          () => void controller.toggleVersionProtected(version),
                        )}
                      >
                        {version.protected ? "Unprotect" : "Protect"}
                      </button>
                    </div>
                  </div>
                ))}
          </div>
          <p id="versions-status" role="status">
            {versions.status}
          </p>
          <button
            id="close-versions"
            type="button"
            mix={on("click", () => controller.closeVersions())}
          >
            Close
          </button>
        </Dialog>

        <Dialog
          id="source-compare-dialog"
          open={Boolean(compare?.open)}
          title={
            compare
              ? `${compare.localName} ↔ ${compare.hostedName}`
              : "Compare map sources"
          }
          description="These are read-only snapshots. The local side includes unapplied source edits."
          mix={css({
            width: "min(86rem, calc(100vw - 2rem))",
            maxWidth: "none",
          })}
          onClose={() => controller.closeCompareDialog()}
        >
          <p id="source-compare-summary" role="status">
            {compareSummary}
          </p>
          <div class="source-compare-columns">
            <div>
              <label for="source-compare-local">Current source</label>
              <textarea
                id="source-compare-local"
                readOnly
                spellCheck={false}
                value={compare?.localSource ?? ""}
              />
            </div>
            <div>
              <label for="source-compare-hosted">Hosted source</label>
              <textarea
                id="source-compare-hosted"
                readOnly
                spellCheck={false}
                value={compare?.hostedSource ?? ""}
              />
            </div>
          </div>
          <button
            id="source-compare-close"
            type="button"
            mix={on("click", () => controller.closeCompareDialog())}
          >
            Close
          </button>
        </Dialog>

        <Dialog
          id="hosted-source-dialog"
          open={hostedSource.open}
          title="Edit hosted source"
          description="Saving replaces the hosted map source. Live brush edits must finish syncing first. A conflicting version keeps this draft on your device."
          closedBy={hostedSource.busy ? "none" : "any"}
          initialFocus="#hosted-source-draft"
          mix={css({
            width: "min(78rem, calc(100vw - 2rem))",
            maxWidth: "none",
          })}
          onClose={() => {
            if (!hostedSource.busy) controller.closeHostedSourceDialog();
          }}
        >
          <label for="hosted-source-draft">Map source</label>
          <textarea
            id="hosted-source-draft"
            spellCheck={false}
            value={hostedSource.draft}
            mix={on<HTMLTextAreaElement>("input", (event) => {
              controller.setHostedSourceDraft(event.currentTarget.value);
            })}
          />
          <p id="hosted-source-status" role="status">
            {hostedSource.status}
          </p>
          <div class="hosted-source-actions">
            <button
              id="hosted-source-save"
              type="button"
              disabled={hostedSource.busy}
              mix={on("click", () => void controller.saveHostedSourceDialog())}
            >
              Save hosted source
            </button>
            <button
              id="hosted-source-download"
              type="button"
              mix={on("click", () => {
                if (!hostedSource.baseline) return;
                const slug = controller.hostedMap?.slug ?? "hosted-map";
                downloadMapCopy(`${slug}.source-draft.map`, hostedSource.draft);
              })}
            >
              Download draft
            </button>
            <button
              id="hosted-source-reload"
              type="button"
              disabled={hostedSource.busy}
              mix={on(
                "click",
                () => void controller.reloadHostedSourceDialog(),
              )}
            >
              Discard draft and reload
            </button>
            <button
              id="hosted-source-close"
              type="button"
              disabled={hostedSource.busy}
              mix={on("click", () => controller.closeHostedSourceDialog())}
            >
              Close
            </button>
          </div>
        </Dialog>
      </div>
    );
  };
}
