import { signal, type Signal } from "@harrhy/orbit/signal";

export interface LiveAdornmentGesture {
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

export const REAL_TAPE_PNGS: Array<{
  id: string;
  label: string;
  src: string;
  filter?: string;
}> = [
  {
    id: "tape-a",
    label: "Tape A",
    src: "/asset/site/andrew/adornments/tape-a.png",
  },
  {
    id: "tape-a-45",
    label: "Tape A (Warm)",
    src: "/asset/site/andrew/adornments/tape-a.png",
    filter: "hue-rotate(45deg)",
  },
  {
    id: "tape-a-90",
    label: "Tape A (Green)",
    src: "/asset/site/andrew/adornments/tape-a.png",
    filter: "hue-rotate(90deg)",
  },
  {
    id: "tape-a-180",
    label: "Tape A (Cool)",
    src: "/asset/site/andrew/adornments/tape-a.png",
    filter: "hue-rotate(180deg)",
  },
  {
    id: "tape-b",
    label: "Tape B",
    src: "/asset/site/andrew/adornments/tape-b.png",
  },
  {
    id: "tape-b-90",
    label: "Tape B (Green)",
    src: "/asset/site/andrew/adornments/tape-b.png",
    filter: "hue-rotate(90deg)",
  },
];

export const STICKER_GLYPHS: Record<
  string,
  { label: string; glyph: string; cls: string }
> = {
  star: { label: "Star", glyph: "✦", cls: "sticker-stamp" },
  note: { label: "Note", glyph: "♪", cls: "sticker-stamp" },
  seal: { label: "Seal", glyph: "✿", cls: "sticker-seal" },
  heart: { label: "Heart", glyph: "♥", cls: "sticker-heart" },
};

export const RISO_INKS: Array<{ id: string; name: string; color: string }> = [
  { id: "blue", name: "Cornflower", color: "#5282d6" },
  { id: "pink", name: "Fluo Pink", color: "#ff48b0" },
  { id: "sunflower", name: "Sunflower", color: "#e5a00d" },
  { id: "teal", name: "Teal", color: "#00838a" },
  { id: "red", name: "Bright Red", color: "#e84855" },
  { id: "mint", name: "Mint", color: "#4fb8a8" },
];

export const ADORNMENT_FRAMES: Array<{ id: string; name: string }> = [
  { id: "tape", name: "Tape" },
  { id: "frame", name: "Frame" },
  { id: "stamp", name: "Stamp" },
  { id: "polaroid", name: "Polaroid" },
];

export type DragPayload =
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

export interface SelectedImageTarget {
  dom: HTMLElement;
  applyFrame(frame: string): void;
  applyRiso(ink: string): void;
  addLabel(): void;
  addSticker(kind: string): void;
}

let activeDrag: DragPayload | null = null;
let selectedImage: SelectedImageTarget | null = null;

export function getActiveDrag(): DragPayload | null {
  return activeDrag;
}

export function setActiveDrag(payload: DragPayload | null): void {
  activeDrag = payload;
}

export function getSelectedImage(): SelectedImageTarget | null {
  return selectedImage;
}

export function selectImageTarget(target: SelectedImageTarget | null): void {
  if (selectedImage && selectedImage.dom !== target?.dom) {
    delete selectedImage.dom.dataset.selected;
  }
  selectedImage = target;
  if (target) {
    target.dom.dataset.selected = "true";
  }
}

export function setTrashActive(active: boolean): void {
  const trash = document.getElementById("adornment-easel-trash");
  if (trash) trash.dataset.active = active ? "true" : "false";
}

export function clearSelectedAdornments(): void {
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

export function isPointerOverTrash(clientX: number, clientY: number): boolean {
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
