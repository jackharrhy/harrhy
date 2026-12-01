import type { ProseComponentRenderer } from "@harrhy/prose";
import { parseYouTubeInput } from "../shared/sites.ts";
import {
  closeAllGearPopovers,
  isFloatingPopoverOpenFor,
  makeHeader,
  makeInput,
  openFloatingPopover,
} from "./prose-node-ui.ts";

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
    if (isFloatingPopoverOpenFor(gearBtn)) {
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

export const CORE_PROSE_COMPONENT_RENDERERS: Record<
  string,
  ProseComponentRenderer
> = {
  YouTube: renderYouTubeNode,
  AudioEmbed: renderAudioEmbedNode,
};
