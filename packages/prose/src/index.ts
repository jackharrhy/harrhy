import { Editor, Extension, Mark, Node, mergeAttributes } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { createElement, createRoot, type VirtualRoot } from "remix/component";
import { yCursorPlugin, ySyncPlugin, yUndoPlugin } from "y-prosemirror";
import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import {
  GardenComponentNodeView,
  MediaEmbedNodeView,
  RawHtmlNodeView,
} from "./components.ts";
import {
  markdownToProseHtml,
  proseJsonToMarkdown,
  sanitizeInlineStyle,
  sanitizeProseLinkHref,
  slugifyWikilinkTarget,
  type ProseJsonNode,
} from "./markdown.ts";

export {
  markdownToProseHtml,
  proseJsonToMarkdown,
  encodeProseAssetSrc,
  sanitizeInlineStyle,
  sanitizeProseLinkHref,
  slugifyWikilinkTarget,
} from "./markdown.ts";

function createWikilinkNode(siteId: string) {
  return Node.create({
    name: "wikilink",
    group: "inline",
    inline: true,
    atom: true,

    addAttributes() {
      return {
        target: { default: "" },
        label: { default: "" },
        href: { default: "#" },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'a[data-prose-wikilink="true"]',
          priority: 1000,
          getAttrs: (el) => {
            const a = el as HTMLAnchorElement;
            const target = a.dataset.target ?? a.textContent ?? "";
            const fallbackHref = `/${encodeURIComponent(siteId)}/edit/${slugifyWikilinkTarget(target) || "home"}`;
            const rawHref = a.getAttribute("href") ?? "";
            return {
              target,
              label: a.dataset.label ?? a.textContent ?? "",
              href: sanitizeProseLinkHref(rawHref) ?? fallbackHref,
            };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const target = String(HTMLAttributes.target ?? "");
      const label = String(HTMLAttributes.label || target || "");
      const fallbackHref = `/${encodeURIComponent(siteId)}/edit/${slugifyWikilinkTarget(target) || "home"}`;
      const safeHref =
        sanitizeProseLinkHref(String(HTMLAttributes.href ?? "")) ??
        fallbackHref;
      return [
        "a",
        mergeAttributes({
          "data-prose-wikilink": "true",
          "data-target": target,
          "data-label": label,
          href: safeHref,
          class: "prose-wikilink",
        }),
        label,
      ];
    },
  });
}

const StyledTextMark = Mark.create({
  name: "styledText",

  addAttributes() {
    return {
      style: {
        default: null,
        parseHTML: (el) => {
          const raw = (el as HTMLElement).getAttribute("style") ?? "";
          const clean = sanitizeInlineStyle(raw);
          return clean || null;
        },
        renderHTML: (attrs) => {
          const clean = attrs.style
            ? sanitizeInlineStyle(String(attrs.style))
            : "";
          return clean ? { style: clean } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[style]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes), 0];
  },
});

const DRAG_GRIP_SVG =
  '<svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden="true">' +
  '<circle cx="2.5" cy="3" r="1.25"/><circle cx="7.5" cy="3" r="1.25"/>' +
  '<circle cx="2.5" cy="8" r="1.25"/><circle cx="7.5" cy="8" r="1.25"/>' +
  '<circle cx="2.5" cy="13" r="1.25"/><circle cx="7.5" cy="13" r="1.25"/>' +
  "</svg>";

function attachBlockDragHandle(
  dom: HTMLElement,
  editor: Editor,
  getPos: (() => number | undefined) | boolean,
): {
  stopEvent: (event: Event) => boolean;
  destroy: () => void;
} {
  const ac = new AbortController();
  const { signal } = ac;

  const handleBtn = document.createElement("button");
  handleBtn.type = "button";
  handleBtn.className = "prose-drag-handle";
  handleBtn.dataset.dragHandle = "true";
  handleBtn.setAttribute("contenteditable", "false");
  handleBtn.tabIndex = -1;
  handleBtn.title = "Drag to move block";
  handleBtn.setAttribute("aria-label", "Drag to move block");
  handleBtn.innerHTML = DRAG_GRIP_SVG;
  dom.insertBefore(handleBtn, dom.firstChild);

  const disarm = () => {
    dom.draggable = false;
    delete dom.dataset.dragging;
  };

  const arm = (e: Event) => {
    e.stopPropagation();
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos === "number") {
      try {
        editor.view.dispatch(
          editor.state.tr.setSelection(
            NodeSelection.create(editor.state.doc, pos),
          ),
        );
      } catch {
        // Ignore if pos is transiently stale
      }
    }
    dom.draggable = true;
    window.addEventListener("pointerup", disarm, { once: true, signal });
    window.addEventListener("mouseup", disarm, { once: true, signal });
  };

  handleBtn.addEventListener("pointerdown", arm, { signal });
  handleBtn.addEventListener("mousedown", arm, { signal });

  dom.addEventListener(
    "dragstart",
    () => {
      if (dom.draggable) {
        dom.dataset.dragging = "true";
      }
    },
    { signal },
  );
  dom.addEventListener("dragend", disarm, { signal });

  return {
    stopEvent(event: Event): boolean {
      if (event.type === "dragstart") {
        return !dom.draggable;
      }
      if (
        event.type === "dragover" ||
        event.type === "dragenter" ||
        event.type === "dragleave" ||
        event.type === "drop" ||
        event.type === "dragend"
      ) {
        if (
          typeof DragEvent !== "undefined" &&
          event instanceof DragEvent &&
          event.dataTransfer?.types.includes("application/x-riso-adornment")
        ) {
          return true;
        }
        return false;
      }
      return true;
    },
    destroy() {
      disarm();
      ac.abort();
      handleBtn.remove();
    },
  };
}

const RawHtmlNode = Node.create({
  name: "rawHtml",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      raw: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-prose-html="true"]',
        getAttrs: (el) => ({
          raw: (el as HTMLElement).dataset.raw ?? el.textContent ?? "",
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const raw = String(HTMLAttributes.raw ?? "");
    return [
      "div",
      {
        "data-prose-html": "true",
        "data-raw": raw,
        class: "prose-raw-html",
      },
      raw,
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let currentNode = node;
      const dom = document.createElement("div");
      dom.className = "prose-raw-html";
      dom.dataset.proseHtml = "true";
      const drag = attachBlockDragHandle(dom, editor, getPos);
      const contentHost = document.createElement("div");
      contentHost.className = "prose-node-content";
      dom.appendChild(contentHost);
      const root = createRoot(contentHost);

      const updateRaw = (nextRaw: string) => {
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
          raw: nextRaw,
        });
        editor.view.dispatch(tr);
      };

      const render = () => {
        const raw = String(currentNode.attrs.raw ?? "");
        dom.dataset.raw = raw;
        root.render(
          createElement(RawHtmlNodeView, {
            raw,
            onChangeRaw: updateRaw,
          }),
        );
        root.flush();
      };

      render();

      return {
        dom,
        stopEvent: drag.stopEvent,
        ignoreMutation: () => true,
        update(updatedNode) {
          if (updatedNode.type.name !== "rawHtml") return false;
          currentNode = updatedNode;
          render();
          return true;
        },
        destroy() {
          root.dispose();
          drag.destroy();
        },
      };
    };
  },
});

export interface ProseComponentRendererContext {
  name: string;
  props: Record<string, string>;
  siteId: string;
  updateProps(nextProps: Record<string, string>): void;
  deleteNode(): void;
  pickAsset?(onPick: (url: string, name: string) => void): void;
}

export type ProseComponentRenderer = (
  dom: HTMLElement,
  ctx: ProseComponentRendererContext,
) => (() => void) | void;

function createGardenComponentNode(nodeOptions: {
  siteId: string;
  componentRenderers?: Record<string, ProseComponentRenderer>;
  showYamlToggle?: boolean;
  onPickAsset?: (callback: (url: string, name: string) => void) => void;
}) {
  return Node.create({
    name: "gardenComponent",
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,

    addAttributes() {
      return {
        name: { default: "Component" },
        props: { default: {} },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'div[data-prose-component="true"]',
          getAttrs: (el) => {
            const div = el as HTMLElement;
            let props: Record<string, string> = {};
            try {
              props = JSON.parse(div.dataset.props ?? "{}") as Record<
                string,
                string
              >;
            } catch {
              props = {};
            }
            return {
              name: div.dataset.name ?? "Component",
              props,
            };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const name = String(HTMLAttributes.name ?? "Component");
      const props = (HTMLAttributes.props as Record<string, string>) ?? {};
      return [
        "div",
        {
          "data-prose-component": "true",
          "data-name": name,
          "data-props": JSON.stringify(props),
          class:
            name === "Project"
              ? "prose-component prose-component-project"
              : "prose-component",
        },
        name,
      ];
    },

    addNodeView() {
      return ({ node, editor, getPos }) => {
        let currentNode = node;
        let builtInRoot: VirtualRoot | null = null;
        let builtInHost: HTMLElement | null = null;
        let customDispose: (() => void) | null = null;
        let activeCustomName: string | null = null;
        const dom = document.createElement("div");
        const drag = attachBlockDragHandle(dom, editor, getPos);

        const clearNonHandleChildren = () => {
          for (const child of Array.from(dom.childNodes)) {
            if (
              child instanceof HTMLElement &&
              child.dataset.dragHandle === "true"
            ) {
              continue;
            }
            child.remove();
          }
        };

        const updateAttrs = (
          nextName: string,
          nextProps: Record<string, string>,
        ) => {
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
            name: nextName,
            props: nextProps,
          });
          editor.view.dispatch(tr);
        };

        const deleteSelf = () => {
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const tr = editor.state.tr.delete(pos, pos + currentNode.nodeSize);
          editor.view.dispatch(tr);
        };

        const render = () => {
          const name = String(currentNode.attrs.name ?? "Component");
          const props = {
            ...(currentNode.attrs.props as Record<string, string> | undefined),
          };
          dom.dataset.proseComponent = "true";
          dom.dataset.name = name;
          dom.dataset.props = JSON.stringify(props);

          const customRenderer = nodeOptions.componentRenderers?.[name];
          if (customRenderer) {
            if (builtInRoot) {
              builtInRoot.dispose();
              builtInRoot = null;
              builtInHost?.remove();
              builtInHost = null;
              clearNonHandleChildren();
            }
            if (activeCustomName !== null && activeCustomName !== name) {
              customDispose?.();
              customDispose = null;
              clearNonHandleChildren();
            }
            activeCustomName = name;
            dom.className = `prose-component prose-component-custom prose-component-${name.toLowerCase()}`;
            const cleanup = customRenderer(dom, {
              name,
              props,
              siteId: nodeOptions.siteId,
              updateProps: (nextProps) => updateAttrs(name, nextProps),
              deleteNode: deleteSelf,
              pickAsset: nodeOptions.onPickAsset,
            });
            if (typeof cleanup === "function") {
              customDispose = cleanup;
            }
            return;
          }

          if (activeCustomName !== null) {
            customDispose?.();
            customDispose = null;
            activeCustomName = null;
            clearNonHandleChildren();
          }

          dom.className =
            name === "Project"
              ? "prose-component prose-component-project"
              : "prose-component";

          if (!builtInRoot) {
            clearNonHandleChildren();
            builtInHost = document.createElement("div");
            builtInHost.className = "prose-node-content";
            dom.appendChild(builtInHost);
            builtInRoot = createRoot(builtInHost);
          }

          builtInRoot.render(
            createElement(GardenComponentNodeView, {
              name,
              props,
              siteId: nodeOptions.siteId,
              showYamlToggle: nodeOptions.showYamlToggle !== false,
              onUpdateAttrs: updateAttrs,
            }),
          );
          builtInRoot.flush();
        };

        render();

        return {
          dom,
          stopEvent: drag.stopEvent,
          ignoreMutation: () => true,
          update(updatedNode) {
            if (updatedNode.type.name !== "gardenComponent") return false;
            currentNode = updatedNode;
            render();
            return true;
          },
          destroy() {
            customDispose?.();
            customDispose = null;
            builtInRoot?.dispose();
            builtInRoot = null;
            builtInHost?.remove();
            builtInHost = null;
            drag.destroy();
          },
        };
      };
    },
  });
}

function createMediaEmbedNode(siteId: string) {
  return Node.create({
    name: "mediaEmbed",
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,

    addAttributes() {
      return {
        filename: { default: "" },
        size: { default: "" },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'figure[data-prose-media="true"]',
          getAttrs: (el) => {
            const fig = el as HTMLElement;
            return {
              filename: fig.dataset.filename ?? "",
              size: fig.dataset.size ?? "",
            };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        "figure",
        {
          "data-prose-media": "true",
          "data-filename": HTMLAttributes.filename,
          "data-size": HTMLAttributes.size,
          class: "prose-media",
        },
        String(HTMLAttributes.filename ?? ""),
      ];
    },

    addNodeView() {
      return ({ node, editor, getPos }) => {
        let currentNode = node;
        const dom = document.createElement("figure");
        dom.className = "prose-media";
        dom.dataset.proseMedia = "true";
        const drag = attachBlockDragHandle(dom, editor, getPos);
        const contentHost = document.createElement("div");
        contentHost.className = "prose-node-content";
        dom.appendChild(contentHost);
        const root = createRoot(contentHost);

        const commitSize = (nextSize: string) => {
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
            filename: currentNode.attrs.filename,
            size: nextSize,
          });
          editor.view.dispatch(tr);
        };

        const render = () => {
          const filename = String(currentNode.attrs.filename ?? "");
          const sizeSpec = String(currentNode.attrs.size ?? "");
          dom.dataset.filename = filename;
          dom.dataset.size = sizeSpec;
          root.render(
            createElement(MediaEmbedNodeView, {
              filename,
              sizeSpec,
              siteId,
              onCommitSize: commitSize,
            }),
          );
          root.flush();
        };

        render();

        return {
          dom,
          stopEvent: drag.stopEvent,
          ignoreMutation: () => true,
          update(updatedNode) {
            if (updatedNode.type.name !== "mediaEmbed") return false;
            currentNode = updatedNode;
            render();
            return true;
          },
          destroy() {
            root.dispose();
            drag.destroy();
          },
        };
      };
    },
  });
}

export interface ProseEditorHandle {
  editor: Editor;
  getMarkdown(): string;
  setMarkdown(markdown: string): void;
  toggleBold(): void;
  toggleItalic(): void;
  toggleHeading(level?: 1 | 2 | 3): void;
  toggleCode(): void;
  insertLink(url: string, label?: string): void;
  insertWikilink(target: string, label?: string): void;
  insertMedia(filename: string, size?: string): void;
  insertComponent(name: string, props?: Record<string, string>): void;
  setTextStyle(style: {
    color?: string;
    fontSize?: string;
    fontFamily?: string;
  }): void;
  clearTextStyle(): void;
  destroy(): void;
}

export interface ProseCollaborationOptions {
  fragment: Y.XmlFragment;
  awareness: Awareness;
}

function buildRemoteCursor(user: { name?: string; color?: string }) {
  const cursor = document.createElement("span");
  cursor.className = "ProseMirror-yjs-cursor";
  cursor.style.borderColor = user.color || "#2f6fed";
  const label = document.createElement("span");
  label.className = "ProseMirror-yjs-cursor-label";
  label.style.backgroundColor = user.color || "#2f6fed";
  label.textContent = user.name || "peer";
  cursor.appendChild(label);
  return cursor;
}

function createOrbitYjsExtension(collab: ProseCollaborationOptions) {
  return Extension.create({
    name: "orbitYjs",
    addProseMirrorPlugins() {
      return [
        ySyncPlugin(collab.fragment),
        yCursorPlugin(collab.awareness, { cursorBuilder: buildRemoteCursor }),
        yUndoPlugin(),
      ];
    },
  });
}

/**
 * Mounts the canonical @harrhy/prose TipTap 3 editor into `parent`,
 * replacing any identical SSR `.ProseMirror` DOM seamlessly in a single frame.
 */
export function mountProseEditor(options: {
  parent: HTMLElement;
  initialMarkdown: string;
  siteId?: string;
  placeholder?: string;
  showYamlToggle?: boolean;
  componentRenderers?: Record<string, ProseComponentRenderer>;
  collaboration?: ProseCollaborationOptions;
  onPickAsset?: (callback: (url: string, name: string) => void) => void;
  onWikilinkClick?: (target: string, label: string) => void;
  onChange: (markdown: string) => void;
  onSave?: () => void;
}): ProseEditorHandle {
  const siteId = options.siteId ?? "jack";
  const initialHtml =
    markdownToProseHtml(options.initialMarkdown, siteId) || "<p></p>";
  const hydrateFromYjs =
    Boolean(options.collaboration) &&
    options.collaboration!.fragment.length > 0;

  // Clear SSR placeholder synchronously right as TipTap mounts so there's zero empty frame
  const mountEl = document.createElement("div");
  mountEl.style.minHeight = "100%";

  const extensions = [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      dropcursor: { color: "#2563c7", width: 2 },
      link: {
        openOnClick: false,
        isAllowedUri: (url) => sanitizeProseLinkHref(url) !== null,
      },
      ...(options.collaboration ? { undoRedo: false } : {}),
    }),
    Placeholder.configure({
      placeholder: options.placeholder ?? "Start writing…",
    }),
    StyledTextMark,
    createWikilinkNode(siteId),
    RawHtmlNode,
    createGardenComponentNode({
      siteId,
      componentRenderers: options.componentRenderers,
      showYamlToggle: options.showYamlToggle,
      onPickAsset: options.onPickAsset,
    }),
    createMediaEmbedNode(siteId),
    ...(options.collaboration
      ? [createOrbitYjsExtension(options.collaboration)]
      : []),
  ];

  const editor = new Editor({
    element: mountEl,
    content: options.collaboration ? undefined : initialHtml,
    extensions,
    editorProps: {
      handleKeyDown(_view, event) {
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          options.onSave?.();
          return true;
        }
        return false;
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const link = target?.closest<HTMLAnchorElement>(
          'a[data-prose-wikilink="true"]',
        );
        if (link) {
          event.preventDefault();
          if (options.onWikilinkClick) {
            options.onWikilinkClick(
              link.dataset.target || link.textContent || "",
              link.dataset.label || link.textContent || "",
            );
            return true;
          }
          const safeHref = sanitizeProseLinkHref(
            link.getAttribute("href") ?? "",
          );
          if (safeHref && safeHref !== "#") {
            window.location.href = safeHref;
            return true;
          }
        }
        return false;
      },
    },
    onUpdate({ editor: ed }) {
      options.onChange(proseJsonToMarkdown(ed.getJSON() as ProseJsonNode));
    },
  });

  // Swap SSR `.ProseMirror` with live TipTap `.ProseMirror` in a single atomic DOM call
  options.parent.replaceChildren(...Array.from(mountEl.childNodes));

  if (options.collaboration && !hydrateFromYjs) {
    editor.commands.setContent(initialHtml, { emitUpdate: false });
  }

  return {
    editor,
    getMarkdown() {
      return proseJsonToMarkdown(editor.getJSON() as ProseJsonNode);
    },
    toggleBold() {
      editor.chain().focus().toggleBold().run();
    },
    toggleItalic() {
      editor.chain().focus().toggleItalic().run();
    },
    toggleHeading(level = 2) {
      editor.chain().focus().toggleHeading({ level }).run();
    },
    toggleCode() {
      editor.chain().focus().toggleCode().run();
    },
    insertLink(url: string, label?: string) {
      const safeHref = sanitizeProseLinkHref(url);
      if (!safeHref) return;
      if (editor.state.selection.empty) {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "text",
            text: label || safeHref,
            marks: [{ type: "link", attrs: { href: safeHref } }],
          })
          .run();
      } else {
        editor.chain().focus().setLink({ href: safeHref }).run();
      }
    },
    insertWikilink(target: string, label?: string) {
      const route = slugifyWikilinkTarget(target) || "home";
      editor
        .chain()
        .focus()
        .insertContent({
          type: "wikilink",
          attrs: {
            target,
            label: label || target,
            href: `/${encodeURIComponent(siteId)}/edit/${route}`,
          },
        })
        .run();
    },
    insertMedia(filename: string, size = "") {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "mediaEmbed",
          attrs: { filename, size },
        })
        .run();
    },
    insertComponent(name: string, props: Record<string, string> = {}) {
      const { selection } = editor.state;
      const insertPos = selection.empty
        ? selection.to
        : Math.min(selection.to, editor.state.doc.content.size);
      editor
        .chain()
        .focus()
        .insertContentAt(insertPos, [
          {
            type: "gardenComponent",
            attrs: { name, props },
          },
          { type: "paragraph" },
        ])
        .run();
    },
    setTextStyle(style) {
      const existing =
        (editor.getAttributes("styledText") as { style?: string }).style ?? "";
      const map = new Map<string, string>();
      for (const decl of existing.split(";")) {
        const idx = decl.indexOf(":");
        if (idx < 0) continue;
        const k = decl.slice(0, idx).trim().toLowerCase();
        const v = decl.slice(idx + 1).trim();
        if (k && v) map.set(k, v);
      }
      if (style.color !== undefined) {
        if (style.color) map.set("color", style.color);
        else map.delete("color");
      }
      if (style.fontSize !== undefined) {
        if (style.fontSize) map.set("font-size", style.fontSize);
        else map.delete("font-size");
      }
      if (style.fontFamily !== undefined) {
        if (style.fontFamily) map.set("font-family", style.fontFamily);
        else map.delete("font-family");
      }
      const next = sanitizeInlineStyle(
        [...map.entries()].map(([k, v]) => `${k}:${v}`).join(";"),
      );
      if (next) {
        editor.chain().focus().setMark("styledText", { style: next }).run();
      } else {
        editor.chain().focus().unsetMark("styledText").run();
      }
    },
    clearTextStyle() {
      editor.chain().focus().unsetMark("styledText").run();
    },
    setMarkdown(markdown: string) {
      const html = markdownToProseHtml(markdown, siteId) || "<p></p>";
      editor.commands.setContent(html, { emitUpdate: false });
    },
    destroy() {
      editor.destroy();
    },
  };
}
