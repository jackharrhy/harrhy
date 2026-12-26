import { on, type Handle } from "remix/component";
import type { JsonCanvasEdge } from "../json-canvas.ts";
import { ColorSwatches } from "./ColorSwatches.tsx";

export function EdgeInspector(
  handle: Handle<{
    edge: JsonCanvasEdge;
    onUpdate: (next: JsonCanvasEdge, commit: boolean) => void;
    onDelete: (id: string) => void;
  }>,
) {
  return () => {
    const { edge, onUpdate, onDelete } = handle.props;
    const isArrow = edge.toEnd !== "none";
    return (
      <>
        <div class="hb-inspector-field">
          <label class="hb-inspector-label">Label</label>
          <input
            type="text"
            class="hb-inspector-input"
            value={edge.label ?? ""}
            placeholder="Connection label…"
            mix={[
              on("input", (e) => {
                const raw = (e.currentTarget as HTMLInputElement).value;
                const next: JsonCanvasEdge = { ...handle.props.edge };
                if (raw.trim()) next.label = raw;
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
                onUpdate(handle.props.edge, true);
              }),
            ]}
          />
        </div>

        <button
          type="button"
          class="hb-inspector-btn"
          mix={on("click", () => {
            const cur = handle.props.edge;
            onUpdate(
              { ...cur, toEnd: cur.toEnd === "none" ? "arrow" : "none" },
              true,
            );
          })}
        >
          {isArrow ? "Direction: Arrow →" : "Direction: Plain line"}
        </button>

        <ColorSwatches
          activeColor={edge.color}
          onSelect={(color) => {
            const next: JsonCanvasEdge = { ...handle.props.edge };
            if (color) next.color = color;
            else delete next.color;
            onUpdate(next, true);
          }}
        />

        <button
          type="button"
          class="hb-inspector-danger"
          mix={on("click", () => onDelete(edge.id))}
        >
          Remove connection
        </button>
      </>
    );
  };
}
