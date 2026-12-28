/** Secondary layer groups (St. John's streets, Metrobus, Towns & feed status) and shared LayerGroup wrapper. */
import { Checkbox } from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { on, type Handle, type RemixNode } from "remix/component";
import {
  PRIORITY_COLORS,
  STREET_AGES,
  STREET_PRIORITIES,
} from "../../shared/map-legends.ts";
import {
  busGlyph,
  credit,
  curveGlyph,
  flyButtonStyles,
  HEALTH_KEY,
  healthDot,
  healthKeyStyles,
  keyGrid,
  keyItem,
  layerGroupStyles,
  legendListStyles,
  moreLayersStyles,
  rowStyles,
} from "../../views/plow/glyphs.tsx";
import { growStyles, mutedStyles } from "../../views/plow/styles.ts";
import type { LayerGroupKey, PlowStore } from "./store.ts";
import type { StreetsColour } from "./streets.tsx";

export function LayerGroup(
  handle: Handle<{
    store: PlowStore;
    groupKey: LayerGroupKey;
    title: string;
    id?: string;
    hidden?: boolean;
    children: RemixNode;
  }>,
) {
  return () => {
    const { store, groupKey, title, id, hidden, children } = handle.props;
    const badge = store.groupBadge(groupKey);
    return (
      <details
        id={id}
        data-layer-group={groupKey}
        open={store.groupOpen[groupKey]}
        hidden={hidden}
        mix={[
          layerGroupStyles,
          on("toggle", (event) => {
            store.setGroupOpen(groupKey, event.currentTarget.open);
          }),
        ]}
      >
        <summary>
          {title} <small data-layer-count>{badge ?? ""}</small>
        </summary>
        <div>{children}</div>
      </details>
    );
  };
}

export function PlowMoreLayers(handle: Handle<{ store: PlowStore }>) {
  return () => {
    const { store } = handle.props;
    const byAge = store.streetsColour !== "priority";

    return (
      <>
        <div mix={[moreLayersStyles]}>More layers</div>

        <LayerGroup
          store={store}
          groupKey="streets"
          title="St. John's streets"
          id="plow-streets-legend"
        >
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox
              id="plow-streets-toggle"
              checked={store.streetsEnabled}
              mix={on("change", (event) => {
                store.setStreetsEnabled(event.currentTarget.checked);
              })}
            />
            <span>Streets</span>
          </label>
          {store.streetsEnabled ? (
            <div
              style={{ display: "contents" }}
              mix={on("change", (event) => {
                if (event.target instanceof HTMLSelectElement) {
                  store.setStreetsColour(event.target.value as StreetsColour);
                }
              })}
            >
              <select
                id="plow-streets-colour"
                aria-label="Colour streets by"
                value={store.streetsColour}
              >
                <option value="age" selected={byAge}>
                  Time since a plow passed
                </option>
                <option value="priority" selected={!byAge}>
                  Clearing priority
                </option>
              </select>
            </div>
          ) : null}
          {store.streetsEnabled && byAge ? (
            <div id="plow-streets-age-key">
              {keyGrid(
                STREET_AGES.map((a) =>
                  keyItem(
                    curveGlyph({
                      color: a.color,
                      width: "3",
                      opacity: "0.9",
                    }),
                    a.label,
                  ),
                ),
              )}
            </div>
          ) : null}
          {store.streetsEnabled && !byAge ? (
            <div id="plow-streets-priority-key">
              {keyGrid(
                STREET_PRIORITIES.map((p, i) =>
                  keyItem(
                    curveGlyph({
                      color: PRIORITY_COLORS[i]!,
                      width: "3",
                      opacity: "0.9",
                    }),
                    `${p.label}: ${p.detail.toLowerCase()}`,
                  ),
                ),
              )}
            </div>
          ) : null}
          {store.removalHasNotices ? (
            <div id="plow-removal-legend" mix={[legendListStyles]}>
              <label mix={[checkboxLabelStyles, rowStyles]}>
                <Checkbox
                  id="plow-removal-toggle"
                  checked={store.removalEnabled}
                  mix={on("change", (event) => {
                    store.setRemovalEnabled(event.currentTarget.checked);
                  })}
                />
                <span>Snow removal: move your car</span>
              </label>
              {store.removalWhenText ? (
                <p mix={[mutedStyles]}>{store.removalWhenText}</p>
              ) : null}
            </div>
          ) : null}
          {credit(
            "City of St. John's. Plow passes are worked out from the city's plow GPS.",
          )}
        </LayerGroup>

        <LayerGroup
          store={store}
          groupKey="transit"
          title="Metrobus"
          id="plow-transit-legend"
        >
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox
              id="plow-transit-toggle"
              checked={store.transitEnabled}
              mix={on("change", (event) => {
                store.setTransitEnabled(event.currentTarget.checked);
              })}
            />
            <span>Buses and routes</span>
          </label>
          {store.transitEnabled && store.transitSummaryText ? (
            <p mix={[mutedStyles]}>{store.transitSummaryText}</p>
          ) : null}
          {keyGrid([
            keyItem(busGlyph(false), "Bus, route colour"),
            keyItem(busGlyph(true), "5+ minutes late"),
          ])}
          {credit("Metrobus Transit")}
        </LayerGroup>

        <LayerGroup store={store} groupKey="towns" title="Towns & feed status">
          <div mix={[legendListStyles]}>
            {store.sources.map((s) => (
              <label key={s.id} mix={[checkboxLabelStyles, rowStyles]}>
                <Checkbox
                  name="source"
                  value={s.id}
                  checked={store.enabledSources.has(s.id)}
                  mix={on("change", (event) => {
                    store.setSourceEnabled(s.id, event.currentTarget.checked);
                  })}
                />
                <span mix={[growStyles]}>{s.name}</span>
                <span
                  mix={[healthDot]}
                  data-health={s.health}
                  title={`Feed ${s.health}`}
                />
                <button
                  type="button"
                  aria-label={`Go to ${s.name}`}
                  mix={[
                    flyButtonStyles,
                    on("click", (event) => {
                      event.preventDefault();
                      store.flyToSource(s.id);
                    }),
                  ]}
                >
                  Go to
                </button>
              </label>
            ))}
          </div>
          <div mix={[healthKeyStyles]} aria-label="Feed status key">
            {HEALTH_KEY.map(([health, label]) => (
              <span key={health}>
                <span mix={[healthDot]} data-health={health} /> {label}
              </span>
            ))}
          </div>
        </LayerGroup>
      </>
    );
  };
}
