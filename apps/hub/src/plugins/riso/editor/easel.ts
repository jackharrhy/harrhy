import { closeAllGearPopovers } from "../../../client/prose-node-ui.ts";
import {
  ADORNMENT_FRAMES,
  clearSelectedAdornments,
  getActiveDrag,
  getSelectedImage,
  REAL_TAPE_PNGS,
  RISO_INKS,
  selectImageTarget,
  setActiveDrag,
  setTrashActive,
  STICKER_GLYPHS,
} from "./state.ts";

/**
 * Mounts the KISS Adornment Easel tray — toggled by the toolbar "Easel" button.
 * Supports both drag-and-drop onto any image AND 1-click onto the selected image.
 */
export function mountAdornmentEasel(): void {
  if (document.getElementById("adornment-easel")) return;

  const easel = document.createElement("aside");
  easel.id = "adornment-easel";
  easel.className = "adornment-easel";
  easel.dataset.open = "false";
  easel.setAttribute("aria-label", "Adornment Easel");

  const header = document.createElement("div");
  header.className = "adornment-easel-header";
  header.title = "Drag to move Easel";
  const title = document.createElement("span");
  title.className = "adornment-easel-title";
  title.textContent = "Easel";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "adornment-easel-close";
  closeBtn.textContent = "×";
  closeBtn.title = "Close Easel";
  closeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  closeBtn.addEventListener("click", () => {
    easel.dataset.open = "false";
    document
      .getElementById("easel-toggle-btn")
      ?.setAttribute("aria-pressed", "false");
  });
  header.appendChild(title);
  header.appendChild(closeBtn);
  easel.appendChild(header);

  // Restore saved Easel position if the user dragged it earlier
  const applyEaselPosition = (left: number, top: number) => {
    const maxLeft = Math.max(
      8,
      window.innerWidth - (easel.offsetWidth || 216) - 8,
    );
    const maxTop = Math.max(8, window.innerHeight - 80);
    const clampedLeft = Math.max(8, Math.min(maxLeft, Math.round(left)));
    const clampedTop = Math.max(8, Math.min(maxTop, Math.round(top)));
    easel.style.left = `${clampedLeft}px`;
    easel.style.top = `${clampedTop}px`;
    easel.style.right = "auto";
    return { left: clampedLeft, top: clampedTop };
  };

  try {
    const saved = sessionStorage.getItem("teacms:easel-pos");
    if (saved) {
      const parsed = JSON.parse(saved) as { left?: number; top?: number };
      if (typeof parsed.left === "number" && typeof parsed.top === "number") {
        applyEaselPosition(parsed.left, parsed.top);
      }
    }
  } catch {
    // Ignore storage errors
  }

  header.addEventListener("pointerdown", (startEvent) => {
    if (startEvent.button !== 0) return;
    startEvent.preventDefault();
    const rect = easel.getBoundingClientRect();
    const offsetX = startEvent.clientX - rect.left;
    const offsetY = startEvent.clientY - rect.top;
    header.setPointerCapture(startEvent.pointerId);
    easel.dataset.dragging = "true";

    const onMove = (moveEvent: PointerEvent) => {
      applyEaselPosition(
        moveEvent.clientX - offsetX,
        moveEvent.clientY - offsetY,
      );
    };
    const onUp = (upEvent: PointerEvent) => {
      delete easel.dataset.dragging;
      header.removeEventListener("pointermove", onMove);
      header.removeEventListener("pointerup", onUp);
      header.removeEventListener("pointercancel", onUp);
      const pos = applyEaselPosition(
        upEvent.clientX - offsetX,
        upEvent.clientY - offsetY,
      );
      try {
        sessionStorage.setItem("teacms:easel-pos", JSON.stringify(pos));
      } catch {
        // Ignore storage errors
      }
    };
    header.addEventListener("pointermove", onMove);
    header.addEventListener("pointerup", onUp);
    header.addEventListener("pointercancel", onUp);
  });

  const hint = document.createElement("p");
  hint.className = "adornment-easel-hint";
  hint.textContent = "Drag onto an image or click to apply.";
  easel.appendChild(hint);

  // Frames
  const secFrames = document.createElement("div");
  secFrames.className = "adornment-easel-section";
  const fLabel = document.createElement("div");
  fLabel.className = "adornment-easel-label";
  fLabel.textContent = "Frame";
  secFrames.appendChild(fLabel);

  const fGrid = document.createElement("div");
  fGrid.className = "adornment-easel-grid";
  for (const frame of ADORNMENT_FRAMES) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `easel-swatch easel-frame-${frame.id}`;
    item.draggable = true;
    const thumb = document.createElement("span");
    thumb.className = "easel-frame-thumb";
    const name = document.createElement("span");
    name.className = "easel-swatch-name";
    name.textContent = frame.name;
    item.appendChild(thumb);
    item.appendChild(name);
    item.addEventListener("click", () =>
      getSelectedImage()?.applyFrame(frame.id),
    );
    item.addEventListener("dragstart", (e) => {
      setActiveDrag({ source: "easel", kind: "frame", value: frame.id });
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", frame.id);
      }
    });
    item.addEventListener("dragend", () => {
      setActiveDrag(null);
    });
    fGrid.appendChild(item);
  }
  secFrames.appendChild(fGrid);
  easel.appendChild(secFrames);

  // Riso Inks
  const secInks = document.createElement("div");
  secInks.className = "adornment-easel-section";
  const iLabel = document.createElement("div");
  iLabel.className = "adornment-easel-label";
  iLabel.textContent = "Riso ink";
  secInks.appendChild(iLabel);

  const inkRow = document.createElement("div");
  inkRow.className = "adornment-easel-inks";
  for (const ink of RISO_INKS) {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "easel-ink-dot";
    dot.draggable = true;
    dot.title = ink.name;
    dot.setAttribute("aria-label", ink.name);
    dot.style.background = ink.color;
    dot.addEventListener("click", () => getSelectedImage()?.applyRiso(ink.id));
    dot.addEventListener("dragstart", (e) => {
      setActiveDrag({ source: "easel", kind: "riso", value: ink.id });
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", ink.id);
      }
    });
    dot.addEventListener("dragend", () => {
      setActiveDrag(null);
    });
    inkRow.appendChild(dot);
  }
  secInks.appendChild(inkRow);
  easel.appendChild(secInks);

  // Real Tape PNGs section in the Easel!
  const secTape = document.createElement("div");
  secTape.className = "adornment-easel-section";
  const tLabel = document.createElement("div");
  tLabel.className = "adornment-easel-label";
  tLabel.textContent = "Tape PNGs";
  secTape.appendChild(tLabel);

  const tGrid = document.createElement("div");
  tGrid.className = "adornment-easel-grid";
  for (const tape of REAL_TAPE_PNGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "easel-swatch";
    btn.draggable = true;
    btn.title = `${tape.label}: drag onto an image or click`;
    const img = document.createElement("img");
    img.src = tape.src;
    img.alt = tape.label;
    img.draggable = false;
    img.style.height = "22px";
    img.style.maxWidth = "100%";
    img.style.objectFit = "contain";
    if (tape.filter) img.style.filter = tape.filter;
    btn.appendChild(img);
    btn.addEventListener("click", () =>
      getSelectedImage()?.addSticker(tape.id),
    );
    btn.addEventListener("dragstart", (e) => {
      setActiveDrag({
        source: "easel",
        kind: "sticker",
        stickerKind: tape.id,
      });
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", tape.id);
      }
    });
    btn.addEventListener("dragend", () => {
      setActiveDrag(null);
    });
    tGrid.appendChild(btn);
  }
  secTape.appendChild(tGrid);
  easel.appendChild(secTape);

  // Stickers & Labels
  const secStickers = document.createElement("div");
  secStickers.className = "adornment-easel-section";
  const sLabel = document.createElement("div");
  sLabel.className = "adornment-easel-label";
  sLabel.textContent = "Stickers";
  secStickers.appendChild(sLabel);

  const sGrid = document.createElement("div");
  sGrid.className = "adornment-easel-stickers";

  const labelChip = document.createElement("button");
  labelChip.type = "button";
  labelChip.className = "easel-sticker-item easel-label-chip";
  labelChip.draggable = true;
  labelChip.textContent = "Label";
  labelChip.addEventListener("click", () => getSelectedImage()?.addLabel());
  labelChip.addEventListener("dragstart", (e) => {
    setActiveDrag({ source: "easel", kind: "label" });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData("text/plain", "label");
    }
  });
  labelChip.addEventListener("dragend", () => {
    setActiveDrag(null);
  });
  sGrid.appendChild(labelChip);

  for (const [kind, meta] of Object.entries(STICKER_GLYPHS)) {
    const st = document.createElement("button");
    st.type = "button";
    st.className = `easel-sticker-item ${meta.cls}`;
    st.draggable = true;
    st.title = meta.label;
    st.textContent = meta.glyph || "Tape";
    st.addEventListener("click", () => getSelectedImage()?.addSticker(kind));
    st.addEventListener("dragstart", (e) => {
      setActiveDrag({ source: "easel", kind: "sticker", stickerKind: kind });
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", kind);
      }
    });
    st.addEventListener("dragend", () => {
      setActiveDrag(null);
    });
    sGrid.appendChild(st);
  }
  secStickers.appendChild(sGrid);
  easel.appendChild(secStickers);

  // Crisp Trash dropzone
  const trash = document.createElement("div");
  trash.id = "adornment-easel-trash";
  trash.className = "adornment-easel-trash";
  trash.dataset.active = "false";
  trash.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M5.5 4V2.5h5V4M4 4l.7 9.5h6.6L12 4"/></svg><span>Drop sticker to remove</span>`;

  trash.addEventListener("dragover", (e) => {
    const payload = getActiveDrag();
    if (!payload || payload.source !== "canvas") return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    trash.dataset.hover = "true";
  });
  trash.addEventListener("dragleave", () => {
    delete trash.dataset.hover;
  });
  trash.addEventListener("drop", (e) => {
    delete trash.dataset.hover;
    const payload = getActiveDrag();
    if (!payload || payload.source !== "canvas") return;
    e.preventDefault();
    e.stopPropagation();
    setActiveDrag(null);
    setTrashActive(false);
    payload.remove();
  });
  easel.appendChild(trash);

  // Wire toolbar Easel toggle button
  const toggleBtn = document.getElementById("easel-toggle-btn");
  toggleBtn?.addEventListener("click", () => {
    const next = easel.dataset.open !== "true";
    easel.dataset.open = next ? "true" : "false";
    toggleBtn.setAttribute("aria-pressed", String(next));
  });

  // Deselect image, adornments, and close open gear popovers when clicking outside
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (
      !target?.closest(".riso-gear-wrap") &&
      !target?.closest(".riso-gear-popover") &&
      !target?.closest(".riso-rotate-wrap")
    ) {
      closeAllGearPopovers();
    }
    if (
      !target?.closest(".riso-placed-adornment-img") &&
      !target?.closest(".riso-placed-sticker") &&
      !target?.closest(".riso-adorn-gizmo")
    ) {
      clearSelectedAdornments();
    }
    if (
      !target?.closest(".prose-component-risoimage") &&
      !target?.closest("#adornment-easel") &&
      !target?.closest("#easel-toggle-btn")
    ) {
      selectImageTarget(null);
    }
  });

  document.body.appendChild(easel);
}
