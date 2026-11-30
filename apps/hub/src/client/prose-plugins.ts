import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";
import { signal, type Signal } from "@harrhy/orbit/signal";
import { parseYouTubeInput } from "../shared/sites.ts";

interface LiveAdornmentGesture {
  layerType: "adornment" | "sticker";
  layerIndex: number;
  leftPct: number;
  topPct: number;
  rot: number;
}

export interface LiveImageGesture {
  index: number;
  rotate?: number;
  adornment?: LiveAdornmentGesture;
}

/**
 * Low-orbit local gesture signal shared between the Prose editor canvas and
 * the TeaCMS Split preview pane for 60fps lockstep updates (0 bytes in prod).
 */
export const liveImageGesture: Signal<LiveImageGesture | null> =
  signal<LiveImageGesture | null>(null);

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

interface ActiveFloatingPopover {
  popover: HTMLElement;
  anchor: HTMLElement;
  avoid: HTMLElement;
  onClose: () => void;
}

let activeFloatingPopover: ActiveFloatingPopover | null = null;
let floatingListenersBound = false;

function getFloatingLayer(): HTMLElement {
  const existing = document.getElementById("prose-floating-layer");
  if (existing) return existing;
  const layer = document.createElement("div");
  layer.id = "prose-floating-layer";
  const host = document.getElementById("prose-editor-host") ?? document.body;
  host.appendChild(layer);
  return layer;
}

function positionFloatingPopover(
  anchor: HTMLElement,
  popover: HTMLElement,
  avoid: HTMLElement,
) {
  const aRect = anchor.getBoundingClientRect();
  const sRect = avoid.getBoundingClientRect();
  const pRect = popover.getBoundingClientRect();
  const margin = 8;
  const gap = 10;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hostRect = document
    .getElementById("prose-editor-host")
    ?.getBoundingClientRect();
  const minY = Math.max(margin, hostRect ? hostRect.top + margin : margin);
  const popW = Math.min(pRect.width || 224, vw - margin * 2);
  const popH = pRect.height || 240;

  const clampX = (x: number) =>
    Math.max(margin, Math.min(x, vw - popW - margin));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, vh - popH - margin));

  const spaceRight = vw - sRect.right - margin;
  const spaceLeft = sRect.left - margin;
  const spaceAbove = sRect.top - minY;
  // Leave extra room below for the on-canvas rotate handle (~32px)
  const belowOffset = 34;
  const spaceBelow = vh - (sRect.bottom + belowOffset) - margin;

  let left: number;
  let top: number;

  if (spaceRight >= popW + gap) {
    // 1. Right of the image — keeps the entire image and rotate handle clear
    left = sRect.right + gap;
    top = clampY(Math.max(minY, sRect.top));
  } else if (spaceAbove >= popH + gap) {
    // 2. Above the entire image
    left = clampX(aRect.right - popW);
    top = sRect.top - popH - gap;
  } else if (spaceBelow >= popH + gap) {
    // 3. Below the entire image (clearing the rotate handle)
    left = clampX(aRect.right - popW);
    top = sRect.bottom + belowOffset;
  } else if (spaceLeft >= popW + gap) {
    // 4. Left of the image
    left = sRect.left - popW - gap;
    top = clampY(Math.max(minY, sRect.top));
  } else {
    // 5. Fallback on very small screens: place where there is the most room
    left = clampX(aRect.right - popW);
    top =
      spaceAbove >= spaceBelow
        ? clampY(sRect.top - popH - gap)
        : clampY(sRect.bottom + belowOffset);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function closeAllGearPopovers() {
  if (activeFloatingPopover) {
    const cur = activeFloatingPopover;
    activeFloatingPopover = null;
    cur.popover.hidden = true;
    cur.popover.remove();
    cur.onClose();
  }
  for (const openComp of document.querySelectorAll<HTMLElement>(
    ".prose-component-risoimage[data-options-open='true']",
  )) {
    delete openComp.dataset.optionsOpen;
    openComp
      .querySelector(".riso-gear-btn")
      ?.setAttribute("aria-expanded", "false");
  }
}

function openFloatingPopover(
  anchor: HTMLElement,
  popover: HTMLElement,
  avoid: HTMLElement,
  onClose: () => void,
) {
  closeAllGearPopovers();
  const layer = getFloatingLayer();
  popover.hidden = false;
  layer.appendChild(popover);
  positionFloatingPopover(anchor, popover, avoid);
  activeFloatingPopover = { popover, anchor, avoid, onClose };

  if (!floatingListenersBound) {
    floatingListenersBound = true;
    const syncPos = () => {
      if (!activeFloatingPopover) return;
      if (!activeFloatingPopover.anchor.isConnected) {
        closeAllGearPopovers();
        return;
      }
      positionFloatingPopover(
        activeFloatingPopover.anchor,
        activeFloatingPopover.popover,
        activeFloatingPopover.avoid,
      );
    };
    window.addEventListener("resize", syncPos);
    document
      .getElementById("prose-editor-host")
      ?.addEventListener("scroll", syncPos, { passive: true });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && activeFloatingPopover) {
        closeAllGearPopovers();
      }
    });
  }
}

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

function parseRotationFromStyle(style?: string): number {
  if (!style) return 0;
  const m = /(?:^|[^a-z-])rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/i.exec(style);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : 0;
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

function clearSelectedAdornments() {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-adorn-selected='true']",
  )) {
    delete el.dataset.adornSelected;
  }
  for (const gizmo of document.querySelectorAll<HTMLElement>(
    ".riso-adorn-gizmo",
  )) {
    gizmo.remove();
  }
}

function isPointerOverTrash(clientX: number, clientY: number): boolean {
  const trash = document.getElementById("adornment-easel-trash");
  if (!trash) return false;
  const easel = document.getElementById("adornment-easel");
  if (easel && easel.dataset.open !== "true") return false;
  const r = trash.getBoundingClientRect();
  return (
    r.width > 0 &&
    clientX >= r.left &&
    clientX <= r.right &&
    clientY >= r.top &&
    clientY <= r.bottom
  );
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

  const rotateDeg = Number.isFinite(Number(props.rotate))
    ? Number(props.rotate)
    : 0;
  const borderStyle = props.borderStyle ?? "";
  const borderColor = props.borderColor ?? "cornflowerblue";
  const borderWidth =
    props.borderWidth || (borderStyle === "ridge" ? "1.25rem" : "2px");

  if (rotateDeg !== 0) {
    stage.style.transform = `rotate(${rotateDeg}deg)`;
  }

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
    if (borderStyle) {
      img.style.border = `${borderWidth} ${borderStyle} ${borderColor}`;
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

  const attachInteractiveAdornment = (opts: {
    el: HTMLElement;
    layerType: "adornment" | "sticker";
    layerIndex: number;
    initialRot: number;
    initialPos?: { leftPct: number; topPct: number };
    onCommit: (leftPct: number, topPct: number, rot: number) => void;
    onDelete: () => void;
  }) => {
    const { el, layerType, layerIndex, onCommit, onDelete } = opts;
    let curRot = opts.initialRot;
    let curPos = opts.initialPos ?? null;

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

  // First-class Border controls (None / Solid / Dashed / Ridge + color swatches)
  const borderField = document.createElement("div");
  borderField.className = "riso-pop-field";
  const borderLbl = document.createElement("span");
  borderLbl.textContent = "Border";
  const borderRow = document.createElement("div");
  borderRow.className = "riso-pop-border-row";
  for (const opt of [
    { id: "", label: "None" },
    { id: "solid", label: "Solid" },
    { id: "dashed", label: "Dashed" },
    { id: "ridge", label: "Ridge" },
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "riso-foot-chip";
    b.dataset.active = String(borderStyle === opt.id);
    b.textContent = opt.label;
    b.addEventListener("click", () => {
      const nextProps = { ...props };
      if (!opt.id) {
        delete nextProps.borderStyle;
        delete nextProps.borderColor;
        delete nextProps.borderWidth;
      } else {
        nextProps.borderStyle = opt.id;
        if (!nextProps.borderColor) nextProps.borderColor = "cornflowerblue";
        nextProps.borderWidth = opt.id === "ridge" ? "1.25rem" : "2px";
      }
      ctx.updateProps(nextProps);
    });
    borderRow.appendChild(b);
  }
  borderField.appendChild(borderLbl);
  borderField.appendChild(borderRow);
  if (borderStyle) {
    const swatches = document.createElement("div");
    swatches.className = "riso-pop-swatches";
    for (const sw of [
      { color: "cornflowerblue", label: "Cornflower" },
      { color: "rgb(98, 168, 229)", label: "Riso Sky" },
      { color: "#232329", label: "Ink" },
      { color: "rgb(241, 80, 96)", label: "Riso Coral" },
      { color: "#494566", label: "Plum" },
      { color: "seagreen", label: "Sea Green" },
    ]) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "riso-pop-swatch";
      dot.title = sw.label;
      dot.style.background = sw.color;
      dot.dataset.active = String(
        borderColor.toLowerCase() === sw.color.toLowerCase(),
      );
      dot.addEventListener("click", () => {
        ctx.updateProps({ ...props, borderColor: sw.color });
      });
      swatches.appendChild(dot);
    }
    borderField.appendChild(swatches);
  }
  popover.appendChild(borderField);

  if (adornment || risoInk || rotateDeg !== 0) {
    const chipsRow = document.createElement("div");
    chipsRow.className = "riso-pop-chips";
    if (rotateDeg !== 0) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "riso-foot-chip";
      chip.textContent = `tilt ${rotateDeg.toFixed(1).replace(/\.0$/, "")}° ×`;
      chip.title = "Reset tilt to 0°";
      chip.addEventListener("click", () => {
        const nextProps = { ...props };
        delete nextProps.rotate;
        ctx.updateProps(nextProps);
      });
      chipsRow.appendChild(chip);
    }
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
      closeAllGearPopovers();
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
    closeAllGearPopovers();
  });
  actionsRow.appendChild(easelBtn);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "riso-foot-btn riso-foot-danger";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", () => {
    closeAllGearPopovers();
    if (selectedImage?.dom === dom) selectImageTarget(null);
    ctx.deleteNode();
  });
  actionsRow.appendChild(delBtn);

  popover.appendChild(actionsRow);

  gearBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    selectImageTarget(targetHandle);
    const isAlreadyOpen = activeFloatingPopover?.anchor === gearBtn;
    if (isAlreadyOpen) {
      closeAllGearPopovers();
      return;
    }
    openFloatingPopover(gearBtn, popover, stage, () => {
      delete dom.dataset.optionsOpen;
      gearBtn.setAttribute("aria-expanded", "false");
    });
    dom.dataset.optionsOpen = "true";
    gearBtn.setAttribute("aria-expanded", "true");
    capInput.focus({ preventScroll: true });
  });

  gearWrap.appendChild(gearBtn);
  stage.appendChild(gearWrap);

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
      const allRiso = Array.from(
        document.querySelectorAll<HTMLElement>(
          "#prose-editor-host .prose-component-risoimage",
        ),
      );
      risoIndex = allRiso.indexOf(dom);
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

const renderYouTubeNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.classList.add("prose-component-youtube");

  const yt = parseYouTubeInput(props.id || props.url);

  if (!yt) {
    const emptyBar = document.createElement("div");
    emptyBar.className = "yt-empty-bar";

    const badge = document.createElement("span");
    badge.className = "yt-empty-badge";
    badge.textContent = "▶ YouTube";
    emptyBar.appendChild(badge);

    const input = document.createElement("input");
    input.type = "text";
    input.className = "yt-empty-input";
    input.placeholder = "Paste a YouTube link or video ID…";
    input.value = props.id || props.url || "";

    const submit = () => {
      const parsed = parseYouTubeInput(input.value);
      if (!parsed) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      input.removeAttribute("aria-invalid");
      const nextProps: Record<string, string> = {
        ...props,
        id: parsed.id,
      };
      delete nextProps.url;
      if (parsed.start) {
        nextProps.start = String(parsed.start);
      } else {
        delete nextProps.start;
      }
      ctx.updateProps(nextProps);
    };

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    input.addEventListener("paste", () => {
      queueMicrotask(() => {
        if (parseYouTubeInput(input.value)) submit();
      });
    });

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "riso-foot-btn";
    addBtn.textContent = "Embed";
    addBtn.addEventListener("click", submit);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "riso-foot-btn riso-foot-danger";
    delBtn.textContent = "×";
    delBtn.title = "Remove";
    delBtn.addEventListener("click", () => ctx.deleteNode());

    emptyBar.appendChild(input);
    emptyBar.appendChild(addBtn);
    emptyBar.appendChild(delBtn);
    dom.appendChild(emptyBar);
    return;
  }

  const startSec = props.start ? Number(props.start) : yt.start;
  const embedSrc =
    startSec && Number.isFinite(startSec) && startSec > 0
      ? `https://www.youtube-nocookie.com/embed/${yt.id}?start=${Math.floor(startSec)}&autoplay=1`
      : `https://www.youtube-nocookie.com/embed/${yt.id}?autoplay=1`;

  const stage = document.createElement("div");
  stage.className = "yt-canvas-stage";

  const thumb = document.createElement("img");
  thumb.className = "yt-thumb";
  thumb.src = yt.thumbnailUrl;
  thumb.alt = props.title || "YouTube video";
  thumb.draggable = false;
  stage.appendChild(thumb);

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "yt-play-btn";
  playBtn.setAttribute("aria-label", "Play YouTube video");
  playBtn.innerHTML =
    '<svg width="46" height="32" viewBox="0 0 68 48" aria-hidden="true"><path d="M66.52 7.74c-.78-2.93-2.49-5.41-5.42-6.19C55.79.13 34 0 34 0S12.21.13 6.9 1.55c-2.93.78-4.63 3.26-5.42 6.19C.06 13.05 0 24 0 24s.06 10.95 1.48 16.26c.78 2.93 2.49 5.41 5.42 6.19C12.21 47.87 34 48 34 48s21.79-.13 27.1-1.55c2.93-.78 4.64-3.26 5.42-6.19C67.94 34.95 68 24 68 24s-.06-10.95-1.48-16.26z" fill="#ff0000"/><path d="M45 24L27 14v20" fill="#ffffff"/></svg>';
  playBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const iframe = document.createElement("iframe");
    iframe.className = "yt-iframe";
    iframe.src = embedSrc;
    iframe.title = props.title || "YouTube video";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    thumb.remove();
    playBtn.remove();
    stage.insertBefore(iframe, stage.firstChild);
  });
  stage.appendChild(playBtn);

  // Top-right gear button + popover (same KISS pattern as RisoImage)
  const gearWrap = document.createElement("div");
  gearWrap.className = "riso-gear-wrap yt-gear-wrap";

  const gearBtn = document.createElement("button");
  gearBtn.type = "button";
  gearBtn.className = "riso-gear-btn";
  gearBtn.title = "Video settings";
  gearBtn.setAttribute("aria-label", "Video settings");
  gearBtn.setAttribute("aria-expanded", "false");
  gearBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>';

  const popover = document.createElement("div");
  popover.className = "riso-gear-popover yt-gear-popover";
  popover.hidden = true;

  const urlField = document.createElement("label");
  urlField.className = "riso-pop-field";
  const urlLbl = document.createElement("span");
  urlLbl.textContent = "YouTube link or ID";
  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.placeholder = "youtube.com/watch?v=…";
  urlInput.value = yt.watchUrl;
  urlInput.addEventListener("change", () => {
    const parsed = parseYouTubeInput(urlInput.value);
    if (!parsed) return;
    const nextProps: Record<string, string> = {
      ...props,
      id: parsed.id,
    };
    delete nextProps.url;
    if (parsed.start) {
      nextProps.start = String(parsed.start);
    } else {
      delete nextProps.start;
    }
    ctx.updateProps(nextProps);
  });
  urlField.appendChild(urlLbl);
  urlField.appendChild(urlInput);
  popover.appendChild(urlField);

  const titleField = document.createElement("label");
  titleField.className = "riso-pop-field";
  const titleLbl = document.createElement("span");
  titleLbl.textContent = "Title (optional)";
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.placeholder = "Optional heading above video…";
  titleInput.value =
    props.title && props.title.trim().toLowerCase() !== "youtube video player"
      ? props.title
      : "";
  titleInput.addEventListener("change", () => {
    ctx.updateProps({ ...props, title: titleInput.value.trim() });
  });
  titleField.appendChild(titleLbl);
  titleField.appendChild(titleInput);
  popover.appendChild(titleField);

  const creditField = document.createElement("label");
  creditField.className = "riso-pop-field";
  const creditLbl = document.createElement("span");
  creditLbl.textContent = "Credit (optional)";
  const creditInput = document.createElement("input");
  creditInput.type = "text";
  creditInput.placeholder = "Directed by…";
  creditInput.value = props.credit ?? "";
  creditInput.addEventListener("change", () => {
    ctx.updateProps({ ...props, credit: creditInput.value.trim() });
  });
  creditField.appendChild(creditLbl);
  creditField.appendChild(creditInput);
  popover.appendChild(creditField);

  const actionsRow = document.createElement("div");
  actionsRow.className = "riso-pop-actions";

  const openLink = document.createElement("a");
  openLink.className = "riso-foot-btn";
  openLink.href = yt.watchUrl;
  openLink.target = "_blank";
  openLink.rel = "noopener noreferrer";
  openLink.textContent = "YouTube ↗";
  openLink.style.textDecoration = "none";
  actionsRow.appendChild(openLink);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "riso-foot-btn riso-foot-danger";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.deleteNode();
  });
  actionsRow.appendChild(delBtn);

  popover.appendChild(actionsRow);

  gearBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isAlreadyOpen = activeFloatingPopover?.anchor === gearBtn;
    if (isAlreadyOpen) {
      closeAllGearPopovers();
      return;
    }
    gearBtn.setAttribute("aria-expanded", "true");
    openFloatingPopover(gearBtn, popover, stage, () => {
      gearBtn.setAttribute("aria-expanded", "false");
    });
  });

  gearWrap.appendChild(gearBtn);
  stage.appendChild(gearWrap);

  const customTitle =
    props.title && props.title.trim().toLowerCase() !== "youtube video player"
      ? props.title
      : "";
  if (customTitle) {
    const titleEl = document.createElement("div");
    titleEl.className = "yt-title-static";
    titleEl.textContent = customTitle;
    dom.appendChild(titleEl);
  }

  dom.appendChild(stage);

  if (props.credit) {
    const creditEl = document.createElement("div");
    creditEl.className = "riso-caption-static";
    creditEl.textContent = props.credit;
    dom.appendChild(creditEl);
  }
};

const renderAudioEmbedNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  if (parseYouTubeInput(props.url)) {
    renderYouTubeNode(dom, ctx);
    return;
  }
  dom.appendChild(
    makeHeader(
      "Audio Embed",
      props.title || "SoundCloud or Bandcamp",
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
    makeInput("Embed URL (SoundCloud / Bandcamp)", props.url ?? "", (val) => {
      ctx.updateProps({ ...props, url: val });
    }),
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
  YouTube: renderYouTubeNode,
  AudioEmbed: renderAudioEmbedNode,
  ContactForm: renderContactFormNode,
  Guestbook: renderGuestbookNode,
};
