import { Checkbox } from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import type { RemixNode } from "remix/component";
import { POWER_BACK, POWER_OUT } from "../../feeds/power.ts";
import {
  PRIORITY_COLORS,
  STREET_AGES,
  STREET_PRIORITIES,
} from "../../feeds/streets.ts";
import { ALERT_TYPES, PRECIP_KEY, WIND_BANDS } from "../../feeds/weather.ts";
import { ROAD_EVENT_KINDS, ROAD_LEVELS } from "../../plow/roads.ts";
import {
  areaGlyph,
  arrowGlyph,
  busGlyph,
  cameraGlyph,
  credit,
  creditStyles,
  curveGlyph,
  depotGlyph,
  eventGlyph,
  flyButtonStyles,
  HEALTH_KEY,
  healthDot,
  healthKeyStyles,
  keyGlyphStyles,
  keyGrid,
  keyGridStyles,
  keyItem,
  keyItemStyles,
  layerGroupStyles,
  legendListStyles,
  MARKER_OUTLINE,
  moreLayersStyles,
  PLOW_BLUE,
  precipSwatchStyles,
  rowStyles,
  snowKeyStyles,
  toggleGridStyles,
} from "./glyphs.tsx";
import type { PlowPublicSource } from "../../plow/sources.ts";
import { growStyles, PLOW_TYPE_COLORS } from "./styles.ts";

function layerGroup(
  key: string,
  title: string,
  id: string | null,
  body: RemixNode[],
  open = false,
): RemixNode {
  return (
    <details
      id={id ?? undefined}
      data-layer-group={key}
      open={open ? true : undefined}
      mix={[layerGroupStyles]}
    >
      <summary>
        {title} <small data-layer-count />
      </summary>
      <div>{body}</div>
    </details>
  );
}

export function layersSection(sources: readonly PlowPublicSource[]): RemixNode {
  return (
    <details id="plow-sec-layers">
      <summary>
        Layers <small>{`${sources.length} towns`}</small>
      </summary>
      <div>
        {layerGroup(
          "vehicles",
          "Vehicles",
          null,
          [
            <div mix={[toggleGridStyles]}>
              {PLOW_TYPE_COLORS.map((t) => (
                <label mix={[checkboxLabelStyles, keyItemStyles]}>
                  <Checkbox name="type" value={t.key} checked />
                  <span mix={[keyGlyphStyles]}>{arrowGlyph(t.color)}</span>
                  <span>{t.label}</span>
                </label>
              ))}
            </div>,
            keyGrid([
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
            ]),
          ],
          true,
        )}
        {layerGroup(
          "weather",
          "Weather",
          "plow-weather-legend",
          [
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-radar-toggle" />
              <span>Radar</span>
            </label>,
            <div id="plow-radar-key" hidden>
              {keyGrid(
                PRECIP_KEY.map((p) =>
                  keyItem(
                    <span mix={[precipSwatchStyles]}>
                      {p.colors.map((c) => (
                        <span style={{ background: c }} />
                      ))}
                    </span>,
                    p.label,
                  ),
                ),
              )}
              <span mix={[creditStyles]}>Paler is light, darker is heavy.</span>
            </div>,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-wind-toggle" />
              <span>Wind forecast</span>
            </label>,
            <div id="plow-wind-key" hidden>
              {keyGrid(
                WIND_BANDS.map((b) =>
                  keyItem(
                    curveGlyph({ color: b.color, width: "2", opacity: "1" }),
                    b.label,
                  ),
                ),
              )}
            </div>,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-snow-toggle" />
              <span>Snowfall, next 24 hours</span>
            </label>,
            <img
              id="plow-snow-key"
              alt="Snowfall colour key, in centimetres"
              hidden
              mix={[snowKeyStyles]}
            />,
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-alerts-toggle" checked />
              <span>Weather warnings</span>
            </label>,
            <div mix={[keyGridStyles]}>
              {ALERT_TYPES.map((t) => (
                <div data-alert-type={t.key} hidden>
                  {keyItem(areaGlyph(t.color), t.label)}
                </div>
              ))}
            </div>,
            credit("Environment and Climate Change Canada"),
          ],
          true,
        )}
        {layerGroup(
          "power",
          "Power",
          "plow-power-legend",
          [
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-power-toggle" checked />
              <span>Power outages</span>
            </label>,
            keyGrid([
              keyItem(areaGlyph(POWER_OUT), "Without power"),
              keyItem(areaGlyph(POWER_BACK), "Back in the past day"),
            ]),
            credit("Newfoundland Power"),
          ],
          true,
        )}
        {layerGroup(
          "roads",
          "Highways",
          "plow-roads-legend",
          [
            <label mix={[checkboxLabelStyles, rowStyles]}>
              <Checkbox id="plow-roads-toggle" checked />
              <span>Road conditions from 511 NL</span>
            </label>,
            keyGrid([
              ...ROAD_LEVELS.map((l) =>
                keyItem(
                  curveGlyph({ color: l.color, width: "4", opacity: "0.75" }),
                  l.label,
                ),
              ),
              ...ROAD_EVENT_KINDS.map((k) =>
                keyItem(eventGlyph(k.color), k.label),
              ),
            ]),
          ],
          true,
        )}
        <div mix={[moreLayersStyles]}>More layers</div>
        {layerGroup("streets", "St. John's streets", "plow-streets-legend", [
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox id="plow-streets-toggle" />
            <span>Streets</span>
          </label>,
          <div id="plow-streets-age-key" hidden>
            {keyGrid(
              STREET_AGES.map((a) =>
                keyItem(
                  curveGlyph({ color: a.color, width: "3", opacity: "0.9" }),
                  a.label,
                ),
              ),
            )}
          </div>,
          <div id="plow-streets-priority-key" hidden>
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
          </div>,
          credit(
            "City of St. John's. Plow passes are worked out from the city's plow GPS.",
          ),
        ])}
        {layerGroup("transit", "Metrobus", "plow-transit-legend", [
          <label mix={[checkboxLabelStyles, rowStyles]}>
            <Checkbox id="plow-transit-toggle" />
            <span>Buses and routes</span>
          </label>,
          keyGrid([
            keyItem(busGlyph(false), "Bus, route colour"),
            keyItem(busGlyph(true), "5+ minutes late"),
          ]),
          credit("Metrobus Transit"),
        ])}
        {layerGroup("towns", "Towns & feed status", null, [
          <div mix={[legendListStyles]}>
            {sources.map((s) => (
              <label mix={[checkboxLabelStyles, rowStyles]}>
                <Checkbox name="source" value={s.id} checked />
                <span mix={[growStyles]}>{s.name}</span>
                <span
                  mix={[healthDot]}
                  data-health={s.health}
                  title={`Feed ${s.health}`}
                />
                <button
                  type="button"
                  aria-label={`Go to ${s.name}`}
                  mix={[flyButtonStyles]}
                >
                  Go to
                </button>
              </label>
            ))}
          </div>,
          <div mix={[healthKeyStyles]} aria-label="Feed status key">
            {HEALTH_KEY.map(([health, label]) => (
              <span>
                <span mix={[healthDot]} data-health={health} /> {label}
              </span>
            ))}
          </div>,
        ])}
      </div>
    </details>
  );
}
