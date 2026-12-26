import type { TelemetryGear } from "@harrhy/logger/otlp";
import { useStore } from "@harrhy/orbit/remix";
import { Badge, Button, Inline, Panel, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { GEAR_SPECS, gearShortLabel } from "../gears.ts";
import type { SourcePolicyRow } from "../store.ts";
import type { TelemetryStudioStore } from "./studio-store.ts";

const gearGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: "0.45rem",
  "@media (max-width: 48rem)": {
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  },
});

const gearBtnStyles = css({
  appearance: "none",
  textAlign: "left",
  padding: "0.55rem 0.65rem",
  borderRadius: "6px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  color: tokens.ink,
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  gap: "0.2rem",
  "&:hover:not(:disabled)": { background: tokens.surface },
  "&:disabled": { opacity: 0.7, cursor: "wait" },
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
  "& small": {
    fontSize: "0.69rem",
    opacity: 0.78,
    lineHeight: 1.3,
  },
});

const numInputStyles = css({
  padding: "0.18rem 0.35rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
});

interface SourcePolicyCardProps {
  policy: SourcePolicyRow;
  store?: TelemetryStudioStore;
}

function SourcePolicyCard(handle: Handle<SourcePolicyCardProps>) {
  let gear: TelemetryGear = handle.props.policy.gear;
  let version = handle.props.policy.version;
  let sampleAssetRate = String(handle.props.policy.sample_asset_rate);
  let slowMs = String(handle.props.policy.slow_ms);
  let autoBrake = handle.props.policy.auto_brake === 1;
  let statusText = version === 0 ? "standby default" : "active";
  let saving = false;

  async function save(nextGear?: TelemetryGear): Promise<void> {
    const store = handle.props.store;
    if (!store) return;
    const service = handle.props.policy.service;
    const targetGear = nextGear ?? gear;
    gear = targetGear;
    saving = true;
    statusText = "shifting…";
    handle.update();

    try {
      const parsedSample = Number(sampleAssetRate);
      const parsedSlow = Number(slowMs);
      const updated = await store.saveSourcePolicy({
        service,
        gear: targetGear,
        sampleAssetRate: Number.isFinite(parsedSample) ? parsedSample : 0.05,
        slowMs: Number.isFinite(parsedSlow) ? parsedSlow : 250,
        autoBrake,
      });
      if (handle.signal.aborted) return;
      gear = updated.gear;
      version = updated.version;
      sampleAssetRate = String(updated.sample_asset_rate);
      slowMs = String(updated.slow_ms);
      autoBrake = updated.auto_brake === 1;
      saving = false;
      statusText = `active · ${gearShortLabel(updated.gear)} (v${updated.version})`;
      handle.update();
    } catch {
      if (handle.signal.aborted) return;
      saving = false;
      statusText = "save failed";
      handle.update();
    }
  }

  useStore(handle, handle.props.store, () => {
    const store = handle.props.store;
    if (!store) return;
    const live = store.policies.get(handle.props.policy.service);
    if (!live || saving) return;
    let changed = false;
    if (live.version > version) {
      gear = live.gear;
      version = live.version;
      sampleAssetRate = String(live.sample_asset_rate);
      slowMs = String(live.slow_ms);
      autoBrake = live.auto_brake === 1;
      statusText = `active · ${gearShortLabel(live.gear)} (v${live.version})`;
      changed = true;
    } else if (live.gear !== gear) {
      gear = live.gear;
      changed = true;
    }
    if (changed) void handle.update();
  });

  return () => {
    const { service } = handle.props.policy;

    return (
      <Panel>
        <form
          method="post"
          action="/api/policy"
          data-policy-form={service}
          mix={on("submit", (event) => {
            if (!handle.props.store) return;
            event.preventDefault();
            void save();
          })}
        >
          <input type="hidden" name="service" value={service} />
          <input
            type="hidden"
            name="gear"
            value={gear}
            data-gear-input={service}
          />
          <Stack mix={css({ gap: "0.65rem" })}>
            <Inline
              mix={css({
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
              })}
            >
              <Inline mix={css({ alignItems: "center", gap: "0.45rem" })}>
                <code mix={css({ fontSize: "0.9rem", fontWeight: 700 })}>
                  {service}
                </code>
                <Badge>{`v${version}`}</Badge>
                <span
                  data-policy-status={service}
                  mix={css({
                    fontFamily: tokens.font.mono,
                    fontSize: "0.72rem",
                    color: tokens.muted,
                  })}
                >
                  {statusText}
                </span>
              </Inline>

              <Inline
                mix={css({
                  gap: "0.75rem",
                  alignItems: "center",
                  flexWrap: "wrap",
                  fontFamily: tokens.font.mono,
                  fontSize: "0.74rem",
                })}
              >
                <label>
                  Asset sample{" "}
                  <input
                    name="sampleAssetRate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    value={sampleAssetRate}
                    mix={[
                      numInputStyles,
                      css({ width: "4.2rem" }),
                      on("input", (e) => {
                        sampleAssetRate = e.currentTarget.value;
                        handle.update();
                      }),
                    ]}
                  />
                </label>
                <label>
                  Slow (ms){" "}
                  <input
                    name="slowMs"
                    type="number"
                    min="10"
                    max="60000"
                    value={slowMs}
                    mix={[
                      numInputStyles,
                      css({ width: "4.8rem" }),
                      on("input", (e) => {
                        slowMs = e.currentTarget.value;
                        handle.update();
                      }),
                    ]}
                  />
                </label>
                <label
                  mix={css({
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.3rem",
                  })}
                >
                  <input
                    name="autoBrake"
                    type="checkbox"
                    value="1"
                    checked={autoBrake}
                    mix={on("change", (e) => {
                      autoBrake = e.currentTarget.checked;
                      handle.update();
                    })}
                  />
                  Auto-Brake
                </label>
                <Button type="submit" variant="secondary" disabled={saving}>
                  Save
                </Button>
              </Inline>
            </Inline>

            <div mix={gearGridStyles}>
              {GEAR_SPECS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  disabled={saving}
                  data-gear-pick={g.id}
                  data-gear-service={service}
                  data-active={gear === g.id ? "true" : "false"}
                  mix={[
                    gearBtnStyles,
                    on("click", () => {
                      void save(g.id);
                    }),
                  ]}
                >
                  <span
                    mix={css({
                      fontFamily: tokens.font.mono,
                      fontSize: "0.78rem",
                      fontWeight: 700,
                    })}
                  >
                    {`Gear ${g.num} · ${g.label}`}
                  </span>
                  <small>{g.desc}</small>
                </button>
              ))}
            </div>
          </Stack>
        </form>
      </Panel>
    );
  };
}

export interface TelemetryPolicyListProps {
  policies: SourcePolicyRow[];
  store?: TelemetryStudioStore;
}

export function TelemetryPolicyList(handle: Handle<TelemetryPolicyListProps>) {
  return () => {
    const { policies, store } = handle.props;
    return (
      <Stack mix={css({ gap: "0.75rem" })}>
        {policies.map((p) => (
          <SourcePolicyCard key={p.service} policy={p} store={store} />
        ))}
      </Stack>
    );
  };
}
