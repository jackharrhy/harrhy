import { copyTextToClipboard } from "./copy-button.tsx";

export { copyTextToClipboard };

export interface BindUiEnhancementsOptions {
  /** Bind `<details data-hui-combobox>` searchable selects. Defaults to `true`. */
  searchableSelects?: boolean;
  /** Bind `[data-hui-copy]` clipboard buttons. Defaults to `true`. */
  copyButtons?: boolean;
  /** Bind `[data-hui-autosubmit]` form controls. Defaults to `true`. */
  autoSubmitSelects?: boolean;
  /** Bind `[data-hui-tags]` multi-tag chip comboboxes. Defaults to `true`. */
  tagComboboxes?: boolean;
  /** Bind studio shell sidebar toggle/drawer, dialog backdrop/Escape close, and hero hints. Defaults to `true`. */
  studioChrome?: boolean;
}

type EnhancementRoot = Document | HTMLElement;

const COMBOBOX_SELECTOR =
  "details[data-hui-combobox], details[data-harbour-company-picker]";
const COMBOBOX_OPEN_SELECTOR =
  "details[data-hui-combobox][open], details[data-harbour-company-picker][open]";
const COMBOBOX_OPTION_SELECTOR =
  "[data-hui-combobox-option], [data-harbour-picker-option]";
const COMBOBOX_BUTTON_OPTION_SELECTOR =
  "button[data-hui-combobox-option][data-value], button[data-harbour-picker-option][data-value]";
const COMBOBOX_INPUT_SELECTOR =
  "input[data-hui-combobox-input], input[data-harbour-picker-input]";
const COMBOBOX_SEARCH_SELECTOR =
  "input[data-hui-combobox-search], input[data-harbour-picker-search]";
const COMBOBOX_DISPLAY_SELECTOR =
  "[data-hui-combobox-display], [data-harbour-picker-display]";
const COMBOBOX_ICON_SELECTOR =
  "[data-hui-combobox-icon], [data-harbour-picker-icon]";
const COMBOBOX_NAME_SELECTOR =
  "[data-hui-combobox-name], [data-harbour-picker-name]";
const COMBOBOX_CHECK_SELECTOR =
  "[data-hui-combobox-check], [data-harbour-picker-check]";
const COMBOBOX_EMPTY_SELECTOR =
  "[data-hui-combobox-empty], [data-harbour-picker-empty]";

const COPY_BUTTON_SELECTOR = "[data-hui-copy], [data-harbour-copy]";
const AUTO_SUBMIT_SELECTOR = "[data-hui-autosubmit], [data-harbour-autosubmit]";
const TAG_ROOT_SELECTOR = "[data-hui-tags], [data-harbour-tags]";

const STUDIO_SIDEBAR_TOGGLE_SELECTOR =
  "[data-studio-sidebar-toggle], #studio-sidebar-toggle";
const STUDIO_SIDEBAR_BACKDROP_SELECTOR =
  "[data-studio-sidebar-backdrop], #studio-sidebar-backdrop";
const STUDIO_SIDEBAR_SELECTOR = "[data-studio-sidebar], #studio-sidebar";
const STUDIO_WORKSPACE_GRID_SELECTOR = "[data-workspace-grid]";
const STUDIO_DIALOG_BACKDROP_SELECTOR = "[data-studio-dialog-backdrop]";
const STUDIO_DOMAIN_SWITCHER_OPEN_SELECTOR =
  "details[data-hui-domain-switcher][open]";

const boundSearchableSelectRoots = new WeakMap<EnhancementRoot, () => void>();
const boundCopyButtonRoots = new WeakMap<EnhancementRoot, () => void>();
const boundAutoSubmitRoots = new WeakMap<EnhancementRoot, () => void>();
const boundTagComboboxRoots = new WeakMap<EnhancementRoot, () => void>();
const boundStudioChromeRoots = new WeakMap<EnhancementRoot, () => void>();
const boundDomainSwitcherRoots = new WeakMap<EnhancementRoot, () => void>();

function resolveRoot(root?: EnhancementRoot): EnhancementRoot | undefined {
  if (root) return root;
  return typeof document !== "undefined" ? document : undefined;
}

function getOwnerDocument(root: EnhancementRoot): Document | undefined {
  if (typeof Document !== "undefined" && root instanceof Document) return root;
  return (root as HTMLElement).ownerDocument ?? undefined;
}

function isWithinRoot(root: EnhancementRoot, node: Node): boolean {
  if (typeof Document !== "undefined" && root instanceof Document) {
    return root.contains(node);
  }
  return root === node || (root as HTMLElement).contains(node);
}

function isHydratedByRemix(element: Element): boolean {
  return Boolean(element.closest('[data-hui-hydrated="1"]'));
}

function queryAllWithin<T extends Element>(
  root: EnhancementRoot,
  selector: string,
): T[] {
  const matches = Array.from(root.querySelectorAll<T>(selector));
  if (
    typeof Element !== "undefined" &&
    root instanceof Element &&
    root.matches(selector)
  ) {
    matches.unshift(root as unknown as T);
  }
  return matches;
}

/**
 * Enhances SSR `<SearchableSelect>` / `<Combobox>` (`<details data-hui-combobox>`) elements:
 * outside-click & Escape dismissal, auto-focus & filter reset on open, live search by label + badge,
 * Enter-to-pick first visible match without submitting parent `<form>`, and XSS-safe DOM updates.
 */
export function bindSearchableSelects(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundSearchableSelectRoots.get(targetRoot);
  if (existing) return existing;

  const ownerDoc = getOwnerDocument(targetRoot);
  const controller = new AbortController();
  const { signal } = controller;

  const closeOpenPickers = (
    except?: Node | null,
    restoreFocus = false,
  ): number => {
    let closed = 0;
    for (const details of queryAllWithin<HTMLDetailsElement>(
      targetRoot,
      COMBOBOX_OPEN_SELECTOR,
    )) {
      if (isHydratedByRemix(details)) continue;
      if (except && details.contains(except)) continue;
      const hadFocus =
        restoreFocus &&
        ownerDoc?.activeElement instanceof Node &&
        details.contains(ownerDoc.activeElement);
      details.removeAttribute("open");
      closed++;
      if (hadFocus) {
        details.querySelector<HTMLElement>("summary")?.focus();
      }
    }
    return closed;
  };

  (ownerDoc ?? targetRoot).addEventListener(
    "click",
    (event) => {
      const target = event.target;
      closeOpenPickers(target instanceof Node ? target : null, false);
    },
    { signal },
  );

  targetRoot.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const opt = target.closest<HTMLButtonElement>(
        COMBOBOX_BUTTON_OPTION_SELECTOR,
      );
      if (!opt || !isWithinRoot(targetRoot, opt) || isHydratedByRemix(opt)) {
        return;
      }
      if (opt.disabled || opt.getAttribute("aria-disabled") === "true") {
        return;
      }
      const details = opt.closest<HTMLDetailsElement>(COMBOBOX_SELECTOR);
      if (!details || isHydratedByRemix(details)) return;

      const nextValue = opt.getAttribute("data-value") ?? "";
      const hiddenInput = details.querySelector<HTMLInputElement>(
        COMBOBOX_INPUT_SELECTOR,
      );
      if (hiddenInput) {
        hiddenInput.value = nextValue;
        hiddenInput.dispatchEvent(new Event("change", { bubbles: true }));
      }

      for (const optionEl of details.querySelectorAll<HTMLElement>(
        COMBOBOX_OPTION_SELECTOR,
      )) {
        const active = optionEl === opt;
        optionEl.setAttribute("data-active", active ? "1" : "0");
        optionEl.setAttribute("aria-selected", active ? "true" : "false");
        const checkEl = optionEl.querySelector<HTMLElement>(
          COMBOBOX_CHECK_SELECTOR,
        );
        if (checkEl) {
          if (active) checkEl.removeAttribute("hidden");
          else checkEl.setAttribute("hidden", "");
        }
      }

      const displayEl = details.querySelector<HTMLElement>(
        COMBOBOX_DISPLAY_SELECTOR,
      );
      if (displayEl && ownerDoc) {
        displayEl.replaceChildren();
        if (nextValue) {
          const icon = opt.querySelector(COMBOBOX_ICON_SELECTOR);
          const name = opt.querySelector(COMBOBOX_NAME_SELECTOR);
          if (icon) displayEl.appendChild(icon.cloneNode(true));
          if (name) {
            displayEl.appendChild(name.cloneNode(true));
          } else {
            const fallback = ownerDoc.createElement("span");
            fallback.textContent = (opt.textContent ?? "").trim();
            displayEl.appendChild(fallback);
          }
        } else {
          const ph = ownerDoc.createElement("span");
          ph.setAttribute("data-hui-combobox-placeholder", "");
          ph.style.color = "var(--hui-muted)";
          ph.textContent =
            details.getAttribute("data-placeholder") || "Select an option";
          displayEl.appendChild(ph);
        }
      }

      details.removeAttribute("open");
      details.querySelector<HTMLElement>("summary")?.focus();
    },
    { signal },
  );

  (ownerDoc ?? targetRoot).addEventListener(
    "keydown",
    (event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key === "Escape") {
        if (closeOpenPickers(null, true) > 0) {
          keyEvent.preventDefault();
          keyEvent.stopImmediatePropagation();
        }
        return;
      }

      const target = keyEvent.target;
      if (!(target instanceof Element) || !isWithinRoot(targetRoot, target)) {
        return;
      }
      if (isHydratedByRemix(target)) return;

      if (
        keyEvent.key === "Enter" &&
        target instanceof HTMLInputElement &&
        target.matches(COMBOBOX_SEARCH_SELECTOR)
      ) {
        keyEvent.preventDefault();
        const details = target.closest<HTMLDetailsElement>(COMBOBOX_SELECTOR);
        if (!details) return;
        const q = target.value.trim();
        const visibleOptions = Array.from(
          details.querySelectorAll<HTMLElement>(COMBOBOX_OPTION_SELECTOR),
        ).filter(
          (el) =>
            !el.hasAttribute("hidden") &&
            !(el instanceof HTMLButtonElement && el.disabled) &&
            el.getAttribute("aria-disabled") !== "true",
        );
        const preferred = q
          ? visibleOptions.find(
              (el) =>
                el instanceof HTMLAnchorElement ||
                Boolean(el.getAttribute("data-value")),
            )
          : null;
        (preferred ?? visibleOptions[0])?.click();
      }
    },
    { signal },
  );

  targetRoot.addEventListener(
    "toggle",
    (event) => {
      const details = event.target;
      if (
        !(details instanceof HTMLDetailsElement) ||
        !details.matches(COMBOBOX_SELECTOR) ||
        isHydratedByRemix(details) ||
        !details.open
      ) {
        return;
      }
      if (details.getAttribute("data-disabled") === "true") {
        details.removeAttribute("open");
        return;
      }
      const searchInput = details.querySelector<HTMLInputElement>(
        COMBOBOX_SEARCH_SELECTOR,
      );
      if (searchInput) {
        searchInput.value = "";
        for (const opt of details.querySelectorAll<HTMLElement>(
          COMBOBOX_OPTION_SELECTOR,
        )) {
          opt.removeAttribute("hidden");
        }
        details
          .querySelector<HTMLElement>(COMBOBOX_EMPTY_SELECTOR)
          ?.setAttribute("hidden", "");
        requestAnimationFrame(() => searchInput.focus());
      }
    },
    { capture: true, signal },
  );

  targetRoot.addEventListener(
    "input",
    (event) => {
      const searchInput = event.target;
      if (
        !(searchInput instanceof HTMLInputElement) ||
        !searchInput.matches(COMBOBOX_SEARCH_SELECTOR) ||
        isHydratedByRemix(searchInput)
      ) {
        return;
      }
      const details =
        searchInput.closest<HTMLDetailsElement>(COMBOBOX_SELECTOR);
      if (!details) return;
      const q = searchInput.value.trim().toLowerCase();
      let visibleMatches = 0;

      for (const opt of details.querySelectorAll<HTMLElement>(
        COMBOBOX_OPTION_SELECTOR,
      )) {
        const label = (
          opt.getAttribute("data-label") ||
          opt.textContent ||
          ""
        ).toLowerCase();
        const isClear =
          opt.hasAttribute("data-value") &&
          opt.getAttribute("data-value") === "";
        if (!q || (!isClear && label.includes(q))) {
          opt.removeAttribute("hidden");
          if (!isClear) visibleMatches++;
        } else {
          opt.setAttribute("hidden", "");
        }
      }

      const emptyHint = details.querySelector<HTMLElement>(
        COMBOBOX_EMPTY_SELECTOR,
      );
      if (emptyHint) {
        if (q && visibleMatches === 0) emptyHint.removeAttribute("hidden");
        else emptyHint.setAttribute("hidden", "");
      }
    },
    { signal },
  );

  const dispose = () => {
    controller.abort();
    boundSearchableSelectRoots.delete(targetRoot);
  };
  boundSearchableSelectRoots.set(targetRoot, dispose);
  return dispose;
}

interface CopyFeedbackState {
  originalLabel: string;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Enhances SSR `<CopyButton>` (`[data-hui-copy]`) elements with clipboard copying
 * and debounced confirmation label feedback.
 */
export function bindCopyButtons(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundCopyButtonRoots.get(targetRoot);
  if (existing) return existing;

  const controller = new AbortController();
  const feedbackMap = new WeakMap<HTMLElement, CopyFeedbackState>();

  targetRoot.addEventListener(
    "click",
    async (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest<HTMLElement>(COPY_BUTTON_SELECTOR);
      if (
        !button ||
        !isWithinRoot(targetRoot, button) ||
        isHydratedByRemix(button)
      ) {
        return;
      }
      if (
        (button instanceof HTMLButtonElement && button.disabled) ||
        button.getAttribute("aria-disabled") === "true"
      ) {
        return;
      }

      const value =
        button.getAttribute("data-hui-copy") ??
        button.getAttribute("data-harbour-copy");
      if (!value) return;

      await copyTextToClipboard(value);

      const textEl =
        button.querySelector<HTMLElement>("[data-hui-copy-text]") ?? button;
      let state = feedbackMap.get(button);
      if (!state) {
        const initial =
          button.getAttribute("data-hui-copy-label") ||
          button.getAttribute("data-orig-label") ||
          textEl.textContent ||
          "Copy";
        state = { originalLabel: initial };
        feedbackMap.set(button, state);
      }

      const copiedLabel =
        button.getAttribute("data-hui-copy-copied-label") || "Copied!";
      const resetMs =
        Number(button.getAttribute("data-hui-copy-reset-ms")) || 2000;

      clearTimeout(state.timer);
      textEl.textContent = copiedLabel;
      button.dataset.copied = "true";

      const capturedState = state;
      capturedState.timer = setTimeout(() => {
        textEl.textContent = capturedState.originalLabel;
        delete button.dataset.copied;
      }, resetMs);
    },
    { signal: controller.signal },
  );

  const dispose = () => {
    controller.abort();
    boundCopyButtonRoots.delete(targetRoot);
  };
  boundCopyButtonRoots.set(targetRoot, dispose);
  return dispose;
}

function submitEnclosingForm(form: HTMLFormElement): void {
  if (typeof form.requestSubmit === "function") {
    form.requestSubmit();
  } else {
    form.submit();
  }
}

/**
 * Automatically submits the enclosing `<form>` when a `<select data-hui-autosubmit>`,
 * `<input data-hui-autosubmit>`, or `<SearchableSelect autoSubmit>` changes value.
 */
export function bindAutoSubmitSelects(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundAutoSubmitRoots.get(targetRoot);
  if (existing) return existing;

  const controller = new AbortController();

  targetRoot.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !isWithinRoot(targetRoot, target)) {
        return;
      }
      if (target.matches(COMBOBOX_SEARCH_SELECTOR)) return;

      if (
        target instanceof HTMLSelectElement &&
        target.matches(AUTO_SUBMIT_SELECTOR) &&
        target.form
      ) {
        submitEnclosingForm(target.form);
        return;
      }

      if (target instanceof HTMLInputElement) {
        const directMatch = target.matches(AUTO_SUBMIT_SELECTOR);
        const pickerMatch =
          target.matches(COMBOBOX_INPUT_SELECTOR) &&
          Boolean(target.closest(AUTO_SUBMIT_SELECTOR));
        if (directMatch || pickerMatch) {
          const form = target.form ?? target.closest("form");
          if (form) submitEnclosingForm(form);
        }
      }
    },
    { signal: controller.signal },
  );

  const dispose = () => {
    controller.abort();
    boundAutoSubmitRoots.delete(targetRoot);
  };
  boundAutoSubmitRoots.set(targetRoot, dispose);
  return dispose;
}

interface NormalizedTagSuggestion {
  slug: string;
  count?: number;
}

const TAG_FALLBACK_STYLE_ID = "hui-tag-combobox-styles";

function ensureTagFallbackStyles(doc: Document): void {
  if (!doc.head || doc.getElementById(TAG_FALLBACK_STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = TAG_FALLBACK_STYLE_ID;
  style.textContent = `
:where([data-hui-tag-chip]) {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.14rem 0.45rem;
  background: var(--hui-selected-surface, #dfe9ed);
  color: var(--hui-selected-ink, #243f4d);
  border-radius: var(--hui-option-radius, 0.25rem);
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.3;
}
:where([data-hui-tag-remove]) {
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 0.85rem;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  opacity: 0.72;
}
:where([data-hui-tag-remove]:hover) {
  opacity: 1;
}
:where([data-hui-tag-option]) {
  appearance: none;
  border: none;
  border-bottom: 1px solid var(--hui-border, #d8dfe2);
  background: transparent;
  padding: 0.38rem 0.6rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  text-align: left;
  cursor: pointer;
  font-family: var(--hui-font-ui, system-ui, sans-serif);
  font-size: 0.8125rem;
  color: var(--hui-ink, #192126);
}
:where([data-hui-tag-option]:last-child) {
  border-bottom: none;
}
:where([data-hui-tag-option]:hover),
:where([data-hui-tag-option][data-active="true"]) {
  background: var(--hui-hover-surface, #edf0f2);
}
:where([data-hui-tag-count]) {
  font-size: 0.7rem;
  padding: 0.08rem 0.38rem;
  background: var(--hui-selected-surface, #dfe9ed);
  color: var(--hui-selected-ink, #243f4d);
  border-radius: var(--hui-option-radius, 0.25rem);
  flex-shrink: 0;
}
`;
  doc.head.appendChild(style);
}

function parseSuggestionArray(raw: unknown): NormalizedTagSuggestion[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedTagSuggestion[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ slug: item.trim().toLowerCase() });
    } else if (
      item &&
      typeof item === "object" &&
      typeof (item as { slug?: unknown }).slug === "string"
    ) {
      const slug = (item as { slug: string }).slug.trim().toLowerCase();
      const count = (item as { count?: unknown }).count;
      if (slug) {
        out.push({
          slug,
          count: typeof count === "number" ? count : undefined,
        });
      }
    }
  }
  return out;
}

function sanitizeTagSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function initSingleTagCombobox(
  tagRoot: HTMLElement,
  parentSignal: AbortSignal,
): void {
  if (
    tagRoot.dataset.huiTagsBound === "1" ||
    tagRoot.dataset.tagsBound === "1"
  ) {
    return;
  }
  tagRoot.dataset.huiTagsBound = "1";
  tagRoot.dataset.tagsBound = "1";

  const ownerDoc = tagRoot.ownerDocument;
  ensureTagFallbackStyles(ownerDoc);

  const chipsEl = tagRoot.querySelector<HTMLElement>(
    "[data-hui-tag-chips], [data-tag-chips]",
  );
  const entryInput = tagRoot.querySelector<HTMLInputElement>(
    "[data-hui-tag-entry], [data-tag-entry]",
  );
  const hiddenInput = tagRoot.querySelector<HTMLInputElement>(
    "[data-hui-tag-hidden], [data-tag-hidden]",
  );
  const popover = tagRoot.querySelector<HTMLElement>(
    "[data-hui-tag-popover], [data-tag-popover]",
  );
  const resultsEl = tagRoot.querySelector<HTMLElement>(
    "[data-hui-tag-results], [data-tag-results]",
  );
  if (!chipsEl || !entryInput || !hiddenInput || !popover || !resultsEl) return;

  const portalHost = tagRoot.closest("dialog") ?? ownerDoc.body;
  if (portalHost && popover.parentElement !== portalHost) {
    portalHost.appendChild(popover);
  }

  let flatPool: NormalizedTagSuggestion[] = [];
  let tagsByKind: Record<string, NormalizedTagSuggestion[]> = {};

  if (tagRoot.dataset.tags) {
    try {
      flatPool = parseSuggestionArray(JSON.parse(tagRoot.dataset.tags));
    } catch {
      flatPool = [];
    }
  }
  if (tagRoot.dataset.tagsByKind) {
    try {
      const parsed = JSON.parse(tagRoot.dataset.tagsByKind) as Record<
        string,
        unknown
      >;
      if (parsed && typeof parsed === "object") {
        for (const [kind, list] of Object.entries(parsed)) {
          tagsByKind[kind] = parseSuggestionArray(list);
        }
      }
    } catch {
      tagsByKind = {};
    }
  }

  let selected = hiddenInput.value
    .split(",")
    .map((s) => sanitizeTagSlug(s))
    .filter(Boolean);
  let activeIndex = 0;
  let currentOptions: Array<{ slug: string; count?: number; isNew?: boolean }> =
    [];

  const kindSelector =
    tagRoot.dataset.kindSelector ||
    "[data-tag-kind-select], [data-entity-kind-select]";

  function getKindSelect(): HTMLSelectElement | null {
    const el = tagRoot.closest("form")?.querySelector(kindSelector);
    return el instanceof HTMLSelectElement ? el : null;
  }

  function getActivePool(): NormalizedTagSuggestion[] {
    if (flatPool.length > 0 && Object.keys(tagsByKind).length === 0) {
      return flatPool;
    }
    const kind =
      getKindSelect()?.value || tagRoot.dataset.initialKind || "company";
    return tagsByKind[kind] ?? flatPool;
  }

  function getActiveKindLabel(): string {
    return getKindSelect()?.value || tagRoot.dataset.initialKind || "";
  }

  function syncHidden(): void {
    hiddenInput!.value = selected.join(", ");
    hiddenInput!.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isOpen(): boolean {
    return popover!.style.display !== "none" && popover!.style.display !== "";
  }

  function close(): void {
    popover!.style.display = "none";
  }

  function positionBelow(): void {
    const win = ownerDoc.defaultView;
    if (!win) return;
    const rect = tagRoot.getBoundingClientRect();
    const width = Math.max(240, Math.min(rect.width, win.innerWidth - 24));
    const left = Math.max(12, Math.min(rect.left, win.innerWidth - width - 12));
    const top = Math.round(rect.bottom + 4);
    popover!.style.width = `${Math.round(width)}px`;
    popover!.style.left = `${Math.round(left)}px`;
    popover!.style.top = `${top}px`;
    const available = Math.max(84, Math.min(200, win.innerHeight - top - 12));
    resultsEl!.style.maxHeight = `${available}px`;
  }

  function renderChips(): void {
    chipsEl!.replaceChildren();
    for (const tag of selected) {
      const chip = ownerDoc.createElement("span");
      chip.className = "sh-tag-chip";
      chip.dataset.huiTagChip = "";
      chip.dataset.tagVal = tag;

      const label = ownerDoc.createElement("span");
      label.textContent = tag;

      const rm = ownerDoc.createElement("button");
      rm.type = "button";
      rm.className = "sh-tag-chip-rm";
      rm.dataset.huiTagRemove = tag;
      rm.setAttribute("aria-label", `Remove ${tag}`);
      rm.textContent = "×";
      rm.addEventListener(
        "mousedown",
        (event) => {
          event.preventDefault();
          selected = selected.filter((t) => t !== tag);
          syncHidden();
          renderChips();
          if (isOpen()) renderDropdown();
        },
        { signal: parentSignal },
      );
      rm.addEventListener(
        "click",
        () => {
          if (!selected.includes(tag)) return;
          selected = selected.filter((t) => t !== tag);
          syncHidden();
          renderChips();
          if (isOpen()) renderDropdown();
        },
        { signal: parentSignal },
      );

      chip.appendChild(label);
      chip.appendChild(rm);
      chipsEl!.appendChild(chip);
    }
  }

  function addTag(raw: string): void {
    const clean = sanitizeTagSlug(raw);
    if (!clean) return;
    if (!selected.includes(clean)) {
      selected.push(clean);
      syncHidden();
      renderChips();
    }
    entryInput!.value = "";
    renderDropdown();
  }

  function renderDropdown(): void {
    const pool = getActivePool();
    const q = entryInput!.value.trim().toLowerCase();
    const filtered = pool.filter(
      (item) => !selected.includes(item.slug) && (!q || item.slug.includes(q)),
    );
    const options: Array<{ slug: string; count?: number; isNew?: boolean }> =
      filtered.slice(0, 12).map((item) => ({
        slug: item.slug,
        count: item.count,
      }));
    const cleanQ = sanitizeTagSlug(q);
    if (
      cleanQ &&
      !selected.includes(cleanQ) &&
      !options.some((o) => o.slug === cleanQ)
    ) {
      options.push({ slug: cleanQ, isNew: true });
    }
    currentOptions = options;
    activeIndex = 0;

    resultsEl!.replaceChildren();
    if (options.length === 0) {
      const empty = ownerDoc.createElement("div");
      empty.style.padding = "0.45rem 0.6rem";
      empty.style.fontSize = "0.78rem";
      empty.style.color = "var(--hui-muted)";
      const kindLabel = getActiveKindLabel();
      empty.textContent = q
        ? "Tag already added"
        : kindLabel
          ? `No existing ${kindLabel} tags yet. Type to create one.`
          : "No existing tags yet. Type to create one.";
      resultsEl!.appendChild(empty);
    } else {
      options.forEach((opt, idx) => {
        const btn = ownerDoc.createElement("button");
        btn.type = "button";
        btn.className = "sh-wiki-item";
        btn.dataset.huiTagOption = "";
        if (idx === activeIndex) btn.dataset.active = "true";

        const nameSpan = ownerDoc.createElement("span");
        nameSpan.textContent = opt.isNew ? `+ Create "${opt.slug}"` : opt.slug;
        btn.appendChild(nameSpan);

        if (typeof opt.count === "number") {
          const countSpan = ownerDoc.createElement("span");
          countSpan.className = "sh-wiki-kind";
          countSpan.dataset.huiTagCount = "";
          countSpan.textContent = String(opt.count);
          btn.appendChild(countSpan);
        }

        btn.addEventListener(
          "mousedown",
          (event) => {
            event.preventDefault();
            addTag(opt.slug);
            entryInput!.focus();
          },
          { signal: parentSignal },
        );
        resultsEl!.appendChild(btn);
      });
    }
    positionBelow();
  }

  function open(): void {
    if (entryInput!.disabled) return;
    popover!.style.display = "flex";
    renderDropdown();
  }

  tagRoot.addEventListener(
    "click",
    (event) => {
      if (event.target === tagRoot || event.target === chipsEl) {
        entryInput.focus();
      }
    },
    { signal: parentSignal },
  );
  entryInput.addEventListener("focus", () => open(), { signal: parentSignal });
  entryInput.addEventListener(
    "input",
    () => {
      if (!isOpen()) open();
      else renderDropdown();
    },
    { signal: parentSignal },
  );
  entryInput.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "ArrowDown" && currentOptions.length > 0) {
        event.preventDefault();
        if (!isOpen()) open();
        activeIndex = (activeIndex + 1) % currentOptions.length;
        const items = resultsEl.querySelectorAll<HTMLElement>(
          "[data-hui-tag-option]",
        );
        items.forEach((el, i) => {
          el.dataset.active = i === activeIndex ? "true" : "false";
        });
      } else if (event.key === "ArrowUp" && currentOptions.length > 0) {
        event.preventDefault();
        activeIndex =
          (activeIndex - 1 + currentOptions.length) % currentOptions.length;
        const items = resultsEl.querySelectorAll<HTMLElement>(
          "[data-hui-tag-option]",
        );
        items.forEach((el, i) => {
          el.dataset.active = i === activeIndex ? "true" : "false";
        });
      } else if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        event.stopPropagation();
        const chosen = currentOptions[activeIndex];
        if (chosen) addTag(chosen.slug);
        else if (entryInput.value.trim()) addTag(entryInput.value);
      } else if (
        event.key === "Backspace" &&
        !entryInput.value &&
        selected.length > 0
      ) {
        selected = selected.slice(0, -1);
        syncHidden();
        renderChips();
        if (isOpen()) renderDropdown();
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    },
    { signal: parentSignal },
  );
  entryInput.addEventListener(
    "blur",
    () => {
      setTimeout(() => {
        if (!popover.contains(ownerDoc.activeElement)) close();
      }, 120);
    },
    { signal: parentSignal },
  );

  ownerDoc.addEventListener(
    "mousedown",
    (event) => {
      if (!isOpen()) return;
      const t = event.target as Node | null;
      if (!t || tagRoot.contains(t) || popover.contains(t)) return;
      close();
    },
    { capture: true, signal: parentSignal },
  );

  const kindSelect = getKindSelect();
  kindSelect?.addEventListener(
    "change",
    () => {
      if (isOpen()) renderDropdown();
    },
    { signal: parentSignal },
  );

  if (typeof MutationObserver !== "undefined" && ownerDoc.body) {
    const disconnectObserver = new MutationObserver(() => {
      if (!ownerDoc.body.contains(tagRoot)) {
        close();
        popover.remove();
        disconnectObserver.disconnect();
      }
    });
    disconnectObserver.observe(ownerDoc.body, {
      childList: true,
      subtree: true,
    });
    parentSignal.addEventListener(
      "abort",
      () => disconnectObserver.disconnect(),
      { once: true },
    );
  }

  renderChips();
}

/**
 * Enhances SSR `<TagCombobox>` (`[data-hui-tags]`) elements with multi-tag chip creation/removal,
 * keyboard navigation, live suggestion filtering, and automatic initialization on dynamic DOM updates.
 */
export function bindTagComboboxes(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundTagComboboxRoots.get(targetRoot);
  if (existing) return existing;

  const controller = new AbortController();
  const scan = () => {
    for (const el of queryAllWithin<HTMLElement>(
      targetRoot,
      TAG_ROOT_SELECTOR,
    )) {
      initSingleTagCombobox(el, controller.signal);
    }
  };

  scan();

  const observeTarget =
    typeof Document !== "undefined" && targetRoot instanceof Document
      ? targetRoot.body
      : targetRoot;
  if (typeof MutationObserver !== "undefined" && observeTarget) {
    const observer = new MutationObserver(() => scan());
    observer.observe(observeTarget, { childList: true, subtree: true });
    controller.signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }

  const dispose = () => {
    controller.abort();
    boundTagComboboxRoots.delete(targetRoot);
  };
  boundTagComboboxRoots.set(targetRoot, dispose);
  return dispose;
}

function findStudioShellParts(root: EnhancementRoot): {
  grid: HTMLElement | null;
  sidebar: HTMLElement | null;
  backdrop: HTMLElement | null;
} {
  const grid =
    queryAllWithin<HTMLElement>(root, STUDIO_WORKSPACE_GRID_SELECTOR)[0] ??
    null;
  const sidebar =
    queryAllWithin<HTMLElement>(root, STUDIO_SIDEBAR_SELECTOR)[0] ??
    grid?.querySelector<HTMLElement>("aside") ??
    null;
  const backdrop =
    queryAllWithin<HTMLElement>(root, STUDIO_SIDEBAR_BACKDROP_SELECTOR)[0] ??
    null;
  return { grid, sidebar, backdrop };
}

function isMobileStudioViewport(ownerDoc?: Document): boolean {
  const win =
    ownerDoc?.defaultView ??
    (typeof window !== "undefined" ? window : undefined);
  return (
    typeof win?.matchMedia === "function" &&
    win.matchMedia("(max-width: 52rem)").matches
  );
}

function navigateStudioDialogClose(
  backdrop: Element,
  closeHref: string,
  ownerDoc?: Document,
): void {
  const win =
    ownerDoc?.defaultView ??
    (typeof window !== "undefined" ? window : undefined);
  const closeLink = backdrop.querySelector<HTMLAnchorElement>(
    "a[data-studio-dialog-close]",
  );
  if (closeLink && typeof MouseEvent === "function") {
    const clickEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      composed: true,
    });
    const notCancelled = closeLink.dispatchEvent(clickEvent);
    if (!notCancelled) return;
  }
  win?.location.assign(closeHref);
}

/**
 * Enhances `<StudioDomainSwitcher>` (`details[data-hui-domain-switcher]`) elements
 * with outside-click and Escape dismissal.
 */
export function bindDomainSwitcher(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundDomainSwitcherRoots.get(targetRoot);
  if (existing) return existing;

  const ownerDoc = getOwnerDocument(targetRoot);
  const controller = new AbortController();
  const { signal } = controller;

  const closeOpen = (except?: Node | null): number => {
    let closed = 0;
    for (const details of queryAllWithin<HTMLDetailsElement>(
      targetRoot,
      STUDIO_DOMAIN_SWITCHER_OPEN_SELECTOR,
    )) {
      if (except && (details === except || details.contains(except))) continue;
      details.open = false;
      closed += 1;
    }
    return closed;
  };

  targetRoot.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      closeOpen(target);
    },
    { signal },
  );

  (ownerDoc ?? targetRoot).addEventListener(
    "keydown",
    (event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key !== "Escape" || keyEvent.defaultPrevented) return;
      if (closeOpen() > 0) {
        keyEvent.stopImmediatePropagation();
      }
    },
    { signal },
  );

  const dispose = () => {
    controller.abort();
    boundDomainSwitcherRoots.delete(targetRoot);
  };
  boundDomainSwitcherRoots.set(targetRoot, dispose);
  return dispose;
}

/**
 * Enhances `@harrhy/ui/studio` shell & dialog chrome via delegated events:
 * desktop sidebar collapse, mobile sidebar drawer toggle & backdrop dismissal,
 * `StudioEditorDialog` backdrop click & Escape dismissal, and `a[data-vt-hero]` view-transition hints.
 */
export function bindStudioChrome(root?: EnhancementRoot): () => void {
  const targetRoot = resolveRoot(root);
  if (!targetRoot) return () => {};

  const existing = boundStudioChromeRoots.get(targetRoot);
  if (existing) return existing;

  const ownerDoc = getOwnerDocument(targetRoot);
  const controller = new AbortController();
  const { signal } = controller;
  const disposeDomainSwitcher = bindDomainSwitcher(targetRoot);

  targetRoot.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const toggleBtn = target.closest<HTMLElement>(
        STUDIO_SIDEBAR_TOGGLE_SELECTOR,
      );
      if (toggleBtn && isWithinRoot(targetRoot, toggleBtn)) {
        if (
          (toggleBtn instanceof HTMLButtonElement && toggleBtn.disabled) ||
          toggleBtn.getAttribute("aria-disabled") === "true"
        ) {
          return;
        }
        const { grid, sidebar, backdrop } = findStudioShellParts(targetRoot);
        if (!grid && !sidebar) return;
        if (isMobileStudioViewport(ownerDoc)) {
          if (sidebar) {
            const nextOpen =
              sidebar.getAttribute("data-open") === "true" ? "false" : "true";
            sidebar.setAttribute("data-open", nextOpen);
            backdrop?.setAttribute("data-open", nextOpen);
          }
        } else if (grid) {
          const collapsed =
            grid.getAttribute("data-sidebar-collapsed") === "true";
          grid.setAttribute(
            "data-sidebar-collapsed",
            collapsed ? "false" : "true",
          );
        }
        event.stopImmediatePropagation();
        return;
      }

      if (
        target.matches(STUDIO_SIDEBAR_BACKDROP_SELECTOR) &&
        isWithinRoot(targetRoot, target)
      ) {
        const { sidebar } = findStudioShellParts(targetRoot);
        sidebar?.setAttribute("data-open", "false");
        target.setAttribute("data-open", "false");
        event.stopImmediatePropagation();
        return;
      }

      if (
        target.hasAttribute("data-studio-dialog-backdrop") &&
        isWithinRoot(targetRoot, target)
      ) {
        const closeHref = target.getAttribute("data-studio-dialog-backdrop");
        if (closeHref) {
          event.stopImmediatePropagation();
          navigateStudioDialogClose(target, closeHref, ownerDoc);
        }
        return;
      }

      const heroLink = target.closest<HTMLAnchorElement>("a[data-vt-hero]");
      if (heroLink && isWithinRoot(targetRoot, heroLink)) {
        const row = heroLink.closest("[data-vt-row]");
        const thumb = row?.querySelector<HTMLElement>("[data-vt-thumb]");
        if (thumb) {
          thumb.style.viewTransitionName = "studio-record-hero";
        }
      }
    },
    { signal },
  );

  (ownerDoc ?? targetRoot).addEventListener(
    "keydown",
    (event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key !== "Escape" || keyEvent.defaultPrevented) return;

      const dialogs = queryAllWithin<HTMLElement>(
        targetRoot,
        STUDIO_DIALOG_BACKDROP_SELECTOR,
      );
      const activeDialog = dialogs.at(-1);
      const closeHref = activeDialog?.getAttribute(
        "data-studio-dialog-backdrop",
      );
      if (activeDialog && closeHref) {
        keyEvent.stopImmediatePropagation();
        navigateStudioDialogClose(activeDialog, closeHref, ownerDoc);
        return;
      }

      const { sidebar, backdrop } = findStudioShellParts(targetRoot);
      if (sidebar?.getAttribute("data-open") === "true") {
        sidebar.setAttribute("data-open", "false");
        backdrop?.setAttribute("data-open", "false");
        keyEvent.stopImmediatePropagation();
      }
    },
    { signal },
  );

  const dispose = () => {
    disposeDomainSwitcher();
    controller.abort();
    boundStudioChromeRoots.delete(targetRoot);
  };
  boundStudioChromeRoots.set(targetRoot, dispose);
  return dispose;
}

/**
 * Convenience one-liner for Vite client entrypoints: idempotently binds searchable selects,
 * copy buttons, auto-submit selects, tag comboboxes, and studio chrome within `root` (defaults to `document`).
 */
export function bindUiEnhancements(
  root?: EnhancementRoot,
  options: BindUiEnhancementsOptions = {},
): () => void {
  const cleanups: Array<() => void> = [];
  if (options.searchableSelects !== false) {
    cleanups.push(bindSearchableSelects(root));
  }
  if (options.copyButtons !== false) {
    cleanups.push(bindCopyButtons(root));
  }
  if (options.autoSubmitSelects !== false) {
    cleanups.push(bindAutoSubmitSelects(root));
  }
  if (options.tagComboboxes !== false) {
    cleanups.push(bindTagComboboxes(root));
  }
  if (options.studioChrome !== false) {
    cleanups.push(bindStudioChrome(root));
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
