import type { ProseComponentRendererContext } from "@harrhy/prose";
import type { resolveRisoImageLayout } from "../../../shared/component-layout.ts";
import {
  clearSelectedAdornments,
  isPointerOverTrash,
  liveImageGesture,
  REAL_TAPE_PNGS,
  selectImageTarget,
  setTrashActive,
  STICKER_GLYPHS,
  type SelectedImageTarget,
} from "./state.ts";

export function parseRotationFromStyle(style?: string): number {
  if (!style) return 0;
  const m = /(?:^|[^a-z-])rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/i.exec(style);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : 0;
}

export function buildUpdatedAdornmentStyle(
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

export function appendInteractiveLayers(opts: {
  stage: HTMLElement;
  props: Record<string, string>;
  layout: ReturnType<typeof resolveRisoImageLayout>;
  ctx: ProseComponentRendererContext;
  targetHandle: SelectedImageTarget;
  getRisoIndex: () => number;
}): void {
  const { stage, props, layout, ctx, targetHandle, getRisoIndex } = opts;
  const { adornments, stickers } = layout;

  const attachInteractiveAdornment = (itemOpts: {
    el: HTMLElement;
    layerType: "adornment" | "sticker";
    layerIndex: number;
    initialRot: number;
    initialPos?: { leftPct: number; topPct: number };
    onCommit: (leftPct: number, topPct: number, rot: number) => void;
    onDelete: () => void;
  }) => {
    const { el, layerType, layerIndex, onCommit, onDelete } = itemOpts;
    let curRot = itemOpts.initialRot;
    let curPos = itemOpts.initialPos ?? null;

    el.draggable = false;
    el.style.touchAction = "none";
    el.title = "Click to rotate or delete · drag to move";

    const readCurrentPct = (): { leftPct: number; topPct: number } => {
      if (curPos) return curPos;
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
    };

    const applyVisual = (leftPct: number, topPct: number, rot: number) => {
      curPos = { leftPct, topPct };
      curRot = rot;
      el.style.position = "absolute";
      el.style.right = "auto";
      el.style.bottom = "auto";
      el.style.left = `${leftPct}%`;
      el.style.top = `${topPct}%`;
      el.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    };

    const mountGizmo = () => {
      clearSelectedAdornments();
      el.dataset.adornSelected = "true";
      const pos = readCurrentPct();

      const gizmo = document.createElement("div");
      gizmo.className = "riso-adorn-gizmo";
      const syncGizmo = (leftPct: number, topPct: number) => {
        gizmo.style.left = `${leftPct}%`;
        gizmo.style.top = `${topPct}%`;
      };
      syncGizmo(pos.leftPct, pos.topPct);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "riso-adorn-delete";
      delBtn.title = "Remove adornment";
      delBtn.setAttribute("aria-label", "Remove adornment");
      delBtn.textContent = "×";
      delBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
      delBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearSelectedAdornments();
        liveImageGesture.set(null);
        onDelete();
      });

      const rotBtn = document.createElement("button");
      rotBtn.type = "button";
      rotBtn.className = "riso-adorn-rotate";
      rotBtn.title = "Drag to rotate · double-click to reset";
      rotBtn.setAttribute("aria-label", "Drag to rotate adornment");
      rotBtn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.35-3.4"/><path d="M13 2.5v2.6h-2.6"/></svg>';

      let rotating = false;
      let rotPointerId: number | null = null;
      let cx = 0;
      let cy = 0;
      let startAngle = 0;
      let baseRot = curRot;
      let liveRot = curRot;
      let rIdx = -1;
      let activePos = pos;

      rotBtn.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        activePos = readCurrentPct();
        const eRect = el.getBoundingClientRect();
        cx = eRect.left + eRect.width / 2;
        cy = eRect.top + eRect.height / 2;
        startAngle =
          (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
        baseRot = curRot;
        liveRot = curRot;
        rIdx = getRisoIndex();
        rotating = true;
        rotPointerId = e.pointerId;
        rotBtn.dataset.dragging = "true";
        rotBtn.setPointerCapture(e.pointerId);
      });

      rotBtn.addEventListener("pointermove", (e) => {
        if (!rotating || e.pointerId !== rotPointerId) return;
        const angle =
          (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
        let delta = angle - startAngle;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        let next = baseRot + delta;
        if (e.shiftKey) {
          next = Math.round(next / 15) * 15;
        } else if (Math.abs(next) < 1.2) {
          next = 0;
        } else {
          next = Math.round(next * 10) / 10;
        }
        liveRot = next;
        applyVisual(activePos.leftPct, activePos.topPct, next);
        if (rIdx >= 0) {
          liveImageGesture.set({
            index: rIdx,
            adornment: {
              layerType,
              layerIndex,
              leftPct: activePos.leftPct,
              topPct: activePos.topPct,
              rot: next,
            },
          });
        }
      });

      const endRot = (e: PointerEvent) => {
        if (!rotating || e.pointerId !== rotPointerId) return;
        rotating = false;
        rotPointerId = null;
        rotBtn.dataset.dragging = "false";
        const committed = Math.round(liveRot * 10) / 10;
        if (committed !== baseRot) {
          if (rIdx >= 0) {
            liveImageGesture.set({
              index: rIdx,
              adornment: {
                layerType,
                layerIndex,
                leftPct: activePos.leftPct,
                topPct: activePos.topPct,
                rot: committed,
              },
            });
          }
          onCommit(activePos.leftPct, activePos.topPct, committed);
        } else {
          liveImageGesture.set(null);
        }
      };

      rotBtn.addEventListener("pointerup", endRot);
      rotBtn.addEventListener("pointercancel", endRot);
      rotBtn.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const p = readCurrentPct();
        applyVisual(p.leftPct, p.topPct, 0);
        const idx = getRisoIndex();
        if (idx >= 0) {
          liveImageGesture.set({
            index: idx,
            adornment: {
              layerType,
              layerIndex,
              leftPct: p.leftPct,
              topPct: p.topPct,
              rot: 0,
            },
          });
        }
        onCommit(p.leftPct, p.topPct, 0);
      });

      gizmo.appendChild(delBtn);
      gizmo.appendChild(rotBtn);
      stage.appendChild(gizmo);
      return syncGizmo;
    };

    let moving = false;
    let moved = false;
    let movePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let startPos = { leftPct: 50, topPct: 50 };
    let rIdx = -1;
    let syncGizmoFn: ((l: number, t: number) => void) | null = null;

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      selectImageTarget(targetHandle);
      syncGizmoFn = mountGizmo();
      startPos = readCurrentPct();
      startX = e.clientX;
      startY = e.clientY;
      rIdx = getRisoIndex();
      moving = true;
      moved = false;
      movePointerId = e.pointerId;
      el.setPointerCapture(e.pointerId);
      setTrashActive(true);
    });

    el.addEventListener("pointermove", (e) => {
      if (!moving || e.pointerId !== movePointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      const sRect = stage.getBoundingClientRect();
      if (sRect.width <= 0 || sRect.height <= 0) return;
      const leftPct = Math.max(
        -15,
        Math.min(
          115,
          Math.round((startPos.leftPct + (dx / sRect.width) * 100) * 10) / 10,
        ),
      );
      const topPct = Math.max(
        -15,
        Math.min(
          115,
          Math.round((startPos.topPct + (dy / sRect.height) * 100) * 10) / 10,
        ),
      );
      applyVisual(leftPct, topPct, curRot);
      syncGizmoFn?.(leftPct, topPct);
      const trash = document.getElementById("adornment-easel-trash");
      if (trash) {
        if (isPointerOverTrash(e.clientX, e.clientY)) {
          trash.dataset.hover = "true";
        } else {
          delete trash.dataset.hover;
        }
      }
      if (rIdx >= 0) {
        liveImageGesture.set({
          index: rIdx,
          adornment: {
            layerType,
            layerIndex,
            leftPct,
            topPct,
            rot: curRot,
          },
        });
      }
    });

    const endMove = (e: PointerEvent) => {
      if (!moving || e.pointerId !== movePointerId) return;
      moving = false;
      movePointerId = null;
      setTrashActive(false);
      const trash = document.getElementById("adornment-easel-trash");
      if (trash) delete trash.dataset.hover;
      if (moved && isPointerOverTrash(e.clientX, e.clientY)) {
        clearSelectedAdornments();
        liveImageGesture.set(null);
        onDelete();
        return;
      }
      if (moved && curPos) {
        if (rIdx >= 0) {
          liveImageGesture.set({
            index: rIdx,
            adornment: {
              layerType,
              layerIndex,
              leftPct: curPos.leftPct,
              topPct: curPos.topPct,
              rot: curRot,
            },
          });
        }
        onCommit(curPos.leftPct, curPos.topPct, curRot);
      }
    };

    el.addEventListener("pointerup", endMove);
    el.addEventListener("pointercancel", endMove);
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  };

  // Existing real PNG adornment layers from Andrew's site (click to move/rotate/delete!)
  for (let idx = 0; idx < adornments.length; idx++) {
    const layer = adornments[idx]!;
    const aImg = document.createElement("img");
    aImg.src = layer.src;
    aImg.alt = "";
    aImg.className = "riso-placed-adornment-img";
    if (layer.style) aImg.setAttribute("style", layer.style);
    attachInteractiveAdornment({
      el: aImg,
      layerType: "adornment",
      layerIndex: idx,
      initialRot: parseRotationFromStyle(layer.style),
      onCommit: (leftPct, topPct, rot) => {
        const next = adornments.map((item, i) =>
          i === idx
            ? {
                ...item,
                style: buildUpdatedAdornmentStyle(
                  item.style,
                  leftPct,
                  topPct,
                  rot,
                ),
              }
            : item,
        );
        ctx.updateProps({ ...props, adornments: JSON.stringify(next) });
      },
      onDelete: () => {
        const next = adornments.filter((_, i) => i !== idx);
        const nextProps = { ...props };
        if (next.length > 0) nextProps.adornments = JSON.stringify(next);
        else delete nextProps.adornments;
        ctx.updateProps(nextProps);
      },
    });
    stage.appendChild(aImg);
  }

  for (let sIdx = 0; sIdx < stickers.length; sIdx++) {
    const st = stickers[sIdx]!;
    const tape = st.imgSrc
      ? { src: st.imgSrc, filter: st.filter }
      : REAL_TAPE_PNGS.find((t) => t.id === st.kind);
    const el: HTMLElement = tape
      ? (() => {
          const img = document.createElement("img");
          img.src = tape.src;
          img.alt = "";
          img.className = "riso-placed-sticker riso-placed-tape-png";
          if (tape.filter) img.style.filter = tape.filter;
          return img;
        })()
      : (() => {
          const meta = STICKER_GLYPHS[st.kind] ?? {
            label: st.kind,
            glyph: "✦",
            cls: "sticker-stamp",
          };
          const sp = document.createElement("span");
          sp.className = `riso-placed-sticker ${meta.cls}`;
          sp.textContent = meta.glyph;
          return sp;
        })();
    el.style.left = `${st.x}%`;
    el.style.top = `${st.y}%`;
    el.style.transform = `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`;
    attachInteractiveAdornment({
      el,
      layerType: "sticker",
      layerIndex: sIdx,
      initialRot: st.rot ?? 0,
      initialPos: { leftPct: st.x, topPct: st.y },
      onCommit: (leftPct, topPct, rot) => {
        const next = stickers.map((item) =>
          item.id === st.id ? { ...item, x: leftPct, y: topPct, rot } : item,
        );
        ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
      },
      onDelete: () => {
        const next = stickers.filter((item) => item.id !== st.id);
        const nextProps = { ...props };
        if (next.length > 0) nextProps.stickers = JSON.stringify(next);
        else delete nextProps.stickers;
        ctx.updateProps(nextProps);
      },
    });
    stage.appendChild(el);
  }
}
