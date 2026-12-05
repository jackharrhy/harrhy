interface ActiveFloatingPopover {
  popover: HTMLElement;
  anchor: HTMLElement;
  avoid: HTMLElement;
  onClose: () => void;
}

let activeFloatingPopover: ActiveFloatingPopover | null = null;
let floatingListenersBound = false;

export function isFloatingPopoverOpenFor(anchor: HTMLElement): boolean {
  return activeFloatingPopover?.anchor === anchor;
}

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
  const belowOffset = 34;
  const spaceBelow = vh - (sRect.bottom + belowOffset) - margin;

  let left: number;
  let top: number;

  if (spaceRight >= popW + gap) {
    left = sRect.right + gap;
    top = clampY(Math.max(minY, sRect.top));
  } else if (spaceAbove >= popH + gap) {
    left = clampX(aRect.right - popW);
    top = sRect.top - popH - gap;
  } else if (spaceBelow >= popH + gap) {
    left = clampX(aRect.right - popW);
    top = sRect.bottom + belowOffset;
  } else if (spaceLeft >= popW + gap) {
    left = sRect.left - popW - gap;
    top = clampY(Math.max(minY, sRect.top));
  } else {
    left = clampX(aRect.right - popW);
    top =
      spaceAbove >= spaceBelow
        ? clampY(sRect.top - popH - gap)
        : clampY(sRect.bottom + belowOffset);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

export function closeAllGearPopovers() {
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

export function openFloatingPopover(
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

export function makeInput(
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

export function makeHeader(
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

export interface PluginCardFieldSpec {
  readonly label: string;
  readonly prop: string;
  readonly fallback: string;
  readonly normalize?: (val: string) => string;
}

export function createPluginCardNodeRenderer(spec: {
  readonly title: string;
  readonly subtitle: string;
  readonly fields: readonly PluginCardFieldSpec[];
}): (
  dom: HTMLElement,
  ctx: {
    props: Record<string, string>;
    updateProps: (next: Record<string, string>) => void;
    deleteNode: () => void;
  },
) => void {
  return (dom, ctx) => {
    const props = { ...ctx.props };
    dom.appendChild(makeHeader(spec.title, spec.subtitle, ctx.deleteNode));
    const controls = document.createElement("div");
    controls.className = "prose-plugin-controls";
    const row = document.createElement("div");
    row.className = "prose-plugin-row";
    for (const field of spec.fields) {
      row.appendChild(
        makeInput(field.label, props[field.prop] ?? field.fallback, (val) => {
          const nextVal = field.normalize ? field.normalize(val) : val;
          ctx.updateProps({ ...props, [field.prop]: nextVal });
        }),
      );
    }
    controls.appendChild(row);
    dom.appendChild(controls);
  };
}
