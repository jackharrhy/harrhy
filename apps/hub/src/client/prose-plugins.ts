import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";

interface PlacedSticker {
  id: string;
  kind: string;
  x: number;
  y: number;
  rot?: number;
  imgSrc?: string;
  filter?: string;
}

interface ImageAdornmentLayer {
  src: string;
  style?: string;
}

const REAL_TAPE_PNGS: Array<{
  id: string;
  label: string;
  src: string;
  filter?: string;
}> = [
  {
    id: "tape-a",
    label: "Tape A",
    src: "https://andrewgossecomposer.com/tea/api/media/file/30e6bd85-4d3a-4df6-88d9-00324ba45e57",
  },
  {
    id: "tape-a-45",
    label: "Tape A (Warm)",
    src: "https://andrewgossecomposer.com/tea/api/media/file/30e6bd85-4d3a-4df6-88d9-00324ba45e57",
    filter: "hue-rotate(45deg)",
  },
  {
    id: "tape-a-90",
    label: "Tape A (Green)",
    src: "https://andrewgossecomposer.com/tea/api/media/file/30e6bd85-4d3a-4df6-88d9-00324ba45e57",
    filter: "hue-rotate(90deg)",
  },
  {
    id: "tape-a-180",
    label: "Tape A (Cool)",
    src: "https://andrewgossecomposer.com/tea/api/media/file/30e6bd85-4d3a-4df6-88d9-00324ba45e57",
    filter: "hue-rotate(180deg)",
  },
  {
    id: "tape-b",
    label: "Tape B",
    src: "https://andrewgossecomposer.com/tea/api/media/file/e4bcc6eb-aa3a-4710-89ca-0814f69b5a5d",
  },
  {
    id: "tape-b-90",
    label: "Tape B (Green)",
    src: "https://andrewgossecomposer.com/tea/api/media/file/e4bcc6eb-aa3a-4710-89ca-0814f69b5a5d",
    filter: "hue-rotate(90deg)",
  },
];

const STICKER_GLYPHS: Record<
  string,
  { label: string; glyph: string; cls: string }
> = {
  star: { label: "Star", glyph: "✦", cls: "sticker-stamp" },
  note: { label: "Note", glyph: "♪", cls: "sticker-stamp" },
  seal: { label: "Seal", glyph: "✿", cls: "sticker-seal" },
  heart: { label: "Heart", glyph: "♥", cls: "sticker-heart" },
};

const RISO_INKS: Array<{ id: string; name: string; color: string }> = [
  { id: "blue", name: "Cornflower", color: "#5282d6" },
  { id: "pink", name: "Fluo Pink", color: "#ff48b0" },
  { id: "sunflower", name: "Sunflower", color: "#e5a00d" },
  { id: "teal", name: "Teal", color: "#00838a" },
  { id: "red", name: "Bright Red", color: "#e84855" },
  { id: "mint", name: "Mint", color: "#4fb8a8" },
];

const ADORNMENT_FRAMES: Array<{ id: string; name: string }> = [
  { id: "tape", name: "Tape" },
  { id: "frame", name: "Frame" },
  { id: "stamp", name: "Stamp" },
  { id: "polaroid", name: "Polaroid" },
];

type DragPayload =
  | { source: "easel"; kind: "frame"; value: string }
  | { source: "easel"; kind: "riso"; value: string }
  | { source: "easel"; kind: "label" }
  | { source: "easel"; kind: "sticker"; stickerKind: string }
  | {
      source: "canvas";
      kind: "sticker";
      stickerId: string;
      remove: () => void;
    }
  | { source: "canvas"; kind: "label"; remove: () => void };

interface SelectedImageTarget {
  dom: HTMLElement;
  applyFrame(frame: string): void;
  applyRiso(ink: string): void;
  addLabel(): void;
  addSticker(kind: string): void;
}

let activeDrag: DragPayload | null = null;
let selectedImage: SelectedImageTarget | null = null;

function selectImageTarget(target: SelectedImageTarget | null) {
  if (selectedImage && selectedImage.dom !== target?.dom) {
    delete selectedImage.dom.dataset.selected;
  }
  selectedImage = target;
  if (target) {
    target.dom.dataset.selected = "true";
  }
}

function setTrashActive(active: boolean) {
  const trash = document.getElementById("adornment-easel-trash");
  if (trash) trash.dataset.active = active ? "true" : "false";
}

function parseAdornments(raw: string | undefined): ImageAdornmentLayer[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a): a is ImageAdornmentLayer =>
      Boolean(
        a &&
        typeof a === "object" &&
        typeof (a as ImageAdornmentLayer).src === "string",
      ),
    );
  } catch {
    return [];
  }
}

function parseStickers(raw: string | undefined): PlacedSticker[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is PlacedSticker =>
      Boolean(
        s &&
        typeof s === "object" &&
        typeof (s as PlacedSticker).id === "string" &&
        typeof (s as PlacedSticker).kind === "string",
      ),
    );
  } catch {
    return [];
  }
}

function makeInput(
  placeholder: string,
  value: string,
  onChange: (next: string) => void,
): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = placeholder;
  input.value = value;
  input.className = "prose-plugin-input";
  input.addEventListener("change", () => onChange(input.value));
  return input;
}

function makeHeader(
  pillText: string,
  subtitle: string,
  onDelete: () => void,
): HTMLElement {
  const head = document.createElement("div");
  head.className = "prose-plugin-head";

  const left = document.createElement("div");
  left.className = "prose-plugin-head-left";
  const pill = document.createElement("span");
  pill.className = "prose-pill";
  pill.textContent = pillText;
  const sub = document.createElement("span");
  sub.className = "prose-plugin-sub";
  sub.textContent = subtitle;
  left.appendChild(pill);
  left.appendChild(sub);

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "prose-mini-btn prose-mini-btn-danger";
  removeBtn.textContent = "Remove";
  removeBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDelete();
  });

  head.appendChild(left);
  head.appendChild(removeBtn);
  return head;
}

/**
 * KISS, zero-overlay visual NodeView for RisoImage:
 * - The image itself is never covered by floating toolbars.
 * - Click the image to select it (clean 1.5px ring); controls sit neatly BELOW
 *   the artwork on one non-wrapping hairline row, with inline caption editing.
 * - Drag frames, riso inks, labels, or stickers from the Easel (or click any
 *   swatch while the image is selected). Drag placed stickers to reposition or
 *   drop into the Easel trash to remove.
 */
const renderRisoImageNode: ProseComponentRenderer = (
  dom: HTMLElement,
  ctx: ProseComponentRendererContext,
) => {
  const props = { ...ctx.props };
  const risoInk =
    props.riso && props.riso !== "false"
      ? props.riso === "true"
        ? "blue"
        : props.riso
      : "";
  const adornment = props.adornment ?? "";
  const labelText = props.label ?? "";
  const captionText = props.caption ?? "";
  const src = props.src ? encodeProseAssetSrc(props.src) : "";
  const stickers = parseStickers(props.stickers);
  const adornments = parseAdornments(props.adornments);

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

  if (selectedImage?.dom === dom) {
    selectedImage = targetHandle;
    dom.dataset.selected = "true";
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
    if (!activeDrag) return;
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
    if (!activeDrag) return;
    e.preventDefault();
    e.stopPropagation();
    const payload = activeDrag;
    activeDrag = null;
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

  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = props.alt || labelText || "";
    img.className = "riso-canvas-img";
    img.draggable = false;
    if (props.width) {
      const w = Number(props.width);
      if (Number.isFinite(w) && w > 0) img.style.maxWidth = `${w}px`;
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

  // Existing real PNG adornment layers from Andrew's site (draggable to Trash!)
  for (let idx = 0; idx < adornments.length; idx++) {
    const layer = adornments[idx]!;
    const aImg = document.createElement("img");
    aImg.src = layer.src;
    aImg.alt = "";
    aImg.className = "riso-placed-adornment-img";
    aImg.draggable = true;
    aImg.title = "Real tape PNG — drag to Trash to remove";
    if (layer.style) aImg.setAttribute("style", layer.style);
    aImg.addEventListener("dragstart", (e) => {
      activeDrag = {
        source: "canvas",
        kind: "label",
        remove: () => {
          const next = adornments.filter((_, i) => i !== idx);
          const nextProps = { ...props };
          if (next.length > 0) nextProps.adornments = JSON.stringify(next);
          else delete nextProps.adornments;
          ctx.updateProps(nextProps);
        },
      };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", `adorn-${idx}`);
      }
      setTrashActive(true);
    });
    aImg.addEventListener("dragend", () => {
      activeDrag = null;
      setTrashActive(false);
    });
    stage.appendChild(aImg);
  }

  for (const st of stickers) {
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
    el.draggable = true;
    el.title = "Drag to move or drop in Trash";
    el.style.left = `${st.x}%`;
    el.style.top = `${st.y}%`;
    el.style.transform = `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`;
    el.addEventListener("dragstart", (e) => {
      activeDrag = {
        source: "canvas",
        kind: "sticker",
        stickerId: st.id,
        remove: () => {
          const next = stickers.filter((item) => item.id !== st.id);
          const nextProps = { ...props };
          if (next.length > 0) nextProps.stickers = JSON.stringify(next);
          else delete nextProps.stickers;
          ctx.updateProps(nextProps);
        },
      };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", st.id);
      }
      setTrashActive(true);
    });
    el.addEventListener("dragend", () => {
      activeDrag = null;
      setTrashActive(false);
    });
    stage.appendChild(el);
  }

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
      activeDrag = {
        source: "canvas",
        kind: "label",
        remove: () => {
          const nextProps = { ...props };
          delete nextProps.label;
          ctx.updateProps(nextProps);
        },
      };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "label");
      }
      setTrashActive(true);
    });
    badge.addEventListener("dragend", () => {
      activeDrag = null;
      setTrashActive(false);
    });
    stage.appendChild(badge);
  }

  // Tiny, always-discoverable gear button in top-right corner + compact popover
  const gearWrap = document.createElement("div");
  gearWrap.className = "riso-gear-wrap";

  const gearBtn = document.createElement("button");
  gearBtn.type = "button";
  gearBtn.className = "riso-gear-btn";
  gearBtn.title = "Image settings";
  gearBtn.setAttribute("aria-label", "Image settings");
  gearBtn.setAttribute("aria-expanded", "false");
  gearBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M13.2 8a5.2 5.2 0 0 0-.1-.9l1.3-1-1.2-2.1-1.5.6a5.1 5.1 0 0 0-1.5-.9L10 2H7.6l-.2 1.7a5.1 5.1 0 0 0-1.5.9l-1.5-.6-1.2 2.1 1.3 1a5.2 5.2 0 0 0 0 1.8l-1.3 1 1.2 2.1 1.5-.6a5.1 5.1 0 0 0 1.5.9L7.6 14H10l.2-1.7a5.1 5.1 0 0 0 1.5-.9l1.5.6 1.2-2.1-1.3-1c.1-.3.1-.6.1-.9Z"/></svg>`;

  const popover = document.createElement("div");
  popover.className = "riso-gear-popover";
  popover.hidden = true;
  popover.addEventListener("click", (e) => e.stopPropagation());

  const capLabel = document.createElement("label");
  capLabel.className = "riso-pop-field";
  const capSpan = document.createElement("span");
  capSpan.textContent = "Caption";
  const capInput = document.createElement("input");
  capInput.type = "text";
  capInput.placeholder = "Add caption…";
  capInput.value = captionText;
  capInput.addEventListener("change", () => {
    const nextProps = { ...props };
    if (capInput.value.trim()) nextProps.caption = capInput.value.trim();
    else delete nextProps.caption;
    ctx.updateProps(nextProps);
  });
  capLabel.appendChild(capSpan);
  capLabel.appendChild(capInput);
  popover.appendChild(capLabel);

  const lblField = document.createElement("label");
  lblField.className = "riso-pop-field";
  const lblSpan = document.createElement("span");
  lblSpan.textContent = "Corner label";
  const lblInput = document.createElement("input");
  lblInput.type = "text";
  lblInput.placeholder = "Optional badge…";
  lblInput.value = labelText;
  lblInput.addEventListener("change", () => {
    const nextProps = { ...props };
    if (lblInput.value.trim()) nextProps.label = lblInput.value.trim();
    else delete nextProps.label;
    ctx.updateProps(nextProps);
  });
  lblField.appendChild(lblSpan);
  lblField.appendChild(lblInput);
  popover.appendChild(lblField);

  if (adornment || risoInk) {
    const chipsRow = document.createElement("div");
    chipsRow.className = "riso-pop-chips";
    if (adornment) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "riso-foot-chip";
      chip.textContent = `${adornment} ×`;
      chip.title = "Remove frame";
      chip.addEventListener("click", () => {
        const nextProps = { ...props };
        delete nextProps.adornment;
        ctx.updateProps(nextProps);
      });
      chipsRow.appendChild(chip);
    }
    if (risoInk) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "riso-foot-chip";
      chip.textContent = `riso:${risoInk} ×`;
      chip.title = "Remove riso ink";
      chip.addEventListener("click", () => {
        const nextProps = { ...props };
        delete nextProps.riso;
        ctx.updateProps(nextProps);
      });
      chipsRow.appendChild(chip);
    }
    popover.appendChild(chipsRow);
  }

  const actionsRow = document.createElement("div");
  actionsRow.className = "riso-pop-actions";

  if (ctx.pickAsset) {
    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "riso-foot-btn";
    swapBtn.textContent = "Replace";
    swapBtn.addEventListener("click", () => {
      popover.hidden = true;
      gearBtn.setAttribute("aria-expanded", "false");
      ctx.pickAsset?.((url, name) => {
        ctx.updateProps({ ...props, src: url, alt: props.alt || name });
      });
    });
    actionsRow.appendChild(swapBtn);
  }

  const easelBtn = document.createElement("button");
  easelBtn.type = "button";
  easelBtn.className = "riso-foot-btn";
  easelBtn.textContent = "Easel";
  easelBtn.addEventListener("click", () => {
    selectImageTarget(targetHandle);
    const easel = document.getElementById("adornment-easel");
    if (easel) easel.dataset.open = "true";
    document
      .getElementById("easel-toggle-btn")
      ?.setAttribute("aria-pressed", "true");
    popover.hidden = true;
    gearBtn.setAttribute("aria-expanded", "false");
  });
  actionsRow.appendChild(easelBtn);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "riso-foot-btn riso-foot-danger";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", () => {
    if (selectedImage?.dom === dom) selectImageTarget(null);
    ctx.deleteNode();
  });
  actionsRow.appendChild(delBtn);

  popover.appendChild(actionsRow);

  gearBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    selectImageTarget(targetHandle);
    const nextOpen = popover.hidden;
    for (const openPop of document.querySelectorAll<HTMLElement>(
      ".riso-gear-popover:not([hidden])",
    )) {
      openPop.hidden = true;
    }
    popover.hidden = !nextOpen;
    gearBtn.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen) capInput.focus();
  });

  gearWrap.appendChild(gearBtn);
  gearWrap.appendChild(popover);
  stage.appendChild(gearWrap);

  wrap.appendChild(stage);

  if (captionText) {
    const cap = document.createElement("div");
    cap.className = "riso-caption-static";
    cap.textContent = captionText;
    wrap.appendChild(cap);
  }

  dom.appendChild(wrap);
};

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
    item.addEventListener("click", () => selectedImage?.applyFrame(frame.id));
    item.addEventListener("dragstart", (e) => {
      activeDrag = { source: "easel", kind: "frame", value: frame.id };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", frame.id);
      }
    });
    item.addEventListener("dragend", () => {
      activeDrag = null;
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
    dot.addEventListener("click", () => selectedImage?.applyRiso(ink.id));
    dot.addEventListener("dragstart", (e) => {
      activeDrag = { source: "easel", kind: "riso", value: ink.id };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", ink.id);
      }
    });
    dot.addEventListener("dragend", () => {
      activeDrag = null;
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
    btn.title = `${tape.label} — drag onto an image or click`;
    const img = document.createElement("img");
    img.src = tape.src;
    img.alt = tape.label;
    img.draggable = false;
    img.style.height = "22px";
    img.style.maxWidth = "100%";
    img.style.objectFit = "contain";
    if (tape.filter) img.style.filter = tape.filter;
    btn.appendChild(img);
    btn.addEventListener("click", () => selectedImage?.addSticker(tape.id));
    btn.addEventListener("dragstart", (e) => {
      activeDrag = { source: "easel", kind: "sticker", stickerKind: tape.id };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", tape.id);
      }
    });
    btn.addEventListener("dragend", () => {
      activeDrag = null;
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
  labelChip.addEventListener("click", () => selectedImage?.addLabel());
  labelChip.addEventListener("dragstart", (e) => {
    activeDrag = { source: "easel", kind: "label" };
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData("text/plain", "label");
    }
  });
  labelChip.addEventListener("dragend", () => {
    activeDrag = null;
  });
  sGrid.appendChild(labelChip);

  for (const [kind, meta] of Object.entries(STICKER_GLYPHS)) {
    const st = document.createElement("button");
    st.type = "button";
    st.className = `easel-sticker-item ${meta.cls}`;
    st.draggable = true;
    st.title = meta.label;
    st.textContent = meta.glyph || "Tape";
    st.addEventListener("click", () => selectedImage?.addSticker(kind));
    st.addEventListener("dragstart", (e) => {
      activeDrag = { source: "easel", kind: "sticker", stickerKind: kind };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", kind);
      }
    });
    st.addEventListener("dragend", () => {
      activeDrag = null;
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
    if (!activeDrag || activeDrag.source !== "canvas") return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    trash.dataset.hover = "true";
  });
  trash.addEventListener("dragleave", () => {
    delete trash.dataset.hover;
  });
  trash.addEventListener("drop", (e) => {
    delete trash.dataset.hover;
    if (!activeDrag || activeDrag.source !== "canvas") return;
    e.preventDefault();
    e.stopPropagation();
    const payload = activeDrag;
    activeDrag = null;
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

  // Deselect image and close open gear popovers when clicking outside
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest(".riso-gear-wrap")) {
      for (const openPop of document.querySelectorAll<HTMLElement>(
        ".riso-gear-popover:not([hidden])",
      )) {
        openPop.hidden = true;
      }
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

const renderAudioEmbedNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "Audio / Video Embed",
      props.title || "SoundCloud, YouTube, or Bandcamp",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Title (optional)", props.title ?? "", (val) => {
      ctx.updateProps({ ...props, title: val });
    }),
  );
  row.appendChild(
    makeInput(
      "Embed URL (YouTube / SoundCloud / Bandcamp)",
      props.url ?? "",
      (val) => {
        ctx.updateProps({ ...props, url: val });
      },
    ),
  );
  row.appendChild(
    makeInput("Credit (optional)", props.credit ?? "", (val) => {
      ctx.updateProps({ ...props, credit: val });
    }),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};

const renderContactFormNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "Contact Form",
      "Submissions appear in the TeaCMS Inbox tab",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Form heading", props.heading ?? "Get in touch", (val) => {
      ctx.updateProps({ ...props, heading: val });
    }),
  );
  row.appendChild(
    makeInput("Button label", props.buttonLabel ?? "Send message", (val) => {
      ctx.updateProps({ ...props, buttonLabel: val });
    }),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};

const renderGuestbookNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "Guestbook",
      "New notes wait for approval in the TeaCMS Guestbook tab",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Guestbook heading", props.heading ?? "Guestbook", (val) => {
      ctx.updateProps({ ...props, heading: val });
    }),
  );
  row.appendChild(
    makeInput(
      "Prompt placeholder",
      props.placeholder ?? "Leave a note…",
      (val) => {
        ctx.updateProps({ ...props, placeholder: val });
      },
    ),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};

export const HUB_PROSE_COMPONENT_RENDERERS: Record<
  string,
  ProseComponentRenderer
> = {
  RisoImage: renderRisoImageNode,
  AudioEmbed: renderAudioEmbedNode,
  ContactForm: renderContactFormNode,
  Guestbook: renderGuestbookNode,
};
