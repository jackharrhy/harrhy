import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";
import { InlineRename } from "@harrhy/ui/interactive";
import { on, ref, type Handle } from "remix/component";
import { mountProseNodeComponent } from "../../../client/prose-node-ui.tsx";
import {
  resolveRisoImageLayout,
  type PlacedSticker,
} from "../../../shared/component-layout.ts";
import { RisoInteractiveLayers } from "./adornments.tsx";
import { RisoGearSettings } from "./popover.tsx";
import {
  REAL_TAPE_PNGS,
  clearSelectedAdornments,
  getActiveDrag,
  getSelectedAdornment,
  getSelectedImage,
  liveImageGesture,
  selectImageTarget,
  setActiveDrag,
  setTrashActive,
  type SelectedImageTarget,
} from "./state.ts";

function RisoImageNodeView(
  handle: Handle<{
    dom: HTMLElement;
    ctx: ProseComponentRendererContext;
  }>,
) {
  let stageEl: HTMLDivElement | null = null;
  let dropOver = false;

  let rotating = false;
  let rotatePointerId: number | null = null;
  let rotateCenterX = 0;
  let rotateCenterY = 0;
  let rotateStartAngle = 0;
  let rotateBaseDeg = 0;
  let rotateCurrentDeg = 0;
  let rotateRisoIndex = -1;

  handle.signal.addEventListener("abort", () => {
    const { dom } = handle.props;
    if (getSelectedImage()?.dom === dom) {
      selectImageTarget(null);
    }
    if (getSelectedAdornment()?.dom === dom) {
      clearSelectedAdornments();
    }
  });

  return () => {
    const { dom, ctx } = handle.props;
    const props = { ...ctx.props };
    const layout = resolveRisoImageLayout(props);
    dom.dataset.align = layout.align;

    const {
      risoInk,
      adornment,
      label: labelText,
      caption: captionText,
      rotate: rotateDeg,
      stickers,
    } = layout;
    const src = layout.src ? encodeProseAssetSrc(layout.src, ctx.siteId) : "";

    const targetHandle: SelectedImageTarget = {
      dom,
      applyFrame(frame) {
        const next = { ...props };
        if (frame && frame !== adornment) next.adornment = frame;
        else delete next.adornment;
        ctx.updateProps(next);
      },
      applyRiso(ink) {
        const next = { ...props };
        if (ink && ink !== risoInk) next.riso = ink;
        else delete next.riso;
        ctx.updateProps(next);
      },
      addLabel() {
        ctx.updateProps({ ...props, label: props.label || "Label" });
      },
      addSticker(kind) {
        const tape = REAL_TAPE_PNGS.find((t) => t.id === kind);
        const next: PlacedSticker[] = [
          ...stickers,
          {
            id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            kind,
            x: tape ? 12 : 78,
            y: tape ? 6 : 22,
            rot: tape ? -25 : Math.round((Math.random() - 0.5) * 16),
            imgSrc: tape?.src,
            filter: tape?.filter,
          },
        ];
        ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
      },
    };

    if (getSelectedImage()?.dom === dom) {
      selectImageTarget(targetHandle);
    }

    const getRisoIndex = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          "#prose-editor-host .prose-component-image, #prose-editor-host .prose-component-risoimage",
        ),
      ).indexOf(dom);

    const endRotate = (e: PointerEvent) => {
      if (!rotating || e.pointerId !== rotatePointerId) return;
      rotating = false;
      rotatePointerId = null;
      (e.currentTarget as HTMLButtonElement).dataset.dragging = "false";
      const committed = Math.round(rotateCurrentDeg * 10) / 10;
      if (committed !== rotateDeg) {
        if (rotateRisoIndex >= 0) {
          liveImageGesture.set({ index: rotateRisoIndex, rotate: committed });
        }
        const nextProps = { ...props };
        if (committed === 0) delete nextProps.rotate;
        else nextProps.rotate = String(committed);
        ctx.updateProps(nextProps);
      } else {
        liveImageGesture.set(null);
      }
    };

    const imgStyle: Record<string, string> = {};
    if (layout.width) imgStyle.maxWidth = `${layout.width}px`;
    if (layout.borderCss) {
      imgStyle.border = layout.borderCss;
      imgStyle.boxSizing = "border-box";
    }

    return (
      <div
        class="riso-canvas-wrap"
        mix={on("click", (e) => {
          e.stopPropagation();
          selectImageTarget(targetHandle);
        })}
      >
        <div
          class="riso-canvas-stage"
          data-adornment={adornment || undefined}
          data-riso={risoInk || undefined}
          data-drop-over={dropOver ? "true" : undefined}
          style={{
            transform: rotateDeg !== 0 ? `rotate(${rotateDeg}deg)` : undefined,
          }}
          mix={[
            ref((node) => {
              stageEl = node as HTMLDivElement;
            }),
            on("dragover", (e) => {
              if (!getActiveDrag()) return;
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
              if (!dropOver) {
                dropOver = true;
                void handle.update();
              }
            }),
            on("dragleave", (e) => {
              const stage = e.currentTarget as HTMLElement;
              if (!stage.contains(e.relatedTarget as Node | null) && dropOver) {
                dropOver = false;
                void handle.update();
              }
            }),
            on("drop", (e) => {
              if (dropOver) {
                dropOver = false;
                void handle.update();
              }
              const payload = getActiveDrag();
              if (!payload) return;
              e.preventDefault();
              e.stopPropagation();
              setActiveDrag(null);
              setTrashActive(false);

              const stage = e.currentTarget as HTMLElement;
              const rect = stage.getBoundingClientRect();
              const x = Math.round(
                Math.max(
                  6,
                  Math.min(
                    94,
                    ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100,
                  ),
                ),
              );
              const y = Math.round(
                Math.max(
                  6,
                  Math.min(
                    94,
                    ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100,
                  ),
                ),
              );

              if (payload.source === "easel") {
                if (payload.kind === "frame") {
                  ctx.updateProps({ ...props, adornment: payload.value });
                } else if (payload.kind === "riso") {
                  ctx.updateProps({ ...props, riso: payload.value });
                } else if (payload.kind === "label") {
                  ctx.updateProps({ ...props, label: props.label || "Label" });
                } else if (payload.kind === "sticker") {
                  const tape = REAL_TAPE_PNGS.find(
                    (t) => t.id === payload.stickerKind,
                  );
                  const next: PlacedSticker[] = [
                    ...stickers,
                    {
                      id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                      kind: payload.stickerKind,
                      x,
                      y,
                      rot: tape ? -25 : Math.round((Math.random() - 0.5) * 16),
                      imgSrc: tape?.src,
                      filter: tape?.filter,
                    },
                  ];
                  ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
                }
              } else if (
                payload.source === "canvas" &&
                payload.kind === "sticker"
              ) {
                const next = stickers.map((s) =>
                  s.id === payload.stickerId ? { ...s, x, y } : s,
                );
                ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
              }
            }),
          ]}
        >
          {src ? (
            <img
              src={src}
              alt={layout.alt}
              class="riso-canvas-img"
              draggable={false}
              style={imgStyle}
            />
          ) : (
            <button
              type="button"
              class="riso-canvas-empty"
              mix={on("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                ctx.pickAsset?.((url, name) => {
                  ctx.updateProps({
                    ...props,
                    src: url,
                    alt: props.alt || name,
                  });
                });
              })}
            >
              + Choose image
            </button>
          )}

          <RisoInteractiveLayers
            dom={dom}
            getStage={() => stageEl}
            props={props}
            layout={layout}
            ctx={ctx}
            targetHandle={targetHandle}
            getRisoIndex={getRisoIndex}
          />

          {labelText ? (
            <InlineRename
              value={labelText}
              allowEmpty
              commitUnchanged
              inputClass="riso-canvas-label-input"
              ariaLabel="Image label"
              onCommit={(trimmed) => {
                const nextProps = { ...props };
                if (trimmed) nextProps.label = trimmed;
                else delete nextProps.label;
                if (trimmed !== labelText) {
                  ctx.updateProps(nextProps);
                }
              }}
              renderDisplay={(startEditing) => (
                <span
                  class="riso-canvas-label"
                  draggable
                  title="Click to edit · Drag to Trash to remove"
                  mix={[
                    on("click", (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      startEditing();
                    }),
                    on("dragstart", (e) => {
                      setActiveDrag({
                        source: "canvas",
                        kind: "label",
                        remove: () => {
                          const nextProps = { ...props };
                          delete nextProps.label;
                          ctx.updateProps(nextProps);
                        },
                      });
                      if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", "label");
                      }
                      setTrashActive(true);
                    }),
                    on("dragend", () => {
                      setActiveDrag(null);
                      setTrashActive(false);
                    }),
                  ]}
                >
                  {labelText}
                </span>
              )}
            />
          ) : null}

          <RisoGearSettings
            dom={dom}
            getStage={() => stageEl}
            props={props}
            layout={layout}
            ctx={ctx}
            targetHandle={targetHandle}
          />

          {src ? (
            <div class="riso-rotate-wrap">
              <button
                type="button"
                class="riso-rotate-handle"
                title="Drag to rotate · double-click to reset"
                aria-label="Drag to rotate image"
                data-dragging={rotating ? "true" : "false"}
                mix={[
                  on("pointerdown", (e) => {
                    if (e.button !== 0 || !stageEl) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = stageEl.getBoundingClientRect();
                    rotateCenterX = rect.left + rect.width / 2;
                    rotateCenterY = rect.top + rect.height / 2;
                    rotateStartAngle =
                      (Math.atan2(
                        e.clientY - rotateCenterY,
                        e.clientX - rotateCenterX,
                      ) *
                        180) /
                      Math.PI;
                    rotateBaseDeg = rotateDeg;
                    rotateCurrentDeg = rotateDeg;
                    rotateRisoIndex = getRisoIndex();
                    rotating = true;
                    rotatePointerId = e.pointerId;
                    const btn = e.currentTarget as HTMLButtonElement;
                    btn.dataset.dragging = "true";
                    btn.setPointerCapture(e.pointerId);
                  }),
                  on("pointermove", (e) => {
                    if (!rotating || e.pointerId !== rotatePointerId) return;
                    const angle =
                      (Math.atan2(
                        e.clientY - rotateCenterY,
                        e.clientX - rotateCenterX,
                      ) *
                        180) /
                      Math.PI;
                    let delta = angle - rotateStartAngle;
                    if (delta > 180) delta -= 360;
                    if (delta < -180) delta += 360;
                    let next = Math.max(
                      -45,
                      Math.min(45, rotateBaseDeg + delta),
                    );
                    if (e.shiftKey) {
                      next = Math.round(next / 5) * 5;
                    } else if (Math.abs(next) < 0.6) {
                      next = 0;
                    } else {
                      next = Math.round(next * 10) / 10;
                    }
                    rotateCurrentDeg = next;
                    if (stageEl) {
                      stageEl.style.transform =
                        next === 0 ? "" : `rotate(${next}deg)`;
                    }
                    if (rotateRisoIndex >= 0) {
                      liveImageGesture.set({
                        index: rotateRisoIndex,
                        rotate: next,
                      });
                    }
                  }),
                  on("pointerup", (e) => endRotate(e)),
                  on("pointercancel", (e) => endRotate(e)),
                  on("dblclick", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const nextProps = { ...props };
                    delete nextProps.rotate;
                    ctx.updateProps(nextProps);
                  }),
                ]}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M13 8a5 5 0 1 1-1.35-3.4" />
                  <path d="M13 2.5v2.6h-2.6" />
                </svg>
              </button>
            </div>
          ) : null}
        </div>

        {captionText ? (
          <div class="riso-caption-static">{captionText}</div>
        ) : null}
      </div>
    );
  };
}

export const renderRisoImageNode: ProseComponentRenderer = (
  dom: HTMLElement,
  ctx: ProseComponentRendererContext,
) => mountProseNodeComponent(dom, <RisoImageNodeView dom={dom} ctx={ctx} />);
