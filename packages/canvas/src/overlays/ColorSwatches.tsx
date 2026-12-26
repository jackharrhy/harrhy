import { on, type Handle } from "remix/component";
import { JSON_CANVAS_PRESET_COLORS } from "../json-canvas.ts";

export function ColorSwatches(
  handle: Handle<{
    activeColor: string | undefined;
    onSelect: (color: string | undefined) => void;
  }>,
) {
  return () => {
    const { activeColor, onSelect } = handle.props;
    return (
      <div class="hb-inspector-field">
        <span class="hb-inspector-label">Color</span>
        <div class="hb-inspector-swatches">
          <button
            type="button"
            class="hb-swatch"
            title="Default color"
            style="background:#e7e4df"
            data-active={!activeColor ? "1" : undefined}
            mix={on("click", () => onSelect(undefined))}
          />
          {Object.entries(JSON_CANVAS_PRESET_COLORS).map(([key, hex]) => (
            <button
              key={key}
              type="button"
              class="hb-swatch"
              title={`Color ${key}`}
              style={`background:${hex}`}
              data-active={activeColor === key ? "1" : undefined}
              mix={on("click", () => onSelect(key))}
            />
          ))}
        </div>
      </div>
    );
  };
}
