import {
  encodeProseAssetSrc,
  type ProseComponentRenderer,
  type ProseComponentRendererContext,
} from "@harrhy/prose";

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
 * Rich visual NodeView for Andrew's Riso Image + Adornment + Label component.
 * Lets Andrew pick an image from Assets, toggle Riso duotone, choose an adornment
 * frame/tape/stamp/polaroid, and edit the inline corner label & caption with zero
 * raw Markdown or JSON exposed.
 */
const renderRisoImageNode: ProseComponentRenderer = (
  dom: HTMLElement,
  ctx: ProseComponentRendererContext,
) => {
  const props = { ...ctx.props };
  const isRiso = props.riso === "true";
  const adornment = props.adornment ?? "";
  const labelText = props.label ?? "";
  const src = props.src ? encodeProseAssetSrc(props.src) : "";

  dom.appendChild(
    makeHeader(
      "Riso Image & Label",
      [isRiso ? "Riso duotone" : "Original color", adornment || "No frame"]
        .filter(Boolean)
        .join(" · "),
      ctx.deleteNode,
    ),
  );

  const body = document.createElement("div");
  body.className = "prose-plugin-riso-body";

  // Live visual preview stage
  const stage = document.createElement("div");
  stage.className = "prose-plugin-riso-stage";
  if (adornment) stage.dataset.adornment = adornment;
  if (isRiso) stage.dataset.riso = "true";

  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = props.alt || labelText || "";
    img.className = "prose-plugin-riso-img";
    if (props.width) {
      const w = Number(props.width);
      if (Number.isFinite(w) && w > 0) img.style.maxWidth = `${w}px`;
    }
    stage.appendChild(img);
  } else {
    const empty = document.createElement("div");
    empty.className = "prose-plugin-riso-empty";
    empty.textContent = "No image selected yet — click Pick Image below.";
    stage.appendChild(empty);
  }

  if (labelText.trim()) {
    const badge = document.createElement("span");
    badge.className = "prose-plugin-riso-label";
    badge.textContent = labelText;
    stage.appendChild(badge);
  }

  body.appendChild(stage);

  // Friendly controls grid
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";

  const row1 = document.createElement("div");
  row1.className = "prose-plugin-row";

  if (ctx.pickAsset) {
    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "prose-mini-btn";
    pickBtn.textContent = src ? "Change Image" : "Pick Image…";
    pickBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.pickAsset?.((url, name) => {
        ctx.updateProps({
          ...props,
          src: url,
          alt: props.alt || name,
        });
      });
    });
    row1.appendChild(pickBtn);
  }

  const adornSelect = document.createElement("select");
  adornSelect.className = "prose-inline-select";
  for (const [val, text] of [
    ["", "No adornment"],
    ["tape", "Masking tape"],
    ["frame", "Gallery frame"],
    ["stamp", "Postage stamp"],
    ["polaroid", "Polaroid"],
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = text;
    opt.selected = adornment === val;
    adornSelect.appendChild(opt);
  }
  adornSelect.addEventListener("change", () => {
    ctx.updateProps({ ...props, adornment: adornSelect.value });
  });
  row1.appendChild(adornSelect);

  const risoLabel = document.createElement("label");
  risoLabel.className = "prose-plugin-check";
  const risoCb = document.createElement("input");
  risoCb.type = "checkbox";
  risoCb.checked = isRiso;
  risoCb.addEventListener("change", () => {
    ctx.updateProps({ ...props, riso: risoCb.checked ? "true" : "false" });
  });
  risoLabel.appendChild(risoCb);
  risoLabel.appendChild(document.createTextNode("Riso duotone"));
  row1.appendChild(risoLabel);

  controls.appendChild(row1);

  const row2 = document.createElement("div");
  row2.className = "prose-plugin-row";
  row2.appendChild(
    makeInput("Corner label (optional)", labelText, (val) => {
      ctx.updateProps({ ...props, label: val });
    }),
  );
  row2.appendChild(
    makeInput("Caption (optional)", props.caption ?? "", (val) => {
      ctx.updateProps({ ...props, caption: val });
    }),
  );
  controls.appendChild(row2);

  body.appendChild(controls);
  dom.appendChild(body);
};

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
