import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";
import {
  resolveRisoImageLayout,
  type PlacedSticker,
} from "../../../shared/component-layout.ts";
import { appendInteractiveLayers } from "./adornments.ts";
import { appendGearSettingsPopover } from "./popover.ts";
import {
  getActiveDrag,
  getSelectedImage,
  liveImageGesture,
  REAL_TAPE_PNGS,
  selectImageTarget,
  setActiveDrag,
  setTrashActive,
  type SelectedImageTarget,
} from "./state.ts";

export const renderRisoImageNode: ProseComponentRenderer = (
  dom: HTMLElement,
  ctx: ProseComponentRendererContext,
) => {
  const props = { ...ctx.props };
  const layout = resolveRisoImageLayout(props);
  dom.dataset.align = layout.align;
  const risoInk = layout.risoInk;
  const adornment = layout.adornment;
  const labelText = layout.label;
  const captionText = layout.caption;
  const src = layout.src ? encodeProseAssetSrc(layout.src) : "";
  const stickers = layout.stickers;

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

  const wrap = document.createElement("div");
  wrap.className = "riso-canvas-wrap";
  wrap.addEventListener("click", (e) => {
    e.stopPropagation();
    selectImageTarget(targetHandle);
  });

  const stage = document.createElement("div");
  stage.className = "riso-canvas-stage";
  if (adornment) stage.dataset.adornment = adornment;
  if (risoInk) stage.dataset.riso = risoInk;

  stage.addEventListener("dragover", (e) => {
    if (!getActiveDrag()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    stage.dataset.dropOver = "true";
  });
  stage.addEventListener("dragleave", (e) => {
    if (!stage.contains(e.relatedTarget as Node | null)) {
      delete stage.dataset.dropOver;
    }
  });
  stage.addEventListener("drop", (e) => {
    delete stage.dataset.dropOver;
    const payload = getActiveDrag();
    if (!payload) return;
    e.preventDefault();
    e.stopPropagation();
    setActiveDrag(null);
    setTrashActive(false);

    const rect = stage.getBoundingClientRect();
    const x = Math.round(
      Math.max(
        6,
        Math.min(94, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      ),
    );
    const y = Math.round(
      Math.max(
        6,
        Math.min(94, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100),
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
        const tape = REAL_TAPE_PNGS.find((t) => t.id === payload.stickerKind);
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
    } else if (payload.source === "canvas" && payload.kind === "sticker") {
      const next = stickers.map((s) =>
        s.id === payload.stickerId ? { ...s, x, y } : s,
      );
      ctx.updateProps({ ...props, stickers: JSON.stringify(next) });
    }
  });

  const rotateDeg = layout.rotate;
  if (rotateDeg !== 0) {
    stage.style.transform = `rotate(${rotateDeg}deg)`;
  }

  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = layout.alt;
    img.className = "riso-canvas-img";
    img.draggable = false;
    if (layout.width) {
      img.style.maxWidth = `${layout.width}px`;
    }
    if (layout.borderCss) {
      img.style.border = layout.borderCss;
      img.style.boxSizing = "border-box";
    }
    stage.appendChild(img);
  } else {
    const empty = document.createElement("button");
    empty.type = "button";
    empty.className = "riso-canvas-empty";
    empty.textContent = "+ Choose image";
    empty.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.pickAsset?.((url, name) => {
        ctx.updateProps({ ...props, src: url, alt: props.alt || name });
      });
    });
    stage.appendChild(empty);
  }

  const getRisoIndex = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        "#prose-editor-host .prose-component-risoimage",
      ),
    ).indexOf(dom);

  appendInteractiveLayers({
    stage,
    props,
    layout,
    ctx,
    targetHandle,
    getRisoIndex,
  });

  // Inline-editable corner label (no window.prompt!)
  if (labelText) {
    const badge = document.createElement("span");
    badge.className = "riso-canvas-label";
    badge.draggable = true;
    badge.title = "Click to edit · Drag to Trash to remove";
    badge.textContent = labelText;
    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const input = document.createElement("input");
      input.type = "text";
      input.className = "riso-canvas-label-input";
      input.value = labelText;
      const commit = () => {
        const nextProps = { ...props };
        if (input.value.trim()) nextProps.label = input.value.trim();
        else delete nextProps.label;
        ctx.updateProps(nextProps);
      };
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          input.blur();
        } else if (ev.key === "Escape") {
          badge.textContent = labelText;
          input.replaceWith(badge);
        }
      });
      badge.replaceWith(input);
      input.focus();
      input.select();
    });
    badge.addEventListener("dragstart", (e) => {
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
    });
    badge.addEventListener("dragend", () => {
      setActiveDrag(null);
      setTrashActive(false);
    });
    stage.appendChild(badge);
  }

  // Tiny, always-discoverable gear button in top-right corner + compact popover
  appendGearSettingsPopover({
    dom,
    stage,
    props,
    layout,
    ctx,
    targetHandle,
  });

  // On-canvas Rotate Handle (Figma / Freeform style circular drag knob)
  if (src) {
    const rotWrap = document.createElement("div");
    rotWrap.className = "riso-rotate-wrap";

    const rotBtn = document.createElement("button");
    rotBtn.type = "button";
    rotBtn.className = "riso-rotate-handle";
    rotBtn.title = "Drag to rotate · double-click to reset";
    rotBtn.setAttribute("aria-label", "Drag to rotate image");
    rotBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.35-3.4"/><path d="M13 2.5v2.6h-2.6"/></svg>';

    let rotating = false;
    let pointerId: number | null = null;
    let centerX = 0;
    let centerY = 0;
    let startAngle = 0;
    let baseDeg = rotateDeg;
    let currentDeg = rotateDeg;
    let risoIndex = -1;

    rotBtn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = stage.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      centerY = rect.top + rect.height / 2;
      startAngle =
        (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
      baseDeg = rotateDeg;
      currentDeg = rotateDeg;
      risoIndex = getRisoIndex();
      rotating = true;
      pointerId = e.pointerId;
      rotBtn.dataset.dragging = "true";
      rotBtn.setPointerCapture(e.pointerId);
    });

    rotBtn.addEventListener("pointermove", (e) => {
      if (!rotating || e.pointerId !== pointerId) return;
      const angle =
        (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI;
      let delta = angle - startAngle;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      let next = Math.max(-45, Math.min(45, baseDeg + delta));
      if (e.shiftKey) {
        next = Math.round(next / 5) * 5;
      } else if (Math.abs(next) < 0.6) {
        next = 0;
      } else {
        next = Math.round(next * 10) / 10;
      }
      currentDeg = next;
      stage.style.transform = next === 0 ? "" : `rotate(${next}deg)`;
      if (risoIndex >= 0) {
        liveImageGesture.set({ index: risoIndex, rotate: next });
      }
    });

    const endRotate = (e: PointerEvent) => {
      if (!rotating || e.pointerId !== pointerId) return;
      rotating = false;
      pointerId = null;
      rotBtn.dataset.dragging = "false";
      const committed = Math.round(currentDeg * 10) / 10;
      if (committed !== rotateDeg) {
        if (risoIndex >= 0) {
          liveImageGesture.set({ index: risoIndex, rotate: committed });
        }
        const nextProps = { ...props };
        if (committed === 0) delete nextProps.rotate;
        else nextProps.rotate = String(committed);
        ctx.updateProps(nextProps);
      } else {
        liveImageGesture.set(null);
      }
    };

    rotBtn.addEventListener("pointerup", endRotate);
    rotBtn.addEventListener("pointercancel", endRotate);
    rotBtn.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextProps = { ...props };
      delete nextProps.rotate;
      ctx.updateProps(nextProps);
    });

    rotWrap.appendChild(rotBtn);
    stage.appendChild(rotWrap);
  }

  wrap.appendChild(stage);

  if (captionText) {
    const cap = document.createElement("div");
    cap.className = "riso-caption-static";
    cap.textContent = captionText;
    wrap.appendChild(cap);
  }

  dom.appendChild(wrap);
};
