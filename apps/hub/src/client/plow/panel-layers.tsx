/** Interactive Remix 3 primary layer controls (Vehicles, Weather, Power, Highways) + secondary layers. */
import { useStore } from "@harrhy/orbit/remix";
import { Checkbox } from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { on, type Handle } from "remix/component";
import { POWER_BACK, POWER_OUT } from "../../feeds/power.ts";
import { ALERT_TYPES, PRECIP_KEY, WIND_BANDS } from "../../feeds/weather.ts";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../../plow/roads.ts";
import {
  areaGlyph,
  arrowGlyph,
  cameraGlyph,
  credit,
  creditStyles,
  curveGlyph,
  depotGlyph,
  eventGlyph,
  keyGlyphStyles,
  keyGrid,
  keyGridStyles,
  keyItem,
  keyItemStyles,
  MARKER_OUTLINE,
  PLOW_BLUE,
  precipSwatchStyles,
  rowStyles,
  snowKeyStyles,
  toggleGridStyles,
} from "../../views/plow/glyphs.tsx";
import { mutedStyles, PLOW_TYPE_COLORS } from "../../views/plow/shell.tsx";
import { LayerGroup, PlowMoreLayers } from "./panel-more-layers.tsx";
import type { PlowStore } from "./store.ts";

export function PlowLayersSection(handle: Handle<{ store: PlowStore }>) {
  useStore(handle, handle.props.store);

  return () => {
    const { store } = handle.props;
    const activeAlerts = store.activeAlertTypes;

    return (
      <details id="plow-sec-layers">
        <summary>
          Layers <small>{`${store.sources.length} towns`}</small>
        </summary>
        <div>
          <LayerGroup store={store} groupKey="vehicles" title="Vehicles">
            <div mix={[toggleGridStyles]}>
              {PLOW_TYPE_COLORS.map((t) => (
                <label key={t.key} mix={[checkboxLabelStyles, keyItemStyles]}>
                  <Checkbox
                    name="type"
                    value={t.key}
                    checked={store.enabledTypes.has(t.key)}
                    mix={on("change", (event) => {
                      store.setTypeEnabled(t.key, event.currentTarget.checked);
                    })}
                  />
                  <span mix={[keyGlyphStyles]}>{arrowGlyph(t.color)}</span>
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
            {keyGrid([
              keyItem(arrowGlyph(PLOW_BLUE, true), "Parked at a depot"),
              keyItem(depotGlyph(), "Depot yard"),
              keyItem(
                curveGlyph({ color: PLOW_BLUE, width: "3", opacity: "0.6" }),
                "Recent trails",
              ),
              keyItem(
                curveGlyph(
                  { color: MARKER_OUTLINE, width: "5", opacity: "0.5" },
                  { color: PLOW_BLUE, width: "3", round: false },
                ),
                "Selected route",
              ),
              keyItem(cameraGlyph("#0ea5e9"), "Road camera"),
              keyItem(cameraGlyph("#ef4444"), "NTV live video"),
              keyItem(
                cameraGlyph("#0ea5e9", true),
                "Plow seen in the past hour",
              ),
            ])}
          </LayerGroup>

          <LayerGroup
            store={store}
            groupKey="weather"
            title="Weather"
            id="plow-weather-legend"
          >
            {store.weatherNowText ? (
              <p mix={[mutedStyles]}>{store.weatherNowText}</p>
            ) : null}
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-radar-toggle"
                checked={store.radarEnabled}
                mix={on("change", (event) => {
                  store.setRadarEnabled(event.currentTarget.checked);
                })}
              />
              <span>Radar</span>
            </label>
            {store.radarEnabled ? (
              <div id="plow-radar-key">
                {keyGrid(
                  PRECIP_KEY.map((p) =>
                    keyItem(
                      <span mix={[precipSwatchStyles]}>
                        {p.colors.map((c) => (
                          <span key={c} style={{ background: c }} />
                        ))}
                      </span>,
                      p.label,
                    ),
                  ),
                )}
                <span mix={[creditStyles]}>
                  Paler is light, darker is heavy.
                </span>
              </div>
            ) : null}
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-wind-toggle"
                checked={store.windEnabled}
                mix={on("change", (event) => {
                  store.setWindEnabled(event.currentTarget.checked);
                })}
              />
              <span>Wind forecast</span>
            </label>
            {store.windEnabled && store.windWhenText ? (
              <p mix={[mutedStyles]}>{store.windWhenText}</p>
            ) : null}
            {store.windEnabled ? (
              <div id="plow-wind-key">
                {keyGrid(
                  WIND_BANDS.map((b) =>
                    keyItem(
                      curveGlyph({ color: b.color, width: "2", opacity: "1" }),
                      b.label,
                    ),
                  ),
                )}
              </div>
            ) : null}
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-snow-toggle"
                checked={store.snowEnabled}
                mix={on("change", (event) => {
                  store.setSnowEnabled(event.currentTarget.checked);
                })}
              />
              <span>Snowfall, next 24 hours</span>
            </label>
            {store.snowEnabled && store.snowWhenText ? (
              <p mix={[mutedStyles]}>{store.snowWhenText}</p>
            ) : null}
            {store.snowEnabled && store.snowLegendUrl ? (
              <img
                id="plow-snow-key"
                src={store.snowLegendUrl}
                alt="Snowfall colour key, in centimetres"
                mix={[snowKeyStyles]}
              />
            ) : null}
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-alerts-toggle"
                checked={store.alertsEnabled}
                mix={on("change", (event) => {
                  store.setAlertsEnabled(event.currentTarget.checked);
                })}
              />
              <span>Weather warnings</span>
            </label>
            {activeAlerts !== null && activeAlerts.size === 0 ? (
              <span id="plow-alerts-none" mix={[creditStyles]}>
                No warnings in effect.
              </span>
            ) : null}
            {activeAlerts && activeAlerts.size > 0 ? (
              <div mix={[keyGridStyles]}>
                {ALERT_TYPES.filter((t) => activeAlerts.has(t.key)).map((t) => (
                  <div key={t.key} data-alert-type={t.key}>
                    {keyItem(areaGlyph(t.color), t.label)}
                  </div>
                ))}
              </div>
            ) : null}
            {credit("Environment and Climate Change Canada")}
          </LayerGroup>

          <LayerGroup
            store={store}
            groupKey="power"
            title="Power"
            id="plow-power-legend"
          >
            {store.powerSummaryText ? (
              <p mix={[mutedStyles]}>{store.powerSummaryText}</p>
            ) : null}
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-power-toggle"
                checked={store.powerEnabled}
                mix={on("change", (event) => {
                  store.setPowerEnabled(event.currentTarget.checked);
                })}
              />
              <span>Power outages</span>
            </label>
            {keyGrid([
              keyItem(areaGlyph(POWER_OUT), "Without power"),
              keyItem(areaGlyph(POWER_BACK), "Back in the past day"),
            ])}
            {credit("Newfoundland Power")}
          </LayerGroup>

          <LayerGroup
            store={store}
            groupKey="roads"
            title="Highways"
            id="plow-roads-legend"
            hidden={!store.roadsAvailable}
          >
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox
                id="plow-roads-toggle"
                checked={store.roadsEnabled}
                mix={on("change", (event) => {
                  store.setRoadsEnabled(event.currentTarget.checked);
                })}
              />
              <span>Road conditions from 511 NL</span>
            </label>
            {keyGrid([
              ...ROAD_LEVELS.map((l) =>
                keyItem(
                  curveGlyph({ color: l.color, width: "4", opacity: "0.75" }),
                  l.label,
                ),
              ),
              ...ROAD_EVENT_KINDS.map((k) =>
                keyItem(eventGlyph(k.color), k.label),
              ),
            ])}
          </LayerGroup>

          <PlowMoreLayers store={store} />
        </div>
      </details>
    );
  };
}
