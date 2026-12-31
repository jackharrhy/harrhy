import { useStore } from "@harrhy/orbit/remix";
import {
  StudioDomainSwitcher,
  studioIconBtnStyles,
  StudioSegmentedControl,
  StudioSidebarToggleIcon,
  studioTopBarStyles,
  studioTopCrumbStyles,
  studioTopGroupStyles,
  studioTopSlashStyles,
  type StudioDomainItem,
} from "@harrhy/ui/studio";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { gearShortLabel } from "../gears.ts";
import type { SourcePolicyRow } from "../store.ts";
import { formatBytes } from "@harrhy/orbit/std";
import { WINDOW_IDS, type TelemetryWindowId } from "./format.ts";
import type { TelemetryStudioStore } from "./studio-store.ts";

const livePillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.18rem 0.5rem",
  borderRadius: "999px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.muted,
  whiteSpace: "nowrap",
  "&[data-live='true']": {
    color: "#137333",
    borderColor: "#b7dfc4",
    background: "#eef8f1",
  },
});

const liveDotStyles = css({
  width: "6px",
  height: "6px",
  borderRadius: "999px",
  background: tokens.muted,
  "[data-live='true'] &": {
    background: "#16a34a",
  },
});

const budgetPillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.18rem 0.5rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.ink,
  textDecoration: "none",
  whiteSpace: "nowrap",
  "&:hover": { background: tokens.canvas },
});

function isMobileViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 52rem)").matches
  );
}

export function mergeStudioPolicies(
  initial: readonly SourcePolicyRow[],
  store?: TelemetryStudioStore,
): SourcePolicyRow[] {
  if (!store || store.policies.size === 0) return [...initial];
  const merged = new Map<string, SourcePolicyRow>();
  for (const p of initial) merged.set(p.service, p);
  for (const [svc, p] of store.policies) merged.set(svc, p);
  return [...merged.values()];
}

export function resolvePrimaryGearLabel(
  policies: readonly SourcePolicyRow[],
): string {
  const primary = policies.find((p) => p.service === "hub") ?? policies[0];
  return primary ? gearShortLabel(primary.gear) : "1 SNZ";
}

export interface TelemetryTopBarProps {
  crumb: string;
  windowId: TelemetryWindowId;
  windowHrefs: Record<TelemetryWindowId, string>;
  databaseSizeBytes: number;
  initialPolicies: SourcePolicyRow[];
  currentDomain: string;
  domainItems: StudioDomainItem[];
  store?: TelemetryStudioStore;
}

export function TelemetryTopBar(handle: Handle<TelemetryTopBarProps>) {
  let hydrated = false;
  useStore(handle, handle.props.store);

  handle.queueTask(() => {
    const store = handle.props.store;
    if (!store || handle.signal.aborted) return;
    hydrated = true;
    store.seedPolicies(handle.props.initialPolicies);
    void handle.update();
  });

  return () => {
    const props = handle.props;
    const store = props.store;
    const live = hydrated && Boolean(store?.connected);
    const pulseCount = store?.livePulseCount ?? 0;
    const liveLabel = !hydrated
      ? "Connecting…"
      : live
        ? pulseCount > 0
          ? `Live - +${pulseCount}`
          : "Live - Cap'n Web"
        : "Reconnecting…";
    const policies = mergeStudioPolicies(props.initialPolicies, store);
    const primaryGear = resolvePrimaryGearLabel(policies);

    return (
      <header mix={studioTopBarStyles}>
        <div mix={studioTopGroupStyles}>
          <button
            id="studio-sidebar-toggle"
            type="button"
            data-studio-sidebar-toggle=""
            aria-label="Toggle sidebar"
            title="Toggle sidebar"
            mix={[
              studioIconBtnStyles,
              on("click", () => store?.toggleSidebar(isMobileViewport())),
            ]}
          >
            <StudioSidebarToggleIcon />
          </button>
          <StudioDomainSwitcher
            currentDomain={props.currentDomain}
            homeHref="/"
            items={props.domainItems}
          />
          <span mix={studioTopSlashStyles}>/</span>
          <span mix={studioTopCrumbStyles}>{props.crumb}</span>
        </div>

        <div mix={studioTopGroupStyles}>
          <span
            id="telemetry-live-pill"
            data-live={String(live)}
            mix={livePillStyles}
          >
            <span mix={liveDotStyles} />
            <span id="telemetry-live-text">{liveLabel}</span>
          </span>
          <StudioSegmentedControl
            options={WINDOW_IDS.map((w) => ({
              label: w,
              href: props.windowHrefs[w],
              active: props.windowId === w,
            }))}
          />
          <a href="/budget" mix={budgetPillStyles} title="Budget & Gears">
            <span>{primaryGear}</span>
            <span mix={css({ color: tokens.muted })}>/</span>
            <span>{formatBytes(props.databaseSizeBytes)}</span>
          </a>
        </div>
      </header>
    );
  };
}
