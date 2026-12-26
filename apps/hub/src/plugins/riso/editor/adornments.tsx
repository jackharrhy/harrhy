import { useStore } from "@harrhy/orbit/remix";
import type { ProseComponentRendererContext } from "@harrhy/prose";
import { css, on, ref, type Handle } from "remix/component";
import type { ResolvedRisoImageLayout } from "../../../shared/component-layout.ts";
import {
  REAL_TAPE_PNGS,
  STICKER_GLYPHS,
  clearSelectedAdornments,
  getSelectedAdornment,
  isPointerOverTrash,
  liveImageGesture,
  risoUiStore,
  selectAdornment,
  selectImageTarget,
  setTrashActive,
  setTrashHover,
  type SelectedImageTarget,
} from "./state.ts";

const touchNoneStyle = css({
  touchAction: "none",
});

function parseRotationFromStyle(style?: string): number {
  if (!style) return 0;
  const m = /(?:^|[^a-z-])rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/i.exec(style);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : 0;
}

function parsePctFromStyle(
  style: string | undefined,
  prop: "left" | "top",
): number | null {
  if (!style) return null;
  const re = new RegExp(
    `(?:^|;)\\s*${prop}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)%`,
    "i",
  );
  const m = re.exec(style);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function buildUpdatedAdornmentStyle(
  oldStyle: string | undefined,
  leftPct: number,
  topPct: number,
  rot: number,
): string {
  const kept: string[] = [];
  if (oldStyle) {
    for (const decl of oldStyle.split(";")) {
      const idx = decl.indexOf(":");
      if (idx < 0) continue;
      const key = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (
        !val ||
        key === "top" ||
        key === "bottom" ||
        key === "left" ||
        key === "right" ||
        key === "transform" ||
        key === "position"
      ) {
        continue;
      }
      kept.push(`${key}:${val}`);
    }
  }
  kept.push(
    "position:absolute",
    `left:${leftPct}%`,
    `top:${topPct}%`,
    `transform:translate(-50%, -50%) rotate(${rot}deg)`,
  );
  return kept.join(";");
}

interface InteractiveLayerSpec {
  key: string;
  layerType: "adornment" | "sticker";
  layerIndex: number;
  initialRot: number;
  initialPos: { leftPct: number; topPct: number } | null;
  onCommit: (leftPct: number, topPct: number, rot: number) => void;
  onDelete: () => void;
}

export function RisoInteractiveLayers(
  handle: Handle<{
    dom: HTMLElement;
    getStage: () => HTMLElement | null;
    props: Record<string, string>;
    layout: ResolvedRisoImageLayout;
    ctx: ProseComponentRendererContext;
    targetHandle: SelectedImageTarget;
    getRisoIndex: () => number;
  }>,
) {
  const elementRefs = new Map<string, HTMLElement>();
  const livePos = new Map<string, { leftPct: number; topPct: number }>();
  const liveRot = new Map<string, number>();
  let gizmoEl: HTMLDivElement | null = null;
  let gizmoRotating = false;
  let gizmoRotPointerId: number | null = null;
  let gizmoCx = 0;
  let gizmoCy = 0;
  let gizmoStartAngle = 0;
  let gizmoBaseRot = 0;
  let gizmoLiveRot = 0;
  let gizmoRisoIdx = -1;
  let gizmoActivePos = { leftPct: 50, topPct: 50 };

  let movingKey: string | null = null;
  let movePointerId: number | null = null;
  let moved = false;
  let moveStartX = 0;
  let moveStartY = 0;
  let moveStartPos = { leftPct: 50, topPct: 50 };
  let moveRisoIdx = -1;

  useStore(handle, risoUiStore);

  function readLayerPct(spec: InteractiveLayerSpec): {
    leftPct: number;
    topPct: number;
  } {
    const cached = livePos.get(spec.key);
    if (cached) return cached;
    if (spec.initialPos) return spec.initialPos;
    const stage = handle.props.getStage();
    const el = elementRefs.get(spec.key);
    if (!stage || !el) return { leftPct: 50, topPct: 50 };
    const sRect = stage.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (sRect.width <= 0 || sRect.height <= 0) {
      return { leftPct: 50, topPct: 50 };
    }
    const cx = eRect.left + eRect.width / 2;
    const cy = eRect.top + eRect.height / 2;
    return {
      leftPct: Math.round(((cx - sRect.left) / sRect.width) * 1000) / 10,
      topPct: Math.round(((cy - sRect.top) / sRect.height) * 1000) / 10,
    };
  }

  function applyLayerVisual(
    key: string,
    leftPct: number,
    topPct: number,
    rot: number,
  ) {
    livePos.set(key, { leftPct, topPct });
    liveRot.set(key, rot);
    const el = elementRefs.get(key);
    if (el) {
      el.style.position = "absolute";
      el.style.right = "auto";
      el.style.bottom = "auto";
      el.style.left = `${leftPct}%`;
      el.style.top = `${topPct}%`;
      el.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    }
    if (gizmoEl) {
      gizmoEl.style.left = `${leftPct}%`;
      gizmoEl.style.top = `${topPct}%`;
    }
  }

  return () => {
    const { dom, getStage, props, layout, ctx, targetHandle, getRisoIndex } =
      handle.props;
    const { adornments, stickers } = layout;

    const specs: InteractiveLayerSpec[] = [
      ...adornments.map((layer, idx): InteractiveLayerSpec => {
        const leftPct = parsePctFromStyle(layer.style, "left");
        const topPct = parsePctFromStyle(layer.style, "top");
        return {
          key: `adornment:${idx}`,
          layerType: "adornment",
          layerIndex: idx,
          initialRot: parseRotationFromStyle(layer.style),
          initialPos:
            leftPct !== null && topPct !== null ? { leftPct, topPct } : null,
          onCommit: (nextLeft, nextTop, rot) => {
            livePos.delete(`adornment:${idx}`);
            liveRot.delete(`adornment:${idx}`);
            const next = adornments.map((item, i) =>
              i === idx
                ? {
                    ...item,
                    style: buildUpdatedAdornmentStyle(
                      item.style,
                      nextLeft,
                      nextTop,
                      rot,
                    ),
                  }
                : item,
            );
            ctx.updateProps({ ...props, adornments: JSON.stringify(next) });
          },
          onDelete: () => {
            livePos.delete(`adornment:${idx}`);
            liveRot.delete(`adornment:${idx}`);
            const next = adornments.filter((_, i) => i !== idx);
            const nextProps = { ...props };
            if (next.length > 0) nextProps.adornments = JSON.stringify(next);
            else delete nextProps.adornments;
            ctx.updateProps(nextProps);
          },
        };
      }),
      ...stickers.map((st, sIdx): InteractiveLayerSpec => {
        const key = `sticker:${st.id}`;
        return {
          key,
          layerType: "sticker",
          layerIndex: sIdx,
          initialRot: st.rot ?? 0,
          initialPos: { leftPct: st.x, topPct: st.y },
          onCommit: (nextLeft, nextTop, rot) => {
            livePos.delete(key);
            liveRot.delete(key);
            const next = stickers.map((item) =>
              item.id === st.id
                ? { ...item, x: nextLeft, y: nextTop, rot }
                : item,
            );
            ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
          },
          onDelete: () => {
            livePos.delete(key);
            liveRot.delete(key);
            const next = stickers.filter((item) => item.id !== st.id);
            const nextProps = { ...props };
            if (next.length > 0) nextProps.stickers = JSON.stringify(next);
            else delete nextProps.stickers;
            ctx.updateProps(nextProps);
          },
        };
      }),
    ];

    const selected = getSelectedAdornment();
    const selectedSpec =
      selected?.dom === dom
        ? (specs.find((s) => s.key === selected.key) ?? null)
        : null;

    const makeLayerMixins = <T extends HTMLElement>(
      spec: InteractiveLayerSpec,
    ) => [
      touchNoneStyle,
      ref<T>((node, signal) => {
        elementRefs.set(spec.key, node);
        signal.addEventListener("abort", () => {
          elementRefs.delete(spec.key);
        });
      }),
      on<T, "pointerdown">("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        selectImageTarget(targetHandle);
        const pos = readLayerPct(spec);
        selectAdornment({
          dom,
          key: spec.key,
          leftPct: pos.leftPct,
          topPct: pos.topPct,
        });
        moveStartPos = pos;
        moveStartX = e.clientX;
        moveStartY = e.clientY;
        moveRisoIdx = getRisoIndex();
        movingKey = spec.key;
        moved = false;
        movePointerId = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        setTrashActive(true);
      }),
      on<T, "pointermove">("pointermove", (e) => {
        if (movingKey !== spec.key || e.pointerId !== movePointerId) return;
        const dx = e.clientX - moveStartX;
        const dy = e.clientY - moveStartY;
        if (!moved && Math.hypot(dx, dy) < 2) return;
        moved = true;
        const stage = getStage();
        if (!stage) return;
        const sRect = stage.getBoundingClientRect();
        if (sRect.width <= 0 || sRect.height <= 0) return;
        const leftPct = Math.max(
          -15,
          Math.min(
            115,
            Math.round((moveStartPos.leftPct + (dx / sRect.width) * 100) * 10) /
              10,
          ),
        );
        const topPct = Math.max(
          -15,
          Math.min(
            115,
            Math.round((moveStartPos.topPct + (dy / sRect.height) * 100) * 10) /
              10,
          ),
        );
        const curRot = liveRot.get(spec.key) ?? spec.initialRot;
        applyLayerVisual(spec.key, leftPct, topPct, curRot);
        setTrashHover(isPointerOverTrash(e.clientX, e.clientY));
        if (moveRisoIdx >= 0) {
          liveImageGesture.set({
            index: moveRisoIdx,
            adornment: {
              layerType: spec.layerType,
              layerIndex: spec.layerIndex,
              leftPct,
              topPct,
              rot: curRot,
            },
          });
        }
      }),
      on<T, "pointerup">("pointerup", (e) => {
        finishMove(spec, e);
      }),
      on<T, "pointercancel">("pointercancel", (e) => {
        finishMove(spec, e);
      }),
      on<T, "click">("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
      }),
    ];

    const finishMove = (spec: InteractiveLayerSpec, e: PointerEvent) => {
      if (movingKey !== spec.key || e.pointerId !== movePointerId) return;
      movingKey = null;
      movePointerId = null;
      setTrashActive(false);
      setTrashHover(false);
      if (moved && isPointerOverTrash(e.clientX, e.clientY)) {
        clearSelectedAdornments();
        liveImageGesture.set(null);
        spec.onDelete();
        return;
      }
      const pos = livePos.get(spec.key);
      if (moved && pos) {
        const curRot = liveRot.get(spec.key) ?? spec.initialRot;
        selectAdornment({
          dom,
          key: spec.key,
          leftPct: pos.leftPct,
          topPct: pos.topPct,
        });
        if (moveRisoIdx >= 0) {
          liveImageGesture.set({
            index: moveRisoIdx,
            adornment: {
              layerType: spec.layerType,
              layerIndex: spec.layerIndex,
              leftPct: pos.leftPct,
              topPct: pos.topPct,
              rot: curRot,
            },
          });
        }
        spec.onCommit(pos.leftPct, pos.topPct, curRot);
      }
    };

    const gizmoCoords = selectedSpec
      ? readLayerPct(selectedSpec)
      : { leftPct: 50, topPct: 50 };

    return (
      <>
        {adornments.map((layer, idx) => {
          const spec = specs[idx]!;
          const isSelected = selectedSpec?.key === spec.key;
          return (
            <img
              key={spec.key}
              src={layer.src}
              alt=""
              class="riso-placed-adornment-img"
              draggable={false}
              title="Click to rotate or delete · drag to move"
              data-adorn-selected={isSelected ? "true" : undefined}
              style={layer.style}
              mix={makeLayerMixins<HTMLImageElement>(spec)}
            />
          );
        })}

        {stickers.map((st, sIdx) => {
          const spec = specs[adornments.length + sIdx]!;
          const isSelected = selectedSpec?.key === spec.key;
          const tape = st.imgSrc
            ? { src: st.imgSrc, filter: st.filter }
            : REAL_TAPE_PNGS.find((t) => t.id === st.kind);
          const stickerStyle: Record<string, string> = {
            left: `${st.x}%`,
            top: `${st.y}%`,
            transform: `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`,
          };
          if (tape?.filter) stickerStyle.filter = tape.filter;

          if (tape) {
            return (
              <img
                key={st.id}
                src={tape.src}
                alt=""
                class="riso-placed-sticker riso-placed-tape-png"
                draggable={false}
                title="Click to rotate or delete · drag to move"
                data-adorn-selected={isSelected ? "true" : undefined}
                style={stickerStyle}
                mix={makeLayerMixins<HTMLImageElement>(spec)}
              />
            );
          }

          const meta = STICKER_GLYPHS[st.kind] ?? {
            label: st.kind,
            glyph: "✦",
            cls: "sticker-stamp",
          };

          return (
            <span
              key={st.id}
              class={`riso-placed-sticker ${meta.cls}`}
              draggable={false}
              title="Click to rotate or delete · drag to move"
              data-adorn-selected={isSelected ? "true" : undefined}
              style={stickerStyle}
              mix={makeLayerMixins<HTMLSpanElement>(spec)}
            >
              {meta.glyph}
            </span>
          );
        })}

        {selectedSpec ? (
          <div
            class="riso-adorn-gizmo"
            style={{
              left: `${gizmoCoords.leftPct}%`,
              top: `${gizmoCoords.topPct}%`,
            }}
            mix={ref((node) => {
              gizmoEl = node as HTMLDivElement;
            })}
          >
            <button
              type="button"
              class="riso-adorn-delete"
              title="Remove adornment"
              aria-label="Remove adornment"
              mix={[
                on("pointerdown", (e) => e.stopPropagation()),
                on("click", (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  clearSelectedAdornments();
                  liveImageGesture.set(null);
                  selectedSpec.onDelete();
                }),
              ]}
            >
              ×
            </button>

            <button
              type="button"
              class="riso-adorn-rotate"
              title="Drag to rotate · double-click to reset"
              aria-label="Drag to rotate adornment"
              data-dragging={gizmoRotating ? "true" : "false"}
              mix={[
                on("pointerdown", (e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const targetEl = elementRefs.get(selectedSpec.key);
                  if (!targetEl) return;
                  gizmoActivePos = readLayerPct(selectedSpec);
                  const eRect = targetEl.getBoundingClientRect();
                  gizmoCx = eRect.left + eRect.width / 2;
                  gizmoCy = eRect.top + eRect.height / 2;
                  gizmoStartAngle =
                    (Math.atan2(e.clientY - gizmoCy, e.clientX - gizmoCx) *
                      180) /
                    Math.PI;
                  const curRot =
                    liveRot.get(selectedSpec.key) ?? selectedSpec.initialRot;
                  gizmoBaseRot = curRot;
                  gizmoLiveRot = curRot;
                  gizmoRisoIdx = getRisoIndex();
                  gizmoRotating = true;
                  gizmoRotPointerId = e.pointerId;
                  const btn = e.currentTarget as HTMLButtonElement;
                  btn.dataset.dragging = "true";
                  btn.setPointerCapture(e.pointerId);
                }),
                on("pointermove", (e) => {
                  if (!gizmoRotating || e.pointerId !== gizmoRotPointerId) {
                    return;
                  }
                  const angle =
                    (Math.atan2(e.clientY - gizmoCy, e.clientX - gizmoCx) *
                      180) /
                    Math.PI;
                  let delta = angle - gizmoStartAngle;
                  if (delta > 180) delta -= 360;
                  if (delta < -180) delta += 360;
                  let next = gizmoBaseRot + delta;
                  if (e.shiftKey) {
                    next = Math.round(next / 15) * 15;
                  } else if (Math.abs(next) < 1.2) {
                    next = 0;
                  } else {
                    next = Math.round(next * 10) / 10;
                  }
                  gizmoLiveRot = next;
                  applyLayerVisual(
                    selectedSpec.key,
                    gizmoActivePos.leftPct,
                    gizmoActivePos.topPct,
                    next,
                  );
                  if (gizmoRisoIdx >= 0) {
                    liveImageGesture.set({
                      index: gizmoRisoIdx,
                      adornment: {
                        layerType: selectedSpec.layerType,
                        layerIndex: selectedSpec.layerIndex,
                        leftPct: gizmoActivePos.leftPct,
                        topPct: gizmoActivePos.topPct,
                        rot: next,
                      },
                    });
                  }
                }),
                on("pointerup", (e) => {
                  if (!gizmoRotating || e.pointerId !== gizmoRotPointerId) {
                    return;
                  }
                  gizmoRotating = false;
                  gizmoRotPointerId = null;
                  (e.currentTarget as HTMLButtonElement).dataset.dragging =
                    "false";
                  const committed = Math.round(gizmoLiveRot * 10) / 10;
                  if (committed !== gizmoBaseRot) {
                    if (gizmoRisoIdx >= 0) {
                      liveImageGesture.set({
                        index: gizmoRisoIdx,
                        adornment: {
                          layerType: selectedSpec.layerType,
                          layerIndex: selectedSpec.layerIndex,
                          leftPct: gizmoActivePos.leftPct,
                          topPct: gizmoActivePos.topPct,
                          rot: committed,
                        },
                      });
                    }
                    selectedSpec.onCommit(
                      gizmoActivePos.leftPct,
                      gizmoActivePos.topPct,
                      committed,
                    );
                  } else {
                    liveImageGesture.set(null);
                  }
                }),
                on("pointercancel", (e) => {
                  if (!gizmoRotating || e.pointerId !== gizmoRotPointerId) {
                    return;
                  }
                  gizmoRotating = false;
                  gizmoRotPointerId = null;
                  (e.currentTarget as HTMLButtonElement).dataset.dragging =
                    "false";
                  liveImageGesture.set(null);
                }),
                on("dblclick", (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const p = readLayerPct(selectedSpec);
                  applyLayerVisual(selectedSpec.key, p.leftPct, p.topPct, 0);
                  const idx = getRisoIndex();
                  if (idx >= 0) {
                    liveImageGesture.set({
                      index: idx,
                      adornment: {
                        layerType: selectedSpec.layerType,
                        layerIndex: selectedSpec.layerIndex,
                        leftPct: p.leftPct,
                        topPct: p.topPct,
                        rot: 0,
                      },
                    });
                  }
                  selectedSpec.onCommit(p.leftPct, p.topPct, 0);
                }),
              ]}
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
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
      </>
    );
  };
}
