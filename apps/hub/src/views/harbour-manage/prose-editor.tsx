import { Textarea } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import {
  clientEntry,
  css,
  on,
  Portal,
  ref,
  type Handle,
} from "remix/component";
import { HARBOUR_MANAGE_CLIENT_URL } from "../../client/harbour-manage/media-cropper.ts";

export interface WikiEntityOption {
  entity_id: string;
  entity_slug: string;
  entity_name: string;
  entity_kind: string;
}

export interface WikiAutocompleteState {
  query: string;
  bracketChars: number;
  left: number;
  top: number;
  maxHeight: number;
}

interface HarbourProseController {
  setMarkdown(markdown: string): void;
  toggleBold(): void;
  toggleItalic(): void;
  toggleCode(): void;
  insertLink(url: string): void;
  triggerWikilinkPrompt(): void;
  completeWikilink(entityName: string, bracketChars: number): void;
  destroy(): void;
}

interface HarbourProseMountOptions {
  parent: HTMLElement;
  initialMarkdown: string;
  placeholder: string;
  onMarkdownChange(markdown: string): void;
  onAutocompleteChange(state: WikiAutocompleteState | null): void;
  onBlur(): void;
}

interface HarbourProseAdapter {
  mount(options: HarbourProseMountOptions): HarbourProseController;
  searchEntities(query: string): Promise<WikiEntityOption[]>;
}

let activeProseAdapter: HarbourProseAdapter | null = null;

export function registerHarbourProseAdapter(
  adapter: HarbourProseAdapter,
): void {
  activeProseAdapter = adapter;
}

interface HarbourRichEditorProps {
  id: string;
  name: string;
  value?: string | null;
  placeholder?: string;
  rows?: number;
}

const italicBtnStyles = css({
  fontStyle: "italic",
});

const codeBtnStyles = css({
  fontFamily: tokens.font.mono,
});

const emptyWikiMatchStyles = css({
  padding: "0.45rem 0.6rem",
  fontSize: "0.78rem",
  color: tokens.muted,
});

const wikiItemNameStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const HarbourRichEditor = clientEntry(
  `${HARBOUR_MANAGE_CLIENT_URL}#HarbourRichEditor`,
  function HarbourRichEditor(handle: Handle<HarbourRichEditorProps>) {
    const propIdentity = (p: HarbourRichEditorProps) =>
      `${p.id}::${p.value ?? ""}`;

    let lastIdentity = propIdentity(handle.props);
    let markdown = handle.props.value ?? "";
    let editorReady = false;
    let controller: HarbourProseController | null = null;

    let surfaceEl: HTMLElement | null = null;
    let wikiBtnEl: HTMLButtonElement | null = null;
    let popoverEl: HTMLElement | null = null;

    let popoverOpen = false;
    let pendingBracketChars = 0;
    let popoverLeft = 16;
    let popoverTop = 64;
    let resultsMaxHeight = 184;
    let matches: WikiEntityOption[] = [];
    let activeIndex = 0;
    let searchSeq = 0;

    let outsideClickAbort: AbortController | null = null;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    function cleanupPopoverListeners(): void {
      outsideClickAbort?.abort();
      outsideClickAbort = null;
      if (blurTimer !== null) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
    }

    handle.signal.addEventListener("abort", cleanupPopoverListeners, {
      once: true,
    });

    function closePopover(): void {
      cleanupPopoverListeners();
      if (!popoverOpen && pendingBracketChars === 0) return;
      popoverOpen = false;
      pendingBracketChars = 0;
      handle.update();
    }

    function ensureOutsideClickListener(): void {
      if (outsideClickAbort) return;
      const ac = new AbortController();
      outsideClickAbort = ac;
      document.addEventListener(
        "mousedown",
        (e) => {
          const target = e.target as Node | null;
          if (!target) return;
          if (
            popoverEl?.contains(target) ||
            wikiBtnEl?.contains(target) ||
            surfaceEl?.contains(target)
          ) {
            return;
          }
          closePopover();
        },
        { capture: true, signal: ac.signal },
      );
    }

    function insertSelected(item: WikiEntityOption): void {
      if (!controller) return;
      const bracketChars = pendingBracketChars;
      cleanupPopoverListeners();
      popoverOpen = false;
      pendingBracketChars = 0;
      controller.completeWikilink(item.entity_name, bracketChars);
      handle.update();
    }

    async function handleAutocompleteUpdate(
      state: WikiAutocompleteState | null,
    ): Promise<void> {
      if (!state || !activeProseAdapter) {
        if (popoverOpen) closePopover();
        return;
      }
      pendingBracketChars = state.bracketChars;
      popoverLeft = state.left;
      popoverTop = state.top;
      resultsMaxHeight = state.maxHeight;
      ensureOutsideClickListener();

      const seq = ++searchSeq;
      const nextMatches = await activeProseAdapter.searchEntities(state.query);
      if (handle.signal.aborted || seq !== searchSeq) return;

      matches = nextMatches;
      activeIndex = 0;
      popoverOpen = true;
      handle.update();
    }

    function handleSurfaceKeydown(e: KeyboardEvent): void {
      if (!popoverOpen) return;
      if (e.key === "ArrowDown" && matches.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        activeIndex = (activeIndex + 1) % matches.length;
        handle.update();
      } else if (e.key === "ArrowUp" && matches.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        activeIndex = (activeIndex - 1 + matches.length) % matches.length;
        handle.update();
      } else if (
        (e.key === "Enter" || e.key === "Tab") &&
        matches[activeIndex]
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        insertSelected(matches[activeIndex]!);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePopover();
      }
    }

    return () => {
      const props = handle.props;
      const nextIdentity = propIdentity(props);
      if (nextIdentity !== lastIdentity) {
        lastIdentity = nextIdentity;
        markdown = props.value ?? "";
        controller?.setMarkdown(markdown);
      }

      const resolvedPlaceholder =
        props.placeholder ??
        "Write a description or link Silicon Harbour listings.";

      return (
        <div class="sh-prose-wrap">
          <div class="sh-prose-toolbar">
            <button
              type="button"
              class="sh-prose-btn"
              title="Bold"
              mix={on("click", () => {
                controller?.toggleBold();
              })}
            >
              B
            </button>
            <button
              type="button"
              class="sh-prose-btn"
              title="Italic"
              mix={[
                italicBtnStyles,
                on("click", () => {
                  controller?.toggleItalic();
                }),
              ]}
            >
              I
            </button>
            <button
              type="button"
              class="sh-prose-btn"
              title="Inline code"
              mix={[
                codeBtnStyles,
                on("click", () => {
                  controller?.toggleCode();
                }),
              ]}
            >
              {"</>"}
            </button>
            <button
              type="button"
              class="sh-prose-btn"
              title="Insert external link"
              mix={on("click", () => {
                if (!controller) return;
                const url = window.prompt("Link URL", "https://");
                if (url) controller.insertLink(url);
              })}
            >
              Link
            </button>
            <button
              type="button"
              class="sh-prose-btn sh-prose-btn-wiki"
              title="Link a Silicon Harbour listing"
              mix={[
                ref((btnEl, signal) => {
                  wikiBtnEl = btnEl;
                  signal.addEventListener(
                    "abort",
                    () => {
                      if (wikiBtnEl === btnEl) wikiBtnEl = null;
                    },
                    { once: true },
                  );
                }),
                on("click", () => {
                  if (!controller) return;
                  if (popoverOpen) {
                    closePopover();
                  } else {
                    controller.triggerWikilinkPrompt();
                  }
                }),
              ]}
            >
              + Link Listing
            </button>
          </div>

          {popoverOpen ? (
            <Portal>
              <div
                class="sh-wiki-popover"
                style={{
                  left: `${popoverLeft}px`,
                  top: `${popoverTop}px`,
                }}
                mix={ref((el, signal) => {
                  popoverEl = el;
                  signal.addEventListener(
                    "abort",
                    () => {
                      if (popoverEl === el) popoverEl = null;
                    },
                    { once: true },
                  );
                })}
              >
                <div
                  class="sh-wiki-results"
                  style={{ maxHeight: `${resultsMaxHeight}px` }}
                >
                  {matches.length === 0 ? (
                    <div mix={emptyWikiMatchStyles}>No matching listings</div>
                  ) : (
                    matches.map((item, idx) => (
                      <button
                        key={item.entity_id}
                        type="button"
                        class="sh-wiki-item"
                        data-active={idx === activeIndex ? "true" : undefined}
                        mix={[
                          on("mouseenter", () => {
                            if (activeIndex !== idx) {
                              activeIndex = idx;
                              handle.update();
                            }
                          }),
                          on("mousedown", (e) => {
                            e.preventDefault();
                            insertSelected(item);
                          }),
                        ]}
                      >
                        <span mix={wikiItemNameStyles}>{item.entity_name}</span>
                        <span class="sh-wiki-kind">{item.entity_kind}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </Portal>
          ) : null}

          <div
            class="sh-prose-surface"
            data-rmx-preserve-dom=""
            mix={[
              ref((mountEl, signal) => {
                surfaceEl = mountEl;
                const adapter = activeProseAdapter;
                if (!adapter) return;

                const instance = adapter.mount({
                  parent: mountEl,
                  initialMarkdown: markdown,
                  placeholder: resolvedPlaceholder,
                  onMarkdownChange(nextMarkdown) {
                    markdown = nextMarkdown;
                    handle.update();
                  },
                  onAutocompleteChange(state) {
                    void handleAutocompleteUpdate(state);
                  },
                  onBlur() {
                    if (blurTimer !== null) clearTimeout(blurTimer);
                    blurTimer = setTimeout(() => {
                      blurTimer = null;
                      if (!popoverEl?.contains(document.activeElement)) {
                        closePopover();
                      }
                    }, 120);
                  },
                });
                controller = instance;
                editorReady = true;
                handle.queueTask((taskSignal) => {
                  if (!taskSignal.aborted && !signal.aborted) {
                    handle.update();
                  }
                });

                signal.addEventListener(
                  "abort",
                  () => {
                    if (surfaceEl === mountEl) surfaceEl = null;
                    if (controller === instance) controller = null;
                    cleanupPopoverListeners();
                    instance.destroy();
                  },
                  { once: true },
                );
              }),
              on<HTMLDivElement, "keydown">(
                "keydown",
                handleSurfaceKeydown,
                true,
              ),
            ]}
          />

          <Textarea
            id={props.id}
            name={props.name}
            rows={props.rows ?? 4}
            value={markdown}
            placeholder={props.placeholder}
            style={editorReady ? { display: "none" } : undefined}
            mix={on("input", (e) => {
              markdown = e.currentTarget.value;
              handle.update();
            })}
          />
        </div>
      );
    };
  },
);
