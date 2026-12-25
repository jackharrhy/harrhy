import {
  defaultResolveFrame,
  navigate,
  run,
  type NavigationEvent,
} from "remix/component";
import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";

interface WikiEntityOption {
  entity_id: string;
  entity_slug: string;
  entity_name: string;
  entity_kind: string;
}

let cachedWikiEntities: Promise<WikiEntityOption[]> | null = null;

function loadWikiEntities(): Promise<WikiEntityOption[]> {
  if (!cachedWikiEntities) {
    cachedWikiEntities = fetch("/api/entities?limit=1000")
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: WikiEntityOption[] }) =>
        Array.isArray(data.items) ? data.items : [],
      )
      .catch(() => []);
  }
  return cachedWikiEntities;
}

function initProseRoot(root: HTMLElement): void {
  if (root.dataset.proseBound === "1") return;
  root.dataset.proseBound = "1";

  const mountEl = root.querySelector<HTMLElement>("[data-prose-mount]");
  const textarea = root.querySelector<HTMLTextAreaElement>("[data-prose-input]");
  const popover = root.querySelector<HTMLElement>("[data-wiki-popover]");
  const resultsEl = root.querySelector<HTMLElement>("[data-wiki-results]");
  if (!mountEl || !textarea) return;

  // Portal the popover to document.body so dialog transforms/overflow never offset or clip it
  if (popover && popover.parentElement !== document.body) {
    document.body.appendChild(popover);
  }

  // Hide the raw fallback textarea once TipTap mounts
  textarea.style.display = "none";

  let pendingBracketChars = 0;
  let activeIndex = 0;
  let currentMatches: WikiEntityOption[] = [];

  const handle: ProseEditorHandle = mountProseEditor({
    parent: mountEl,
    initialMarkdown: textarea.value ?? "",
    siteId: "harbour",
    placeholder: root.dataset.placeholder || "Write a description.",
    onChange(markdown) {
      textarea.value = markdown;
    },
    onWikilinkClick(target) {
      if (!target) return;
      void navigate(
        `/manage?tab=entities&q=${encodeURIComponent(target)}`,
      );
    },
  });

  function isPopoverOpen(): boolean {
    return Boolean(popover && popover.style.display !== "none");
  }

  function closePopover(): void {
    if (!popover) return;
    popover.style.display = "none";
    pendingBracketChars = 0;
  }

  // Clean up portaled popover if this editor's dialog is closed/unmounted
  const cleanupObserver = new MutationObserver(() => {
    if (!document.body.contains(root)) {
      closePopover();
      popover?.remove();
      cleanupObserver.disconnect();
    }
  });
  cleanupObserver.observe(document.body, { childList: true, subtree: true });

  const wikiToggleBtn = root.querySelector<HTMLButtonElement>(
    '[data-prose-cmd="wikilink"]',
  );
  document.addEventListener(
    "mousedown",
    (e) => {
      if (!isPopoverOpen()) return;
      const t = e.target as Node | null;
      if (!t) return;
      if (popover?.contains(t) || wikiToggleBtn?.contains(t) || mountEl.contains(t)) {
        return;
      }
      closePopover();
    },
    true,
  );

  function insertSelected(item: WikiEntityOption): void {
    const ed = handle.editor;
    if (pendingBracketChars > 0) {
      const { from } = ed.state.selection;
      const deleteFrom = Math.max(0, from - pendingBracketChars);
      ed.chain().focus().deleteRange({ from: deleteFrom, to: from }).run();
    }
    handle.insertWikilink(item.entity_name, item.entity_name);
    ed.chain().focus().insertContent(" ").run();
    closePopover();
  }

  function renderResults(): void {
    if (!resultsEl) return;
    resultsEl.innerHTML = "";
    if (currentMatches.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "0.45rem 0.6rem";
      empty.style.fontSize = "0.78rem";
      empty.style.color = "var(--hui-muted)";
      empty.textContent = "No matching listings";
      resultsEl.appendChild(empty);
      return;
    }
    currentMatches.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sh-wiki-item";
      if (idx === activeIndex) btn.dataset.active = "true";
      const nameSpan = document.createElement("span");
      nameSpan.style.overflow = "hidden";
      nameSpan.style.textOverflow = "ellipsis";
      nameSpan.style.whiteSpace = "nowrap";
      nameSpan.textContent = item.entity_name;
      const kindSpan = document.createElement("span");
      kindSpan.className = "sh-wiki-kind";
      kindSpan.textContent = item.entity_kind;
      btn.appendChild(nameSpan);
      btn.appendChild(kindSpan);
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        insertSelected(item);
      });
      resultsEl.appendChild(btn);
    });
  }

  async function updateMatches(query: string): Promise<void> {
    const all = await loadWikiEntities();
    const q = query.trim().toLowerCase();
    currentMatches = (
      q
        ? all.filter(
            (e) =>
              e.entity_name.toLowerCase().includes(q) ||
              e.entity_slug.toLowerCase().includes(q),
          )
        : all
    ).slice(0, 6);
    activeIndex = 0;
    renderResults();
    positionPopoverAtCaret();
  }

  function positionPopoverAtCaret(): void {
    if (!popover) return;
    try {
      const { from } = handle.editor.state.selection;
      const coords = handle.editor.view.coordsAtPos(from);
      const popWidth = popover.offsetWidth || 272;
      const left = Math.max(
        12,
        Math.min(coords.left, window.innerWidth - popWidth - 12),
      );
      // Always open downwards directly below the caret line
      const top = Math.round(coords.bottom + 6);
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${top}px`;
      if (resultsEl) {
        const available = Math.max(84, Math.min(184, window.innerHeight - top - 12));
        resultsEl.style.maxHeight = `${available}px`;
      }
    } catch {
      popover.style.left = "16px";
      popover.style.top = "64px";
    }
  }

  function openPopover(initialQuery: string, bracketChars: number): void {
    if (!popover) return;
    pendingBracketChars = bracketChars;
    popover.style.display = "flex";
    positionPopoverAtCaret();
    void updateMatches(initialQuery);
  }

  // Live `[[` autocomplete while typing in TipTap (never eats or steals focus)
  handle.editor.on("update", () => {
    const { from } = handle.editor.state.selection;
    const textBefore = handle.editor.state.doc.textBetween(
      Math.max(0, from - 40),
      from,
      "\n",
    );
    const match = /\[\[([^\[\]\n]*)$/.exec(textBefore);
    if (match) {
      openPopover(match[1] ?? "", match[0].length);
    } else if (isPopoverOpen()) {
      closePopover();
    }
  });

  handle.editor.on("blur", () => {
    setTimeout(() => {
      if (!popover?.contains(document.activeElement)) {
        closePopover();
      }
    }, 120);
  });

  // Keyboard navigation directly from TipTap while inline autocomplete is open
  mountEl.addEventListener(
    "keydown",
    (e) => {
      if (!isPopoverOpen()) return;
      if (e.key === "ArrowDown" && currentMatches.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        activeIndex = (activeIndex + 1) % currentMatches.length;
        renderResults();
      } else if (e.key === "ArrowUp" && currentMatches.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        activeIndex =
          (activeIndex - 1 + currentMatches.length) % currentMatches.length;
        renderResults();
      } else if (
        (e.key === "Enter" || e.key === "Tab") &&
        currentMatches[activeIndex]
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        insertSelected(currentMatches[activeIndex]!);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePopover();
      }
    },
    true,
  );

  // Toolbar commands
  for (const btn of root.querySelectorAll<HTMLButtonElement>("[data-prose-cmd]")) {
    btn.addEventListener("click", () => {
      const cmd = btn.dataset.proseCmd;
      switch (cmd) {
        case "bold":
          handle.toggleBold();
          break;
        case "italic":
          handle.toggleItalic();
          break;
        case "code":
          handle.toggleCode();
          break;
        case "link": {
          const url = window.prompt("Link URL", "https://");
          if (url) handle.insertLink(url);
          break;
        }
        case "wikilink":
          if (isPopoverOpen()) {
            closePopover();
          } else {
            handle.editor.chain().focus().insertContent("[[").run();
          }
          break;
      }
    });
  }
}

function initCropperRoot(root: HTMLElement): void {
  if (root.dataset.cropBound === "1") return;
  root.dataset.cropBound = "1";

  const uploadPath = root.dataset.uploadPath || "/manage/upload";
  const folder = root.dataset.folder || "entities";
  const slug = root.dataset.slug || "image";
  const replaceKey = root.dataset.replaceKey || "";
  const outW = Number(root.dataset.outW || "512");
  const outH = Number(root.dataset.outH || "512");
  let currentUrl = root.dataset.currentUrl || "";

  const compact = root.querySelector<HTMLElement>("[data-crop-compact]");
  const workspace = root.querySelector<HTMLElement>("[data-crop-workspace]");
  const openBtn = root.querySelector<HTMLButtonElement>("[data-crop-open]");
  const cancelBtn = root.querySelector<HTMLButtonElement>("[data-crop-cancel]");
  const clearBtn = root.querySelector<HTMLButtonElement>("[data-crop-clear]");
  const fileInputs = root.querySelectorAll<HTMLInputElement>(
    "[data-crop-file], [data-crop-file-alt]",
  );
  const hiddenInput = root.querySelector<HTMLInputElement>("[data-crop-input]");
  const statusEl = root.querySelector<HTMLElement>("[data-crop-status]");
  const thumbEl = root.querySelector<HTMLElement>("[data-crop-current-thumb]");
  const canvas = root.querySelector<HTMLCanvasElement>("[data-crop-canvas]");
  const zoomInput = root.querySelector<HTMLInputElement>("[data-crop-zoom]");
  const uploadBtn = root.querySelector<HTMLButtonElement>("[data-crop-upload]");
  const uploadMsg = root.querySelector<HTMLElement>("[data-crop-upload-msg]");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let img: HTMLImageElement | null = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let bg = "transparent";
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;

  function renderToCanvas(
    targetCtx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    targetCtx.clearRect(0, 0, w, h);
    if (bg !== "transparent") {
      targetCtx.fillStyle = bg;
      targetCtx.fillRect(0, 0, w, h);
    }
    if (!img || !canvas) return;
    const ratio = w / canvas.width;
    const drawW = img.naturalWidth * zoom * ratio;
    const drawH = img.naturalHeight * zoom * ratio;
    const dx = (w - drawW) / 2 + panX * ratio;
    const dy = (h - drawH) / 2 + panY * ratio;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = "high";
    targetCtx.drawImage(img, dx, dy, drawW, drawH);
  }

  function draw(): void {
    if (!ctx || !canvas) return;
    renderToCanvas(ctx, canvas.width, canvas.height);
  }

  function fitImage(mode: "fit" | "fill"): void {
    if (!img || !canvas) return;
    const scaleX = canvas.width / img.naturalWidth;
    const scaleY = canvas.height / img.naturalHeight;
    zoom =
      mode === "fill" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    panX = 0;
    panY = 0;
    if (zoomInput) {
      const minZ = Math.min(0.2, zoom * 0.4);
      const maxZ = Math.max(3, zoom * 3);
      zoomInput.min = String(minZ);
      zoomInput.max = String(maxZ);
      zoomInput.step = String((maxZ - minZ) / 140);
      zoomInput.value = String(zoom);
    }
    draw();
  }

  function loadSrc(src: string, fromUserFile: boolean): void {
    if (!src) return;
    const next = new Image();
    let resolved = src;
    if (!fromUserFile && src.startsWith("https://siliconharbour.dev/")) {
      resolved = `/manage/image-proxy?url=${encodeURIComponent(src)}`;
    } else if (!fromUserFile) {
      next.crossOrigin = "anonymous";
    }
    next.addEventListener("load", () => {
      img = next;
      fitImage(outW === outH ? "fit" : "fill");
    });
    next.addEventListener("error", () => {
      if (uploadMsg) uploadMsg.textContent = "Choose a file to crop.";
    });
    next.src = resolved;
  }

  function openWorkspace(): void {
    if (compact) compact.style.display = "none";
    if (workspace) workspace.style.display = "";
    if (!img && currentUrl) loadSrc(currentUrl, false);
  }

  function closeWorkspace(): void {
    if (workspace) workspace.style.display = "none";
    if (compact) compact.style.display = "";
  }

  openBtn?.addEventListener("click", openWorkspace);
  cancelBtn?.addEventListener("click", closeWorkspace);

  if (workspace && workspace.style.display !== "none" && currentUrl) {
    loadSrc(currentUrl, false);
  }

  clearBtn?.addEventListener("click", () => {
    if (hiddenInput) hiddenInput.value = "";
    currentUrl = "";
    img = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (thumbEl) {
      thumbEl.innerHTML =
        '<span style="font-size:0.7rem;font-family:var(--hui-font-mono);color:var(--hui-muted)">-</span>';
    }
    if (statusEl) statusEl.textContent = "Removed (save to apply)";
  });

  function handleFile(file: File | undefined): void {
    if (!file) return;
    openWorkspace();
    loadSrc(URL.createObjectURL(file), true);
    if (uploadMsg) uploadMsg.textContent = "Drag to pan, then click Apply";
  }

  for (const input of fileInputs) {
    input.addEventListener("change", () => handleFile(input.files?.[0]));
  }

  root.addEventListener("dragover", (e) => e.preventDefault());
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f?.type.startsWith("image/")) handleFile(f);
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (!img) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    basePanX = panX;
    basePanY = panY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / Math.max(1, rect.width);
    panX = basePanX + (e.clientX - startX) * scale;
    panY = basePanY + (e.clientY - startY) * scale;
    draw();
  });
  const endDrag = () => {
    dragging = false;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!img) return;
      e.preventDefault();
      zoom = Math.max(0.1, Math.min(8, zoom * (e.deltaY < 0 ? 1.08 : 0.92)));
      if (zoomInput) zoomInput.value = String(zoom);
      draw();
    },
    { passive: false },
  );

  zoomInput?.addEventListener("input", () => {
    zoom = Number(zoomInput.value) || 1;
    draw();
  });

  for (const btn of root.querySelectorAll<HTMLButtonElement>(
    "[data-crop-action]",
  )) {
    btn.addEventListener("click", () => {
      fitImage(btn.dataset.cropAction === "fill" ? "fill" : "fit");
    });
  }

  for (const btn of root.querySelectorAll<HTMLButtonElement>(
    "[data-crop-bg]",
  )) {
    btn.addEventListener("click", () => {
      bg = btn.dataset.cropBg || "transparent";
      for (const b of root.querySelectorAll<HTMLButtonElement>(
        "[data-crop-bg]",
      )) {
        if (b === btn) b.dataset.active = "true";
        else delete b.dataset.active;
      }
      draw();
    });
  }

  uploadBtn?.addEventListener("click", async () => {
    if (!img) {
      if (uploadMsg) uploadMsg.textContent = "Choose an image first.";
      return;
    }
    uploadBtn.disabled = true;
    if (uploadMsg) uploadMsg.textContent = "Saving…";
    try {
      const outCanvas = document.createElement("canvas");
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) throw new Error("Canvas unavailable");
      renderToCanvas(outCtx, outW, outH);
      const blob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Export failed"))),
          "image/webp",
          0.9,
        );
      });
      const fd = new FormData();
      fd.append("file", blob, `${slug}.webp`);
      fd.append("folder", folder);
      fd.append("slug", slug);
      if (replaceKey) fd.append("replace_key", replaceKey);
      const res = await fetch(uploadPath, { method: "POST", body: fd });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error || "Upload failed");
      currentUrl = json.url;
      if (hiddenInput) hiddenInput.value = json.url;
      if (thumbEl) {
        thumbEl.innerHTML = `<img src="${json.url}?v=${Date.now()}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`;
      }
      if (statusEl) statusEl.textContent = "Updated. Save the form to keep.";
      if (uploadMsg) uploadMsg.textContent = "Saved";
      if (replaceKey) {
        await navigate(window.location.href, { history: "replace" });
      } else {
        closeWorkspace();
      }
    } catch (err) {
      if (uploadMsg) {
        uploadMsg.textContent =
          err instanceof Error ? err.message : "Upload failed";
      }
    } finally {
      uploadBtn.disabled = false;
    }
  });
}

interface TagSuggestion {
  slug: string;
  count: number;
}

function initTagRoot(root: HTMLElement): void {
  if (root.dataset.tagsBound === "1") return;
  root.dataset.tagsBound = "1";

  const chipsEl = root.querySelector<HTMLElement>("[data-tag-chips]");
  const entryInput = root.querySelector<HTMLInputElement>("[data-tag-entry]");
  const hiddenInput = root.querySelector<HTMLInputElement>("[data-tag-hidden]");
  const popover = root.querySelector<HTMLElement>("[data-tag-popover]");
  const resultsEl = root.querySelector<HTMLElement>("[data-tag-results]");
  if (!chipsEl || !entryInput || !hiddenInput || !popover || !resultsEl) return;

  if (popover.parentElement !== document.body) {
    document.body.appendChild(popover);
  }

  let tagsByKind: Record<string, TagSuggestion[]> = {};
  try {
    tagsByKind = JSON.parse(root.dataset.tagsByKind || "{}") as Record<
      string,
      TagSuggestion[]
    >;
  } catch {
    tagsByKind = {};
  }

  let selected: string[] = hiddenInput.value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  let activeIndex = 0;
  let currentOptions: Array<{ slug: string; count?: number; isNew?: boolean }> =
    [];

  function getActiveKind(): string {
    const form = root.closest("form");
    const kindSelect = form?.querySelector<HTMLSelectElement>(
      "[data-entity-kind-select]",
    );
    return kindSelect?.value || root.dataset.initialKind || "company";
  }

  function syncHidden(): void {
    hiddenInput.value = selected.join(", ");
  }

  function renderChips(): void {
    chipsEl.innerHTML = "";
    for (const tag of selected) {
      const chip = document.createElement("span");
      chip.className = "sh-tag-chip";
      const label = document.createElement("span");
      label.textContent = tag;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "sh-tag-chip-rm";
      rm.setAttribute("aria-label", `Remove ${tag}`);
      rm.textContent = "×";
      rm.addEventListener("mousedown", (e) => {
        e.preventDefault();
        selected = selected.filter((t) => t !== tag);
        syncHidden();
        renderChips();
        if (isOpen()) renderDropdown();
      });
      chip.appendChild(label);
      chip.appendChild(rm);
      chipsEl.appendChild(chip);
    }
  }

  function isOpen(): boolean {
    return popover.style.display !== "none";
  }

  function close(): void {
    popover.style.display = "none";
  }

  function positionBelow(): void {
    const rect = root.getBoundingClientRect();
    const width = Math.max(240, Math.min(rect.width, window.innerWidth - 24));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = Math.round(rect.bottom + 4);
    popover.style.width = `${Math.round(width)}px`;
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${top}px`;
    const available = Math.max(84, Math.min(200, window.innerHeight - top - 12));
    resultsEl.style.maxHeight = `${available}px`;
  }

  function addTag(raw: string): void {
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!clean) return;
    if (!selected.includes(clean)) {
      selected.push(clean);
      syncHidden();
      renderChips();
    }
    entryInput.value = "";
    renderDropdown();
  }

  function renderDropdown(): void {
    const kind = getActiveKind();
    const pool = tagsByKind[kind] ?? [];
    const q = entryInput.value.trim().toLowerCase();
    const filtered = pool.filter(
      (item) =>
        !selected.includes(item.slug) &&
        (!q || item.slug.includes(q)),
    );
    const options: Array<{ slug: string; count?: number; isNew?: boolean }> =
      filtered.slice(0, 12).map((item) => ({
        slug: item.slug,
        count: item.count,
      }));
    const cleanQ = q
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-|-$/g, "");
    if (
      cleanQ &&
      !selected.includes(cleanQ) &&
      !options.some((o) => o.slug === cleanQ)
    ) {
      options.push({ slug: cleanQ, isNew: true });
    }
    currentOptions = options;
    activeIndex = 0;

    resultsEl.innerHTML = "";
    if (options.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "0.45rem 0.6rem";
      empty.style.fontSize = "0.78rem";
      empty.style.color = "var(--hui-muted)";
      empty.textContent = q
        ? "Tag already added"
        : `No existing ${kind} tags yet. Type to create one.`;
      resultsEl.appendChild(empty);
    } else {
      options.forEach((opt, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sh-wiki-item";
        if (idx === activeIndex) btn.dataset.active = "true";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = opt.isNew ? `+ Create "${opt.slug}"` : opt.slug;
        btn.appendChild(nameSpan);
        if (typeof opt.count === "number") {
          const countSpan = document.createElement("span");
          countSpan.className = "sh-wiki-kind";
          countSpan.textContent = String(opt.count);
          btn.appendChild(countSpan);
        }
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          addTag(opt.slug);
          entryInput.focus();
        });
        resultsEl.appendChild(btn);
      });
    }
    positionBelow();
  }

  function open(): void {
    popover.style.display = "flex";
    renderDropdown();
  }

  root.addEventListener("click", (e) => {
    if (e.target === root || e.target === chipsEl) {
      entryInput.focus();
    }
  });
  entryInput.addEventListener("focus", () => open());
  entryInput.addEventListener("input", () => {
    if (!isOpen()) open();
    else renderDropdown();
  });
  entryInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && currentOptions.length > 0) {
      e.preventDefault();
      if (!isOpen()) open();
      activeIndex = (activeIndex + 1) % currentOptions.length;
      const items = resultsEl.querySelectorAll<HTMLElement>(".sh-wiki-item");
      items.forEach((el, i) => {
        el.dataset.active = i === activeIndex ? "true" : "false";
      });
    } else if (e.key === "ArrowUp" && currentOptions.length > 0) {
      e.preventDefault();
      activeIndex =
        (activeIndex - 1 + currentOptions.length) % currentOptions.length;
      const items = resultsEl.querySelectorAll<HTMLElement>(".sh-wiki-item");
      items.forEach((el, i) => {
        el.dataset.active = i === activeIndex ? "true" : "false";
      });
    } else if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      e.stopPropagation();
      const chosen = currentOptions[activeIndex];
      if (chosen) addTag(chosen.slug);
      else if (entryInput.value.trim()) addTag(entryInput.value);
    } else if (
      e.key === "Backspace" &&
      !entryInput.value &&
      selected.length > 0
    ) {
      selected = selected.slice(0, -1);
      syncHidden();
      renderChips();
      if (isOpen()) renderDropdown();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });
  entryInput.addEventListener("blur", () => {
    setTimeout(() => {
      if (!popover.contains(document.activeElement)) close();
    }, 120);
  });

  document.addEventListener(
    "mousedown",
    (e) => {
      if (!isOpen()) return;
      const t = e.target as Node | null;
      if (!t || root.contains(t) || popover.contains(t)) return;
      close();
    },
    true,
  );

  // Refresh suggestions if the Type select changes while open
  const form = root.closest("form");
  const kindSelect = form?.querySelector<HTMLSelectElement>(
    "[data-entity-kind-select]",
  );
  kindSelect?.addEventListener("change", () => {
    if (isOpen()) renderDropdown();
  });

  const cleanupObserver = new MutationObserver(() => {
    if (!document.body.contains(root)) {
      close();
      popover.remove();
      cleanupObserver.disconnect();
    }
  });
  cleanupObserver.observe(document.body, { childList: true, subtree: true });

  renderChips();
}

function hydrateManageDom(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-harbour-cropper]",
  )) {
    initCropperRoot(el);
  }
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-harbour-prose]",
  )) {
    initProseRoot(el);
  }
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-harbour-tags]",
  )) {
    initTagRoot(el);
  }
}

// Delegated interactions that survive Remix 3 client-side frame updates
document.addEventListener("click", (e) => {
  const target = e.target;
  if (!(target instanceof Element)) return;

  // Mobile sidebar toggle
  const sidebarToggle = target.closest("#studio-sidebar-toggle");
  if (sidebarToggle) {
    const sidebar = document.querySelector<HTMLElement>("aside");
    const backdrop = document.getElementById("studio-sidebar-backdrop");
    if (sidebar && backdrop) {
      const next = sidebar.dataset.open === "true" ? "false" : "true";
      sidebar.dataset.open = next;
      backdrop.dataset.open = next;
    }
    return;
  }

  if (target.id === "studio-sidebar-backdrop") {
    const sidebar = document.querySelector<HTMLElement>("aside");
    if (sidebar) sidebar.dataset.open = "false";
    (target as HTMLElement).dataset.open = "false";
    return;
  }

  // In-pane dialog backdrop click -> client-side navigate to closeHref
  if (target.hasAttribute("data-studio-dialog-backdrop")) {
    const closeHref = target.getAttribute("data-studio-dialog-backdrop");
    if (closeHref) void navigate(closeHref);
    return;
  }

  // View transition hero hint on clicked Edit links
  const heroLink = target.closest("a[data-vt-hero]");
  if (heroLink) {
    const row = heroLink.closest("[data-vt-row]");
    const thumb = row?.querySelector<HTMLElement>("[data-vt-thumb]");
    if (thumb) thumb.style.viewTransitionName = "studio-record-hero";
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const backdrop = document.querySelector("[data-studio-dialog-backdrop]");
  const closeHref = backdrop?.getAttribute("data-studio-dialog-backdrop");
  if (closeHref) void navigate(closeHref);
});

function clearHeroTransitionHints(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-vt-thumb]")) {
    if (el.style.viewTransitionName === "studio-record-hero") {
      el.style.viewTransitionName = "";
    }
  }
}

// Contextual pending UI for Remix 3.3+ frame navigations & form submissions
// (Remix 3.4 preserves disabled submit button name/value automatically)
window.addEventListener(
  "rmx:navigation",
  (rawEvent) => {
    const event = rawEvent as NavigationEvent;
    const el = event.element;
    if (!(el instanceof HTMLElement)) return;
    el.dataset.rmxPending = "true";
    const submitBtn =
      el instanceof HTMLButtonElement && el.type === "submit"
        ? el
        : el instanceof HTMLFormElement
          ? el.querySelector<HTMLButtonElement>('button[type="submit"]')
          : null;
    const prevDisabled = submitBtn?.disabled ?? false;
    if (submitBtn) submitBtn.disabled = true;

    void event.finished
      .catch(() => {})
      .finally(() => {
        delete el.dataset.rmxPending;
        if (submitBtn) submitBtn.disabled = prevDisabled;
      });
  },
  { capture: true },
);

let isLiveSearchNav = false;
let liveSearchTimer: number | null = null;

// Start Remix 3.4 client runtime with canonical View Transition frame commits
run({
  async loadModule(moduleUrl, exportName) {
    const mod = (await import(/* @vite-ignore */ moduleUrl)) as Record<
      string,
      unknown
    >;
    const exported = mod[exportName];
    if (typeof exported !== "function") {
      throw new Error(`Unknown export ${exportName} in ${moduleUrl}`);
    }
    return exported as Parameters<typeof run>[0] extends {
      loadModule: (...args: never[]) => Promise<infer R>;
    }
      ? R
      : never;
  },
  resolveFrame(src, options) {
    const navigationType = options?.navigationType;
    const animate =
      !isLiveSearchNav &&
      !options?.target &&
      navigationType !== undefined &&
      navigationType !== "reload";

    return defaultResolveFrame(src, options, {
      async commit(commitFrame, { signal }) {
        if (
          !animate ||
          typeof document.startViewTransition !== "function" ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
          signal.aborted
        ) {
          try {
            return await commitFrame();
          } finally {
            clearHeroTransitionHints();
          }
        }

        const viewTransition = document.startViewTransition(commitFrame);
        const skip = () => viewTransition.skipTransition();
        signal.addEventListener("abort", skip, { once: true });
        void viewTransition.ready.catch(() => {});

        try {
          await viewTransition.finished;
        } finally {
          signal.removeEventListener("abort", skip);
          clearHeroTransitionHints();
        }
      },
    });
  },
});

const ENTITY_KIND_PLACEHOLDERS: Record<
  string,
  { name: string; slug: string; website: string; descLabel: string }
> = {
  company: {
    name: "CoLab Software",
    slug: "colab",
    website: "https://colabsoftware.com",
    descLabel: "Description",
  },
  person: {
    name: "Jane Doe",
    slug: "jane-doe",
    website: "https://janedoe.dev",
    descLabel: "Bio",
  },
  technology: {
    name: "TypeScript",
    slug: "typescript",
    website: "https://www.typescriptlang.org",
    descLabel: "Description",
  },
  project: {
    name: "Silicon Harbour",
    slug: "silicon-harbour",
    website: "https://siliconharbour.dev",
    descLabel: "Description",
  },
  product: {
    name: "Spellbook",
    slug: "spellbook",
    website: "https://spellbook.legal",
    descLabel: "Description",
  },
  group: {
    name: "CTSNL",
    slug: "ctsnl",
    website: "https://ctsnl.ca",
    descLabel: "About",
  },
  education: {
    name: "Memorial University",
    slug: "mun",
    website: "https://mun.ca",
    descLabel: "About",
  },
};

function syncEntityKindForm(form: HTMLFormElement, kind: string): void {
  const sections = form.querySelectorAll<HTMLElement>("[data-show-for-kinds]");
  for (const section of sections) {
    const allowed = (section.dataset.showForKinds || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    section.style.display = allowed.includes(kind) ? "" : "none";
  }
  const ph = ENTITY_KIND_PLACEHOLDERS[kind] ?? ENTITY_KIND_PLACEHOLDERS.company;
  if (ph) {
    const nameInput = form.querySelector<HTMLInputElement>("#e-name");
    const slugInput = form.querySelector<HTMLInputElement>("#e-slug");
    const webInput = form.querySelector<HTMLInputElement>("#e-website");
    const descLabel = form.querySelector<HTMLLabelElement>('label[for="e-desc"]');
    if (nameInput) nameInput.placeholder = ph.name;
    if (slugInput) slugInput.placeholder = ph.slug;
    if (webInput) webInput.placeholder = ph.website;
    if (descLabel) descLabel.textContent = ph.descLabel;
  }
}

document.addEventListener("input", (event) => {
  const target = event.target;
  if (
    !(target instanceof HTMLInputElement) ||
    !target.hasAttribute("data-harbour-live-search") ||
    !target.form
  ) {
    return;
  }
  const form = target.form;
  if (liveSearchTimer !== null) {
    window.clearTimeout(liveSearchTimer);
  }
  liveSearchTimer = window.setTimeout(() => {
    liveSearchTimer = null;
    const action = form.getAttribute("action") || window.location.pathname;
    const url = new URL(action, window.location.origin);
    const fd = new FormData(form);
    for (const [k, v] of fd.entries()) {
      const s = String(v).trim();
      if (s) url.searchParams.set(k, s);
    }
    const nextHref = `${url.pathname}${url.search}`;
    const currentHref = `${window.location.pathname}${window.location.search}`;
    if (nextHref === currentHref) return;
    const selStart = target.selectionStart;
    const selEnd = target.selectionEnd;
    const latestVal = target.value;
    isLiveSearchNav = true;
    void Promise.resolve(navigate(nextHref))
      .catch(() => {})
      .finally(() => {
        isLiveSearchNav = false;
        const fresh = document.querySelector<HTMLInputElement>(
          "input[data-harbour-live-search]",
        );
        if (fresh) {
          fresh.focus({ preventScroll: true });
          if (fresh.value !== latestVal) {
            fresh.value = latestVal;
          }
          if (selStart !== null && selEnd !== null) {
            try {
              fresh.setSelectionRange(selStart, selEnd);
            } catch {
              // Ignore if input type does not support selection range
            }
          }
        }
      });
  }, 220);
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (
    target instanceof HTMLSelectElement &&
    target.hasAttribute("data-harbour-autosubmit")
  ) {
    target.form?.submit();
    return;
  }
  if (
    target instanceof HTMLSelectElement &&
    target.hasAttribute("data-entity-kind-select") &&
    target.form
  ) {
    syncEntityKindForm(target.form, target.value);
  }
});

// Rich searchable entity picker (<details data-harbour-company-picker>)
document.addEventListener("click", (event) => {
  const target = event.target;
  for (const d of document.querySelectorAll<HTMLDetailsElement>(
    "details[data-harbour-company-picker][open]",
  )) {
    if (!(target instanceof Node) || !d.contains(target)) {
      d.removeAttribute("open");
    }
  }
  const opt =
    target instanceof Element
      ? target.closest<HTMLButtonElement>(
          "button[data-harbour-picker-option][data-value]",
        )
      : null;
  if (!opt) return;
  const d = opt.closest<HTMLDetailsElement>(
    "details[data-harbour-company-picker]",
  );
  if (!d) return;
  const val = opt.getAttribute("data-value") ?? "";
  const inp = d.querySelector<HTMLInputElement>(
    "input[data-harbour-picker-input]",
  );
  if (inp) {
    inp.value = val;
    inp.dispatchEvent(new Event("change", { bubbles: true }));
  }
  for (const o of d.querySelectorAll<HTMLElement>(
    "[data-harbour-picker-option]",
  )) {
    const active = o === opt;
    o.setAttribute("data-active", active ? "1" : "0");
    o.setAttribute("aria-selected", active ? "true" : "false");
    const chk = o.querySelector<HTMLElement>("[data-harbour-picker-check]");
    if (chk) {
      if (active) chk.removeAttribute("hidden");
      else chk.setAttribute("hidden", "");
    }
  }
  const disp = d.querySelector<HTMLElement>("[data-harbour-picker-display]");
  if (disp) {
    disp.replaceChildren();
    if (val) {
      const icon = opt.querySelector("[data-harbour-picker-icon]");
      const name = opt.querySelector("[data-harbour-picker-name]");
      if (icon) disp.appendChild(icon.cloneNode(true));
      if (name) disp.appendChild(name.cloneNode(true));
    } else {
      const ph = document.createElement("span");
      ph.style.color = "var(--hui-muted)";
      ph.textContent =
        d.getAttribute("data-placeholder") || "Select a company";
      disp.appendChild(ph);
    }
  }
  d.removeAttribute("open");
  const sum = d.querySelector<HTMLElement>("summary");
  sum?.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    for (const d of document.querySelectorAll<HTMLDetailsElement>(
      "details[data-harbour-company-picker][open]",
    )) {
      d.removeAttribute("open");
    }
    return;
  }
  if (event.key === "Enter") {
    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      target.hasAttribute("data-harbour-picker-search")
    ) {
      event.preventDefault();
      const d = target.closest<HTMLDetailsElement>(
        "details[data-harbour-company-picker]",
      );
      if (!d) return;
      const q = target.value.trim();
      const opts = Array.from(
        d.querySelectorAll<HTMLButtonElement>(
          "button[data-harbour-picker-option][data-value]:not([hidden])",
        ),
      );
      const pick = (q ? opts.find((o) => o.getAttribute("data-value")) : null) ?? opts[0];
      pick?.click();
    }
  }
});

document.addEventListener(
  "toggle",
  (event) => {
    const d = event.target;
    if (
      d instanceof HTMLDetailsElement &&
      d.hasAttribute("data-harbour-company-picker") &&
      d.open
    ) {
      const inp = d.querySelector<HTMLInputElement>(
        "[data-harbour-picker-search]",
      );
      if (inp) {
        inp.value = "";
        for (const o of d.querySelectorAll<HTMLElement>(
          "[data-harbour-picker-option]",
        )) {
          o.removeAttribute("hidden");
        }
        const empty = d.querySelector<HTMLElement>(
          "[data-harbour-picker-empty]",
        );
        empty?.setAttribute("hidden", "");
        requestAnimationFrame(() => inp.focus());
      }
    }
  },
  true,
);

document.addEventListener("input", (event) => {
  const target = event.target;
  if (
    !(target instanceof HTMLInputElement) ||
    !target.hasAttribute("data-harbour-picker-search")
  ) {
    return;
  }
  const d = target.closest<HTMLDetailsElement>(
    "details[data-harbour-company-picker]",
  );
  if (!d) return;
  const q = target.value.trim().toLowerCase();
  let visible = 0;
  for (const o of d.querySelectorAll<HTMLElement>(
    "[data-harbour-picker-option]",
  )) {
    const label = (o.getAttribute("data-label") || "").toLowerCase();
    const isClear = o.getAttribute("data-value") === "";
    if (!q || (!isClear && label.includes(q))) {
      o.removeAttribute("hidden");
      if (!isClear) visible++;
    } else {
      o.setAttribute("hidden", "");
    }
  }
  const empty = d.querySelector<HTMLElement>("[data-harbour-picker-empty]");
  if (empty) {
    if (q && visible === 0) empty.removeAttribute("hidden");
    else empty.setAttribute("hidden", "");
  }
});

hydrateManageDom();
new MutationObserver(() => hydrateManageDom()).observe(document.body, {
  childList: true,
  subtree: true,
});
