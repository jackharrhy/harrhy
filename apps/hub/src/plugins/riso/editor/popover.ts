import type { ProseComponentRendererContext } from "@harrhy/prose";
import {
  closeAllGearPopovers,
  isFloatingPopoverOpenFor,
  openFloatingPopover,
} from "../../../client/prose-node-ui.ts";
import type { resolveRisoImageLayout } from "../../../shared/component-layout.ts";
import {
  getSelectedImage,
  selectImageTarget,
  type SelectedImageTarget,
} from "./state.ts";

export function appendGearSettingsPopover(opts: {
  dom: HTMLElement;
  stage: HTMLElement;
  props: Record<string, string>;
  layout: ReturnType<typeof resolveRisoImageLayout>;
  ctx: ProseComponentRendererContext;
  targetHandle: SelectedImageTarget;
}): void {
  const { dom, stage, props, layout, ctx, targetHandle } = opts;
  const {
    risoInk,
    adornment,
    label: labelText,
    caption: captionText,
    rotate: rotateDeg,
    borderStyle,
    borderColor,
  } = layout;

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

  // First-class Alignment (Left / Center)
  const alignField = document.createElement("div");
  alignField.className = "riso-pop-field";
  const alignLbl = document.createElement("span");
  alignLbl.textContent = "Align";
  const alignRow = document.createElement("div");
  alignRow.className = "riso-pop-border-row";
  for (const opt of [
    { id: "left", label: "Left" },
    { id: "center", label: "Center" },
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "riso-foot-chip";
    b.dataset.active = String(layout.align === opt.id);
    b.textContent = opt.label;
    b.addEventListener("click", () => {
      const nextProps = { ...props };
      if (opt.id === "center") nextProps.align = "center";
      else delete nextProps.align;
      ctx.updateProps(nextProps);
    });
    alignRow.appendChild(b);
  }
  alignField.appendChild(alignLbl);
  alignField.appendChild(alignRow);
  popover.appendChild(alignField);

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
    if (getSelectedImage()?.dom === dom) selectImageTarget(null);
    ctx.deleteNode();
  });
  actionsRow.appendChild(delBtn);

  popover.appendChild(actionsRow);

  gearBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    selectImageTarget(targetHandle);
    const isAlreadyOpen = isFloatingPopoverOpenFor(gearBtn);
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
}
