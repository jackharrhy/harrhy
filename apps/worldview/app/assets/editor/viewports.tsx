import { on, ref, type Handle } from "remix/component";
import type { EditorController } from "./controller.ts";

export interface ViewportRefs {
  viewports: HTMLElement;
  perspective: HTMLCanvasElement;
  xy: HTMLCanvasElement;
  xz: HTMLCanvasElement;
  yz: HTMLCanvasElement;
}

function startWorkspaceResize(
  el: HTMLDivElement,
  controller: EditorController,
  kind: "column" | "row" | "cross",
  pointerId: number,
) {
  el.setPointerCapture(pointerId);
  const move = (next: PointerEvent) =>
    controller.workspace.resizeAt(kind, next.clientX, next.clientY);
  const finish = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", finish);
    el.removeEventListener("pointercancel", finish);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", finish);
}

export function EditorViewports(
  handle: Handle<{
    readonly controller: EditorController;
    readonly onRefs: (refs: Partial<ViewportRefs>) => void;
  }>,
) {
  let fovDetails: HTMLDetailsElement | null = null;
  let fovInput: HTMLInputElement | null = null;

  handle.queueTask(() => {
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (fovDetails && !fovDetails.contains(event.target as Node)) {
          fovDetails.open = false;
        }
      },
      { signal: handle.signal },
    );
  });

  function resizerMix(kind: "column" | "row" | "cross") {
    return [
      on<HTMLDivElement>("pointerdown", (event) => {
        if (!(event instanceof PointerEvent) || event.button !== 0) return;
        event.preventDefault();
        startWorkspaceResize(
          event.currentTarget,
          handle.props.controller,
          kind,
          event.pointerId,
        );
      }),
      on<HTMLDivElement>("keydown", (event) => {
        if (!("key" in event)) return;
        const horizontal =
          event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        const vertical =
          event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (!horizontal && !vertical) return;
        event.preventDefault();
        handle.props.controller.workspace.resizeByKey(
          kind,
          horizontal,
          vertical,
        );
      }),
    ];
  }

  return () => {
    const controller = handle.props.controller;
    const ws = controller.workspace.state();
    const fovState = controller.fov.state();
    const fovModified =
      Math.abs(fovState.currentFov - fovState.defaultFov) > 0.01;
    if (fovInput) fovInput.value = String(fovState.currentFov);

    return (
      <section
        class="viewports"
        aria-label="Map viewports"
        data-perspective-only={String(ws.perspectiveOnly)}
        mix={ref((node: HTMLElement) =>
          handle.props.onRefs({ viewports: node }),
        )}
      >
        <div class="viewport-frame">
          <div class="perspective-header">
            <span id="perspective-label">{controller.perspectiveLabel}</span>
            <details
              id="editor-fov"
              mix={ref((node: HTMLDetailsElement) => {
                fovDetails = node;
              })}
            >
              <summary id="editor-fov-trigger">
                FOV {Math.round(fovState.currentFov)}°{fovModified ? " *" : ""}
              </summary>
              <div class="editor-fov-controls">
                <label for="editor-fov-value">Vertical FOV (degrees)</label>
                <input
                  id="editor-fov-value"
                  type="number"
                  min="20"
                  max="120"
                  step="1"
                  defaultValue="60"
                  mix={[
                    ref((node: HTMLInputElement) => {
                      fovInput = node;
                      node.value = String(fovState.currentFov);
                    }),
                    on<HTMLInputElement>("change", (event) => {
                      controller.fov.set(event.currentTarget.valueAsNumber);
                    }),
                  ]}
                />
                <span id="editor-fov-default">
                  Default: {Math.round(fovState.defaultFov)}°
                </span>
                <button
                  id="editor-fov-reset"
                  type="button"
                  disabled={!fovModified}
                  mix={on("click", () => controller.fov.reset())}
                >
                  Reset to default
                </button>
                <button
                  id="editor-fov-save"
                  type="button"
                  disabled={!fovModified}
                  mix={on("click", () => controller.fov.save())}
                >
                  Use current as default
                </button>
                <button
                  id="editor-fov-factory"
                  type="button"
                  mix={on("click", () => controller.fov.factory())}
                >
                  Restore 60° default
                </button>
              </div>
            </details>
            <button
              id="perspective-only"
              type="button"
              aria-pressed={ws.perspectiveOnly}
              aria-label={
                ws.perspectiveOnly
                  ? "Restore four viewports"
                  : "Show Perspective only"
              }
              disabled={!ws.ready}
              mix={on("click", () => controller.workspace.toggle())}
            >
              {ws.perspectiveOnly ? "Restore" : "Expand"}
            </button>
          </div>
          <canvas
            id="perspective"
            aria-label="Perspective map viewport"
            mix={ref((node: HTMLCanvasElement) =>
              handle.props.onRefs({ perspective: node }),
            )}
          />
          <div data-viewport-overlay="lasso" aria-hidden="true" />
          <div data-viewport-overlay="transform-readout" aria-hidden="true" />
        </div>
        <div class="viewport-frame" hidden={ws.perspectiveOnly}>
          <span>XY</span>
          <canvas
            id="xy"
            aria-label="Top map viewport"
            mix={ref((node: HTMLCanvasElement) =>
              handle.props.onRefs({ xy: node }),
            )}
          />
          <div data-viewport-overlay="lasso" aria-hidden="true" />
          <div data-viewport-overlay="transform-readout" aria-hidden="true" />
        </div>
        <div class="viewport-frame" hidden={ws.perspectiveOnly}>
          <span>XZ</span>
          <canvas
            id="xz"
            aria-label="Front map viewport"
            mix={ref((node: HTMLCanvasElement) =>
              handle.props.onRefs({ xz: node }),
            )}
          />
          <div data-viewport-overlay="lasso" aria-hidden="true" />
          <div data-viewport-overlay="transform-readout" aria-hidden="true" />
        </div>
        <div class="viewport-frame" hidden={ws.perspectiveOnly}>
          <span>YZ</span>
          <canvas
            id="yz"
            aria-label="Side map viewport"
            mix={ref((node: HTMLCanvasElement) =>
              handle.props.onRefs({ yz: node }),
            )}
          />
          <div data-viewport-overlay="lasso" aria-hidden="true" />
          <div data-viewport-overlay="transform-readout" aria-hidden="true" />
        </div>
        <div
          class="viewport-resizer column-resizer"
          role="separator"
          aria-label="Resize viewport columns"
          aria-orientation="vertical"
          aria-valuemin={30}
          aria-valuemax={76}
          aria-valuenow={Math.round(ws.layout.column * 100)}
          tabIndex={0}
          data-resize="column"
          hidden={ws.perspectiveOnly}
          mix={resizerMix("column")}
        />
        <div
          class="viewport-resizer row-resizer"
          role="separator"
          aria-label="Resize viewport rows"
          aria-orientation="horizontal"
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(ws.layout.row * 100)}
          tabIndex={0}
          data-resize="row"
          hidden={ws.perspectiveOnly}
          mix={resizerMix("row")}
        />
        <div
          class="viewport-resizer cross-resizer"
          role="separator"
          aria-label="Resize viewport rows and columns"
          aria-valuetext={`Column ${Math.round(ws.layout.column * 100)}%, row ${Math.round(ws.layout.row * 100)}%`}
          tabIndex={0}
          data-resize="cross"
          hidden={ws.perspectiveOnly}
          mix={resizerMix("cross")}
        />
      </section>
    );
  };
}
