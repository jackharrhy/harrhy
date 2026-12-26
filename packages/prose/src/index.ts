import { Editor, Extension, Mark, Node, mergeAttributes } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { yCursorPlugin, ySyncPlugin, yUndoPlugin } from "y-prosemirror";
import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import {
  encodeProseAssetSrc,
  isVideoFilename,
  markdownToProseHtml,
  parseComponentFence,
  parseMediaSize,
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

const RawHtmlNode = Node.create({
  name: "rawHtml",
  group: "block",
  atom: true,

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
      let editing = false;
      const dom = document.createElement("div");
      dom.className = "prose-raw-html";
      dom.dataset.proseHtml = "true";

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
        dom.replaceChildren();

        const preview = document.createElement("pre");
        preview.className = "prose-raw-html-preview";
        const code = document.createElement("code");
        code.textContent = raw;
        preview.appendChild(code);
        dom.appendChild(preview);

        const bar = document.createElement("div");
        bar.className = "prose-raw-html-bar";
        const badge = document.createElement("span");
        badge.className = "prose-pill";
        badge.textContent = "HTML";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "prose-mini-btn";
        btn.textContent = editing ? "Done" : "Edit HTML";
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          editing = !editing;
          render();
        });
        bar.appendChild(badge);
        bar.appendChild(btn);
        dom.appendChild(bar);

        if (editing) {
          const ta = document.createElement("textarea");
          ta.className = "prose-raw-html-input";
          ta.rows = Math.max(3, raw.split("\n").length + 1);
          ta.value = raw;
          ta.addEventListener("change", () => updateRaw(ta.value));
          dom.appendChild(ta);
        }
      };

      render();

      return {
        dom,
        stopEvent: () => true,
        update(updatedNode) {
          if (updatedNode.type.name !== "rawHtml") return false;
          currentNode = updatedNode;
          render();
          return true;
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
) => void;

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
        let editingYaml = false;
        const dom = document.createElement("div");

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
          dom.replaceChildren();

          const customRenderer = nodeOptions.componentRenderers?.[name];
          if (customRenderer) {
            dom.className = `prose-component prose-component-custom prose-component-${name.toLowerCase()}`;
            customRenderer(dom, {
              name,
              props,
              siteId: nodeOptions.siteId,
              updateProps: (nextProps) => updateAttrs(name, nextProps),
              deleteNode: deleteSelf,
              pickAsset: nodeOptions.onPickAsset,
            });
            return;
          }

          dom.className =
            name === "Project"
              ? "prose-component prose-component-project"
              : "prose-component";

          if (name === "Project") {
            if (props.image) {
              const img = document.createElement("img");
              img.className = "prose-project-thumb";
              img.src = encodeProseAssetSrc(props.image, nodeOptions.siteId);
              img.alt = "";
              dom.appendChild(img);
            }
            const meta = document.createElement("div");
            meta.className = "prose-project-meta";

            const head = document.createElement("div");
            head.className = "prose-project-head";
            const pill = document.createElement("span");
            pill.className = "prose-pill";
            pill.textContent = "Project";
            const strong = document.createElement("strong");
            strong.textContent = props.name || "Untitled project";
            head.appendChild(pill);
            head.appendChild(strong);
            meta.appendChild(head);

            if (props.description) {
              const desc = document.createElement("div");
              desc.className = "prose-project-desc";
              desc.textContent = props.description;
              meta.appendChild(desc);
            }

            const foot = document.createElement("div");
            foot.className = "prose-project-foot";
            foot.textContent = [props.date, props.link]
              .filter(Boolean)
              .join(" · ");
            meta.appendChild(foot);
            dom.appendChild(meta);
          } else {
            const pill = document.createElement("span");
            pill.className = "prose-pill";
            pill.textContent = name;
            dom.appendChild(pill);

            if (name === "Feed" || name === "FeedTree") {
              const srcSelect = document.createElement("select");
              srcSelect.className = "prose-inline-select";
              for (const opt of ["devblog", "linkblog", "posts"]) {
                const o = document.createElement("option");
                o.value = opt;
                o.textContent = opt;
                o.selected = (props.source ?? "linkblog") === opt;
                srcSelect.appendChild(o);
              }
              srcSelect.addEventListener("change", () => {
                props.source = srcSelect.value;
                updateAttrs(name, props);
              });
              dom.appendChild(srcSelect);

              if (name === "Feed") {
                const lbl = document.createElement("span");
                lbl.className = "prose-component-summary";
                lbl.style.flex = "0";
                lbl.textContent = "limit";
                const limInput = document.createElement("input");
                limInput.type = "number";
                limInput.min = "1";
                limInput.max = "50";
                limInput.className = "prose-num";
                limInput.value = props.limit ?? "5";
                limInput.addEventListener("change", () => {
                  props.limit = limInput.value || "5";
                  updateAttrs(name, props);
                });
                dom.appendChild(lbl);
                dom.appendChild(limInput);
              }
              const spacer = document.createElement("span");
              spacer.className = "prose-component-summary";
              dom.appendChild(spacer);
            } else {
              const summary = document.createElement("span");
              summary.className = "prose-component-summary";
              summary.textContent =
                name === "Mug"
                  ? "3D spinning tea mug"
                  : name === "NowPlaying"
                    ? "Last.fm currently playing track"
                    : name === "Letterbird"
                      ? "Contact form embed"
                      : Object.entries(props)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(" · ");
              dom.appendChild(summary);
            }
          }

          if (nodeOptions.showYamlToggle !== false) {
            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "prose-mini-btn";
            toggleBtn.textContent = editingYaml
              ? "Done"
              : name === "Project"
                ? "Edit"
                : "YAML";
            toggleBtn.addEventListener("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              editingYaml = !editingYaml;
              render();
            });
            dom.appendChild(toggleBtn);

            if (editingYaml) {
              const editBox = document.createElement("div");
              editBox.className = "prose-component-editor";
              const ta = document.createElement("textarea");
              ta.rows = Math.max(3, Object.keys(props).length + 2);
              ta.value = [
                name,
                ...Object.entries(props).map(([k, v]) => `${k}: ${v}`),
              ].join("\n");
              ta.addEventListener("change", () => {
                const parsed = parseComponentFence(ta.value.split("\n"));
                updateAttrs(parsed.name, parsed.props);
              });
              editBox.appendChild(ta);
              dom.appendChild(editBox);
            }
          }
        };

        render();

        return {
          dom,
          stopEvent: () => true,
          update(updatedNode) {
            if (updatedNode.type.name !== "gardenComponent") return false;
            currentNode = updatedNode;
            render();
            return true;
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
        let locked = true;
        let aspectRatio = 1.5;
        const dom = document.createElement("figure");
        dom.className = "prose-media";
        dom.dataset.proseMedia = "true";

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
          const { width, height } = parseMediaSize(sizeSpec || undefined);
          const src = encodeProseAssetSrc(filename, siteId);
          dom.replaceChildren();

          const stage = document.createElement("div");
          stage.className = "prose-media-stage";

          let mediaEl: HTMLImageElement | HTMLVideoElement;
          if (isVideoFilename(filename)) {
            const vid = document.createElement("video");
            vid.src = src;
            vid.controls = true;
            vid.playsInline = true;
            vid.preload = "metadata";
            vid.addEventListener("loadedmetadata", () => {
              if (vid.videoWidth && vid.videoHeight) {
                aspectRatio = vid.videoWidth / vid.videoHeight;
              }
            });
            mediaEl = vid;
          } else {
            const img = document.createElement("img");
            img.src = src;
            img.alt = filename;
            img.loading = "lazy";
            img.addEventListener("load", () => {
              if (img.naturalWidth && img.naturalHeight) {
                aspectRatio = img.naturalWidth / img.naturalHeight;
              }
            });
            mediaEl = img;
          }
          mediaEl.className = "prose-media-el";
          if (width) mediaEl.style.width = `${width}px`;
          if (height) mediaEl.style.height = `${height}px`;
          stage.appendChild(mediaEl);

          const handle = document.createElement("div");
          handle.className = "prose-resize-handle";
          handle.title = "Drag to resize";
          handle.addEventListener("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const startX = ev.clientX;
            const startW =
              mediaEl.getBoundingClientRect().width || width || 320;
            const onMove = (moveEv: PointerEvent) => {
              const nextW = Math.max(
                80,
                Math.min(900, Math.round(startW + (moveEv.clientX - startX))),
              );
              mediaEl.style.width = `${nextW}px`;
              if (!locked && height) {
                mediaEl.style.height = `${height}px`;
              } else {
                mediaEl.style.height = "";
              }
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              const finalW = Math.max(
                80,
                Math.round(mediaEl.getBoundingClientRect().width),
              );
              commitSize(
                locked
                  ? String(finalW)
                  : `${finalW}x${Math.round(finalW / aspectRatio)}`,
              );
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });
          stage.appendChild(handle);
          dom.appendChild(stage);

          const controls = document.createElement("div");
          controls.className = "prose-media-controls";

          const slider = document.createElement("input");
          slider.type = "range";
          slider.min = "80";
          slider.max = "760";
          slider.step = "10";
          slider.value = String(width ?? 360);
          slider.style.width = "92px";
          slider.addEventListener("change", () => {
            commitSize(slider.value);
          });
          controls.appendChild(slider);

          const wInput = document.createElement("input");
          wInput.type = "number";
          wInput.className = "prose-num";
          wInput.placeholder = "auto";
          wInput.value = width ? String(width) : "";
          wInput.addEventListener("change", () => {
            const w = Number(wInput.value);
            if (!w) commitSize("");
            else
              commitSize(
                locked || !hInput.value ? String(w) : `${w}x${hInput.value}`,
              );
          });
          controls.appendChild(wInput);

          const xSpan = document.createElement("span");
          xSpan.textContent = "×";
          controls.appendChild(xSpan);

          const hInput = document.createElement("input");
          hInput.type = "number";
          hInput.className = "prose-num";
          hInput.placeholder = "auto";
          hInput.value = height ? String(height) : "";
          hInput.disabled = locked;
          hInput.addEventListener("change", () => {
            const w =
              Number(wInput.value) ||
              Math.round(mediaEl.getBoundingClientRect().width) ||
              320;
            const h = Number(hInput.value);
            commitSize(h ? `${w}x${h}` : String(w));
          });
          controls.appendChild(hInput);

          const lockLabel = document.createElement("label");
          lockLabel.style.display = "inline-flex";
          lockLabel.style.alignItems = "center";
          lockLabel.style.gap = "0.2rem";
          const lockCb = document.createElement("input");
          lockCb.type = "checkbox";
          lockCb.checked = locked;
          lockCb.addEventListener("change", () => {
            locked = lockCb.checked;
            hInput.disabled = locked;
          });
          lockLabel.appendChild(lockCb);
          lockLabel.appendChild(document.createTextNode("Lock"));
          controls.appendChild(lockLabel);

          const resetBtn = document.createElement("button");
          resetBtn.type = "button";
          resetBtn.className = "prose-mini-btn";
          resetBtn.textContent = "Reset";
          resetBtn.addEventListener("click", () => commitSize(""));
          controls.appendChild(resetBtn);

          const cap = document.createElement("span");
          cap.className = "prose-media-caption";
          cap.textContent = filename;
          controls.appendChild(cap);

          dom.appendChild(controls);
        };

        render();

        return {
          dom,
          stopEvent: () => true,
          update(updatedNode) {
            if (updatedNode.type.name !== "mediaEmbed") return false;
            currentNode = updatedNode;
            render();
            return true;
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
