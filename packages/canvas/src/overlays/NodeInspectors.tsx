import { on, ref, type Handle } from "remix/component";
import { isImageFilePath } from "../canvas.tsx";
import type {
  JsonCanvasGroupNode,
  JsonCanvasNode,
  JsonCanvasTextNode,
} from "../json-canvas.ts";
import { ColorSwatches } from "./ColorSwatches.tsx";

export function FileNodeInspector(
  handle: Handle<{
    node: Extract<JsonCanvasNode, { type: "file" }>;
    onDelete: (id: string) => void;
  }>,
) {
  let origDimensions = "—";
  let imageBroken = false;

  return () => {
    const { node, onDelete } = handle.props;
    const isImage = isImageFilePath(node.file);
    const filename = node.file.split("/").pop() ?? node.file;
    return (
      <>
        {isImage && !imageBroken ? (
          <img
            class="hb-inspector-preview"
            src={node.file}
            alt={filename}
            decoding="async"
            mix={[
              on("load", (e) => {
                const img = e.currentTarget as HTMLImageElement;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  origDimensions = `${img.naturalWidth} × ${img.naturalHeight} px`;
                  handle.update();
                }
              }),
              on("error", () => {
                imageBroken = true;
                handle.update();
              }),
            ]}
          />
        ) : null}
        <a
          class="hb-inspector-open"
          href={node.file}
          target="_blank"
          rel="noopener noreferrer"
        >
          {isImage ? "Open original ↗" : "Open file ↗"}
        </a>
        {isImage ? <h3 class="hb-inspector-title">{filename}</h3> : null}
        {isImage ? (
          <div class="hb-inspector-props">
            <div class="hb-inspector-row">
              <span>Original size</span>
              <strong>{origDimensions}</strong>
            </div>
            <div class="hb-inspector-row">
              <span>Board size</span>
              <strong data-board-inspector-size="1">
                {`${Math.round(node.width)} × ${Math.round(node.height)} px`}
              </strong>
            </div>
          </div>
        ) : null}
        <button
          type="button"
          class="hb-inspector-danger"
          mix={on("click", () => onDelete(node.id))}
        >
          Remove image
        </button>
      </>
    );
  };
}

export function TextNodeInspector(
  handle: Handle<{
    node: JsonCanvasTextNode;
    focusToken: number;
    onUpdate: (next: JsonCanvasTextNode, commit: boolean) => void;
    onDelete: (id: string) => void;
  }>,
) {
  let lastFocusedToken = 0;

  return () => {
    const { node, focusToken, onUpdate, onDelete } = handle.props;
    const shouldFocus = focusToken > 0 && focusToken !== lastFocusedToken;
    if (shouldFocus) lastFocusedToken = focusToken;

    return (
      <>
        <textarea
          key={`note-editor-${node.id}-${focusToken}`}
          class="hb-inspector-textarea"
          value={node.text}
          placeholder="Write a note…"
          mix={[
            ...(shouldFocus
              ? [
                  ref((el: Element) => {
                    const ta = el as HTMLTextAreaElement;
                    queueMicrotask(() => {
                      ta.focus();
                      const len = ta.value.length;
                      ta.setSelectionRange(len, len);
                    });
                  }),
                ]
              : []),
            on("input", (e) => {
              const cur = handle.props.node;
              onUpdate(
                {
                  ...cur,
                  text: (e.currentTarget as HTMLTextAreaElement).value,
                },
                false,
              );
            }),
            on("blur", () => {
              onUpdate(handle.props.node, true);
            }),
          ]}
        />
        <ColorSwatches
          activeColor={node.color}
          onSelect={(color) => {
            const next = { ...handle.props.node };
            if (color) next.color = color;
            else delete next.color;
            onUpdate(next, true);
          }}
        />
        <button
          type="button"
          class="hb-inspector-danger"
          mix={on("click", () => onDelete(node.id))}
        >
          Remove note
        </button>
      </>
    );
  };
}

export function GroupNodeInspector(
  handle: Handle<{
    node: JsonCanvasGroupNode;
    focusToken: number;
    onUpdate: (next: JsonCanvasGroupNode, commit: boolean) => void;
    onDelete: (id: string) => void;
  }>,
) {
  let lastFocusedToken = 0;

  return () => {
    const { node, focusToken, onUpdate, onDelete } = handle.props;
    const shouldFocus = focusToken > 0 && focusToken !== lastFocusedToken;
    if (shouldFocus) lastFocusedToken = focusToken;

    return (
      <>
        <div class="hb-inspector-field">
          <label class="hb-inspector-label">Group label</label>
          <input
            key={`group-editor-${node.id}-${focusToken}`}
            type="text"
            class="hb-inspector-input"
            value={node.label ?? ""}
            placeholder="Group label…"
            mix={[
              ...(shouldFocus
                ? [
                    ref((el: Element) => {
                      const inp = el as HTMLInputElement;
                      queueMicrotask(() => {
                        inp.focus();
                        inp.select();
                      });
                    }),
                  ]
                : []),
              on("input", (e) => {
                const val = (e.currentTarget as HTMLInputElement).value;
                const next: JsonCanvasGroupNode = { ...handle.props.node };
                if (val) next.label = val;
                else delete next.label;
                onUpdate(next, false);
              }),
              on("keydown", (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }),
              on("blur", () => {
                onUpdate(handle.props.node, true);
              }),
            ]}
          />
        </div>
        <ColorSwatches
          activeColor={node.color}
          onSelect={(color) => {
            const next = { ...handle.props.node };
            if (color) next.color = color;
            else delete next.color;
            onUpdate(next, true);
          }}
        />
        <button
          type="button"
          class="hb-inspector-danger"
          mix={on("click", () => onDelete(node.id))}
        >
          Remove group
        </button>
      </>
    );
  };
}
