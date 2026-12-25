import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";
import { navigate } from "remix/component";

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
      .then((raw: unknown) => {
        const data = raw as { items?: WikiEntityOption[] } | null;
        return Array.isArray(data?.items) ? data.items : [];
      })
      .catch(() => []);
  }
  return cachedWikiEntities;
}

export function initProseRoot(root: HTMLElement): void {
  if (root.dataset.proseBound === "1") return;
  root.dataset.proseBound = "1";

  const mountEl = root.querySelector<HTMLElement>("[data-prose-mount]");
  const textarea = root.querySelector<HTMLTextAreaElement>(
    "[data-prose-input]",
  );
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
      void navigate(`/manage?tab=entities&q=${encodeURIComponent(target)}`);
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
      if (
        popover?.contains(t) ||
        wikiToggleBtn?.contains(t) ||
        mountEl.contains(t)
      ) {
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
        const available = Math.max(
          84,
          Math.min(184, window.innerHeight - top - 12),
        );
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
  for (const btn of root.querySelectorAll<HTMLButtonElement>(
    "[data-prose-cmd]",
  )) {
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

export function hydrateProseEditors(): void {
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-harbour-prose]",
  )) {
    initProseRoot(el);
  }
}
