import { mountProseEditor, type ProseEditorHandle } from "@harrhy/prose";
import { navigate } from "remix/component";
import {
  registerHarbourProseAdapter,
  type WikiAutocompleteState,
  type WikiEntityOption,
} from "../../views/harbour-manage/prose-editor.tsx";

const POPOVER_WIDTH_PX = 272;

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

async function searchWikiEntities(query: string): Promise<WikiEntityOption[]> {
  const all = await loadWikiEntities();
  const q = query.trim().toLowerCase();
  return (
    q
      ? all.filter(
          (e) =>
            e.entity_name.toLowerCase().includes(q) ||
            e.entity_slug.toLowerCase().includes(q),
        )
      : all
  ).slice(0, 6);
}

function measureCaretPopover(handle: ProseEditorHandle): {
  left: number;
  top: number;
  maxHeight: number;
} {
  try {
    const { from } = handle.editor.state.selection;
    const coords = handle.editor.view.coordsAtPos(from);
    const left = Math.max(
      12,
      Math.min(coords.left, window.innerWidth - POPOVER_WIDTH_PX - 12),
    );
    const top = Math.round(coords.bottom + 6);
    const maxHeight = Math.max(
      84,
      Math.min(184, window.innerHeight - top - 12),
    );
    return { left: Math.round(left), top, maxHeight };
  } catch {
    return { left: 16, top: 64, maxHeight: 184 };
  }
}

function readBracketAutocompleteState(
  handle: ProseEditorHandle,
): WikiAutocompleteState | null {
  const { from } = handle.editor.state.selection;
  const textBefore = handle.editor.state.doc.textBetween(
    Math.max(0, from - 40),
    from,
    "\n",
  );
  const match = /\[\[([^[\]\n]*)$/.exec(textBefore);
  if (!match) return null;
  const pos = measureCaretPopover(handle);
  return {
    query: match[1] ?? "",
    bracketChars: match[0].length,
    ...pos,
  };
}

let adapterRegistered = false;

export function registerHarbourProseController(): void {
  if (adapterRegistered) return;
  adapterRegistered = true;

  registerHarbourProseAdapter({
    searchEntities: searchWikiEntities,
    mount(options) {
      const proseHandle = mountProseEditor({
        parent: options.parent,
        initialMarkdown: options.initialMarkdown,
        siteId: "harbour",
        placeholder: options.placeholder,
        onChange(markdown) {
          options.onMarkdownChange(markdown);
        },
        onWikilinkClick(target) {
          if (!target) return;
          void navigate(`/manage?tab=entities&q=${encodeURIComponent(target)}`);
        },
      });

      proseHandle.editor.on("update", () => {
        options.onAutocompleteChange(readBracketAutocompleteState(proseHandle));
      });

      proseHandle.editor.on("blur", () => {
        options.onBlur();
      });

      return {
        setMarkdown(markdown) {
          if (proseHandle.getMarkdown() !== markdown) {
            proseHandle.setMarkdown(markdown);
          }
        },
        toggleBold() {
          proseHandle.toggleBold();
        },
        toggleItalic() {
          proseHandle.toggleItalic();
        },
        toggleCode() {
          proseHandle.toggleCode();
        },
        insertLink(url) {
          proseHandle.insertLink(url);
        },
        triggerWikilinkPrompt() {
          proseHandle.editor.chain().focus().insertContent("[[").run();
        },
        completeWikilink(entityName, bracketChars) {
          const ed = proseHandle.editor;
          if (bracketChars > 0) {
            const { from } = ed.state.selection;
            const deleteFrom = Math.max(0, from - bracketChars);
            ed.chain()
              .focus()
              .deleteRange({ from: deleteFrom, to: from })
              .run();
          }
          proseHandle.insertWikilink(entityName, entityName);
          ed.chain().focus().insertContent(" ").run();
        },
        destroy() {
          proseHandle.destroy();
        },
      };
    },
  });
}

registerHarbourProseController();
