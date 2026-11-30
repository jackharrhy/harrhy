import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";

interface PlacedSticker {
  id: string;
  kind: string;
  x: number; // 0..100 %
  y: number; // 0..100 %
  rot?: number;
}

const STICKER_GLYPHS: Record<
  string,
  { label: string; glyph: string; cls: string }
> = {
  "tape-strip": { label: "Corner Tape", glyph: "", cls: "sticker-tape" },
  star: { label: "Star Stamp", glyph: "✦", cls: "sticker-stamp" },
  note: { label: "Music Note", glyph: "♪", cls: "sticker-stamp" },
  seal: { label: "Wax Seal", glyph: "✿", cls: "sticker-seal" },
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

const ADORNMENT_FRAMES: Array<{ id: string; name: string; preview: string }> = [
  { id: "tape", name: "Masking Tape", preview: "tape" },
  { id: "frame", name: "Gallery Frame", preview: "frame" },
  { id: "stamp", name: "Postage Stamp", preview: "stamp" },
  { id: "polaroid", name: "Polaroid", preview: "polaroid" },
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
      stickerKind: string;
      remove: () => void;
    }
  | { source: "canvas"; kind: "frame"; remove: () => void }
  | { source: "canvas"; kind: "riso"; remove: () => void }
  | { source: "canvas"; kind: "label"; remove: () => void };

let activeDrag: DragPayload | null = null;

function setTrashActive(active: boolean) {
  const trash = document.getElementById("adornment-easel-trash");
  if (trash) trash.dataset.active = active ? "true" : "false";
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
 * Gallery-clean visual NodeView for Andrew's Riso Image + Adornments.
 * Zero bulky form chrome — just the artwork itself! Drag frames, riso inks,
 * labels, or stickers straight from the pull-out Adornment Easel onto the image,
 * reposition stickers by dragging, and drag anything to the Easel's trash can
 * to remove it.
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

  const stageWrap = document.createElement("div");
  stageWrap.className = "riso-canvas-wrap";

  const stage = document.createElement("div");
  stage.className = "riso-canvas-stage";
  if (adornment) stage.dataset.adornment = adornment;
  if (risoInk) stage.dataset.riso = risoInk;

  // Drop target for Easel items & sticker repositioning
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
        4,
        Math.min(96, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      ),
    );
    const y = Math.round(
      Math.max(
        4,
        Math.min(96, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100),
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
        const next: PlacedSticker[] = [
          ...stickers,
          {
            id: `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            kind: payload.stickerKind,
            x,
            y,
            rot: Math.round((Math.random() - 0.5) * 18),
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
    empty.textContent = "+ Click to choose an image";
    empty.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.pickAsset?.((url, name) => {
        ctx.updateProps({ ...props, src: url, alt: props.alt || name });
      });
    });
    stage.appendChild(empty);
  }

  // Placed draggable stickers (drag to reposition, or drag to Trash to remove!)
  for (const st of stickers) {
    const meta = STICKER_GLYPHS[st.kind] ?? {
      label: st.kind,
      glyph: "✦",
      cls: "sticker-stamp",
    };
    const el = document.createElement("span");
    el.className = `riso-placed-sticker ${meta.cls}`;
    el.draggable = true;
    el.title = `${meta.label} — drag to move, or drag to Trash to remove`;
    el.textContent = meta.glyph;
    el.style.left = `${st.x}%`;
    el.style.top = `${st.y}%`;
    el.style.transform = `translate(-50%, -50%) rotate(${st.rot ?? 0}deg)`;
    el.addEventListener("dragstart", (e) => {
      activeDrag = {
        source: "canvas",
        kind: "sticker",
        stickerId: st.id,
        stickerKind: st.kind,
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

  // Inline editable corner label (draggable to Trash to remove!)
  if (labelText) {
    const badge = document.createElement("span");
    badge.className = "riso-canvas-label";
    badge.draggable = true;
    badge.title = "Click to edit label · Drag to Trash to remove";
    badge.textContent = labelText;
    badge.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const next = window.prompt("Edit label", labelText);
      if (next !== null) {
        const nextProps = { ...props };
        if (next.trim()) nextProps.label = next.trim();
        else delete nextProps.label;
        ctx.updateProps(nextProps);
      }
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

  // Hover micro-toolbar (invisible until hover! Zero resting clutter)
  const micro = document.createElement("div");
  micro.className = "riso-canvas-micro";

  if (adornment) {
    const frameChip = document.createElement("span");
    frameChip.className = "riso-micro-chip";
    frameChip.draggable = true;
    frameChip.title = "Drag to Trash to remove frame";
    frameChip.textContent = adornment;
    frameChip.addEventListener("dragstart", (e) => {
      activeDrag = {
        source: "canvas",
        kind: "frame",
        remove: () => {
          const nextProps = { ...props };
          delete nextProps.adornment;
          ctx.updateProps(nextProps);
        },
      };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "frame");
      }
      setTrashActive(true);
    });
    frameChip.addEventListener("dragend", () => {
      activeDrag = null;
      setTrashActive(false);
    });
    micro.appendChild(frameChip);
  }

  if (risoInk) {
    const inkChip = document.createElement("span");
    inkChip.className = "riso-micro-chip";
    inkChip.draggable = true;
    inkChip.title = "Drag to Trash to remove riso ink";
    inkChip.textContent = `riso:${risoInk}`;
    inkChip.addEventListener("dragstart", (e) => {
      activeDrag = {
        source: "canvas",
        kind: "riso",
        remove: () => {
          const nextProps = { ...props };
          delete nextProps.riso;
          ctx.updateProps(nextProps);
        },
      };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "riso");
      }
      setTrashActive(true);
    });
    inkChip.addEventListener("dragend", () => {
      activeDrag = null;
      setTrashActive(false);
    });
    micro.appendChild(inkChip);
  }

  if (ctx.pickAsset) {
    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "riso-micro-btn";
    swapBtn.textContent = "Image";
    swapBtn.title = "Swap image";
    swapBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.pickAsset?.((url, name) => {
        ctx.updateProps({ ...props, src: url, alt: props.alt || name });
      });
    });
    micro.appendChild(swapBtn);
  }

  const capBtn = document.createElement("button");
  capBtn.type = "button";
  capBtn.className = "riso-micro-btn";
  capBtn.textContent = captionText ? "Caption" : "+ Caption";
  capBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const next = window.prompt("Image caption", captionText);
    if (next !== null) {
      const nextProps = { ...props };
      if (next.trim()) nextProps.caption = next.trim();
      else delete nextProps.caption;
      ctx.updateProps(nextProps);
    }
  });
  micro.appendChild(capBtn);

  const easelBtn = document.createElement("button");
  easelBtn.type = "button";
  easelBtn.className = "riso-micro-btn";
  easelBtn.textContent = "Easel";
  easelBtn.title = "Open Adornment Easel";
  easelBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const easel = document.getElementById("adornment-easel");
    if (easel) easel.dataset.open = "true";
  });
  micro.appendChild(easelBtn);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "riso-micro-btn riso-micro-danger";
  delBtn.textContent = "×";
  delBtn.title = "Remove image";
  delBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    ctx.deleteNode();
  });
  micro.appendChild(delBtn);

  stage.appendChild(micro);
  stageWrap.appendChild(stage);

  if (captionText) {
    const cap = document.createElement("div");
    cap.className = "riso-canvas-caption";
    cap.textContent = captionText;
    cap.title = "Click to edit caption";
    cap.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const next = window.prompt("Edit caption", captionText);
      if (next !== null) {
        const nextProps = { ...props };
        if (next.trim()) nextProps.caption = next.trim();
        else delete nextProps.caption;
        ctx.updateProps(nextProps);
      }
    });
    stageWrap.appendChild(cap);
  }

  dom.appendChild(stageWrap);
};

/**
 * Mounts the playful pull-out Adornment Easel docked to the right edge of the
 * editor. Drag frames, riso inks, labels, or stickers straight onto any image,
 * and drag anything off an image into the trash can to toss it!
 */
export function mountAdornmentEasel(): void {
  if (document.getElementById("adornment-easel")) return;

  const easel = document.createElement("aside");
  easel.id = "adornment-easel";
  easel.className = "adornment-easel";
  easel.dataset.open = "false";
  easel.setAttribute("aria-label", "Adornment Easel");

  // Pull-out side tab handle
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = "adornment-easel-tab";
  handle.title = "Pull out Adornment Easel";
  handle.textContent = "✦ Easel";
  handle.addEventListener("click", () => {
    easel.dataset.open = easel.dataset.open === "true" ? "false" : "true";
  });
  easel.appendChild(handle);

  const panel = document.createElement("div");
  panel.className = "adornment-easel-panel";

  const header = document.createElement("div");
  header.className = "adornment-easel-header";
  const title = document.createElement("strong");
  title.textContent = "Adornment Easel";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "adornment-easel-close";
  closeBtn.textContent = "×";
  closeBtn.title = "Tuck easel away";
  closeBtn.addEventListener("click", () => {
    easel.dataset.open = "false";
  });
  header.appendChild(title);
  header.appendChild(closeBtn);
  panel.appendChild(header);

  const hint = document.createElement("p");
  hint.className = "adornment-easel-hint";
  hint.textContent = "Drag onto any image. Drag off to trash.";
  panel.appendChild(hint);

  // Section 1: Frames & Tape
  const secFrames = document.createElement("div");
  secFrames.className = "adornment-easel-section";
  const fLabel = document.createElement("div");
  fLabel.className = "adornment-easel-label";
  fLabel.textContent = "Frames & Tape";
  secFrames.appendChild(fLabel);

  const fGrid = document.createElement("div");
  fGrid.className = "adornment-easel-grid";
  for (const frame of ADORNMENT_FRAMES) {
    const item = document.createElement("div");
    item.className = `easel-swatch easel-frame-${frame.preview}`;
    item.draggable = true;
    item.title = `Drag ${frame.name} onto an image`;
    const thumb = document.createElement("span");
    thumb.className = "easel-frame-thumb";
    const name = document.createElement("span");
    name.className = "easel-swatch-name";
    name.textContent = frame.name;
    item.appendChild(thumb);
    item.appendChild(name);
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
  panel.appendChild(secFrames);

  // Section 2: Riso Inks
  const secInks = document.createElement("div");
  secInks.className = "adornment-easel-section";
  const iLabel = document.createElement("div");
  iLabel.className = "adornment-easel-label";
  iLabel.textContent = "Riso Inks";
  secInks.appendChild(iLabel);

  const inkRow = document.createElement("div");
  inkRow.className = "adornment-easel-inks";
  for (const ink of RISO_INKS) {
    const dot = document.createElement("div");
    dot.className = "easel-ink-dot";
    dot.draggable = true;
    dot.title = `Drag ${ink.name} riso ink onto an image`;
    dot.style.background = ink.color;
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
  panel.appendChild(secInks);

  // Section 3: Stickers & Labels
  const secStickers = document.createElement("div");
  secStickers.className = "adornment-easel-section";
  const sLabel = document.createElement("div");
  sLabel.className = "adornment-easel-label";
  sLabel.textContent = "Stickers & Labels";
  secStickers.appendChild(sLabel);

  const sGrid = document.createElement("div");
  sGrid.className = "adornment-easel-stickers";

  // Corner Label chip
  const labelChip = document.createElement("div");
  labelChip.className = "easel-sticker-item easel-label-chip";
  labelChip.draggable = true;
  labelChip.textContent = "LABEL";
  labelChip.title = "Drag a corner label onto an image";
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
    const st = document.createElement("div");
    st.className = `easel-sticker-item ${meta.cls}`;
    st.draggable = true;
    st.title = `Drag ${meta.label} onto any spot on an image`;
    st.textContent = meta.glyph || "Tape";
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
  panel.appendChild(secStickers);

  // Section 4: Playful Trash Can dropzone!
  const trash = document.createElement("div");
  trash.id = "adornment-easel-trash";
  trash.className = "adornment-easel-trash";
  trash.dataset.active = "false";
  const trashIcon = document.createElement("span");
  trashIcon.className = "adornment-easel-trash-icon";
  trashIcon.textContent = "🗑";
  const trashText = document.createElement("span");
  trashText.textContent = "Drop here to toss";
  trash.appendChild(trashIcon);
  trash.appendChild(trashText);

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
  panel.appendChild(trash);

  easel.appendChild(panel);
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
