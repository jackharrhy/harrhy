/** Shared reactive UI store for Where the Plow's floating panel, layers, dock, and dialogs. */
import {
  ReactiveStore,
  recallStorage,
  rememberStorage,
} from "@harrhy/orbit/remix";
import type { PlowPublicSource } from "../../views/plow/index.ts";
import type { PlowSearchResult } from "./search.tsx";
import type { StreetsColour } from "./streets.tsx";

export type PlowTypeKey = "plow" | "loader" | "grader" | "other";
export type PlowMode = "live" | "coverage";
export type CoverageStyle = "lines" | "heatmap";
export type CoveragePreset = "6" | "12" | "24" | "48" | "custom";
export type LayerGroupKey =
  | "vehicles"
  | "weather"
  | "power"
  | "roads"
  | "streets"
  | "transit"
  | "towns";

export interface PlowTypeDef {
  readonly key: PlowTypeKey;
  readonly label: string;
  readonly color: string;
}

const DEFAULT_GROUP_OPEN: Record<LayerGroupKey, boolean> = {
  vehicles: true,
  weather: true,
  power: true,
  roads: true,
  streets: false,
  transit: false,
  towns: false,
};

export interface PlowStoreCallbacks {
  onPickAddress?(result: PlowSearchResult): void;
  onFlyToSource?(source: PlowPublicSource): void;
  onFiltersChanged?(): void;
  onModeChanged?(mode: PlowMode): void;
  onShowPower?(): void;
  onRadarChanged?(on: boolean): void;
  onAlertsChanged?(on: boolean): void;
  onWindChanged?(on: boolean): void;
  onSnowChanged?(on: boolean): void;
  onPowerChanged?(on: boolean): void;
  onRoadsChanged?(on: boolean): void;
  onStreetsChanged?(on: boolean): void;
  onStreetsColourChanged?(colour: StreetsColour): void;
  onRemovalChanged?(on: boolean): void;
  onTransitChanged?(on: boolean): void;
  onCoveragePresetChanged?(preset: CoveragePreset): void;
  onCoverageCustomRangeChanged?(from: string, to: string): void;
  onCoverageStyleChanged?(style: CoverageStyle): void;
  onCoverageTogglePlay?(): void;
  onCoverageScrub?(sliderValue: number): void;
}

export class PlowStore extends ReactiveStore {
  readonly sources: readonly PlowPublicSource[];
  readonly types: readonly PlowTypeDef[];
  readonly signup: string | null;
  readonly mcpUrl: string;

  callbacks: PlowStoreCallbacks = {};

  statusText = "Loading vehicles…";
  menuOpen: boolean;
  replayHref = "/replay";
  changelogOpen: boolean;

  stormChips: readonly string[] = [];
  stormOpen = false;
  stormRevealSeq = 0;

  readonly enabledSources: Set<string>;
  readonly enabledTypes = new Set<PlowTypeKey>([
    "plow",
    "loader",
    "grader",
    "other",
  ]);
  readonly groupOpen: Record<LayerGroupKey, boolean>;

  // Weather & forecast layers
  radarEnabled = recallStorage("plow:radar", false);
  alertsEnabled = recallStorage("plow:alerts", true);
  weatherNowText = "";
  activeAlertTypes: ReadonlySet<string> | null = null;

  windEnabled = recallStorage("plow:wind", false);
  snowEnabled = recallStorage("plow:snow", false);
  windWhenText = "";
  snowWhenText = "";
  snowLegendUrl: string | null = null;

  // Power, highways, streets, transit layers
  powerEnabled = recallStorage("plow:power", true);
  powerSummaryText = "";

  roadsEnabled = recallStorage("plow:roads", true);
  roadsAvailable = true;

  streetsEnabled = recallStorage("plow:streets", false);
  streetsColour: StreetsColour =
    recallStorage<string>("plow:streets-colour", "age") === "priority"
      ? "priority"
      : "age";
  removalEnabled = recallStorage("plow:removal", true);
  removalHasNotices = false;
  removalWhenText = "";

  transitEnabled = recallStorage("plow:transit", false);
  transitSummaryText = "";

  // Mode & coverage dock
  mode: PlowMode = "live";
  dockCollapsed = false;
  coveragePreset: CoveragePreset = "24";
  coverageHours = 24;
  coverageStyle: CoverageStyle = "lines";
  customFromInput = "";
  customToInput = "";
  customMaxInput = "";
  sliderValue = 1000;
  playbackSpeedMs = 15_000;
  isPlayingCoverage = false;
  coverageTimeLabel = "Whole window";
  coverageStatusText = "";

  constructor(opts: {
    sources: readonly PlowPublicSource[];
    types: readonly PlowTypeDef[];
    signup: string | null;
    mcpUrl: string;
    changelogOpen: boolean;
  }) {
    super();
    this.sources = opts.sources;
    this.types = opts.types;
    this.signup = opts.signup;
    this.mcpUrl = opts.mcpUrl;
    this.menuOpen = Boolean(opts.signup);
    this.changelogOpen = opts.changelogOpen;
    this.enabledSources = new Set(
      recallStorage<string[] | null>("plow:sources", null) ??
        opts.sources.map((s) => s.id),
    );
    this.groupOpen = {
      vehicles: recallStorage(
        "plow:group:vehicles",
        DEFAULT_GROUP_OPEN.vehicles,
      ),
      weather: recallStorage("plow:group:weather", DEFAULT_GROUP_OPEN.weather),
      power: recallStorage("plow:group:power", DEFAULT_GROUP_OPEN.power),
      roads: recallStorage("plow:group:roads", DEFAULT_GROUP_OPEN.roads),
      streets: recallStorage("plow:group:streets", DEFAULT_GROUP_OPEN.streets),
      transit: recallStorage("plow:group:transit", DEFAULT_GROUP_OPEN.transit),
      towns: recallStorage("plow:group:towns", DEFAULT_GROUP_OPEN.towns),
    };
  }

  groupBadge(key: LayerGroupKey): string | null {
    switch (key) {
      case "weather": {
        const n = [
          this.radarEnabled,
          this.windEnabled,
          this.snowEnabled,
          this.alertsEnabled,
        ].filter(Boolean).length;
        return n ? `${n} on` : "off";
      }
      case "power":
        return this.powerEnabled ? "1 on" : "off";
      case "roads":
        return this.roadsEnabled ? "1 on" : "off";
      case "streets": {
        const n = [
          this.streetsEnabled,
          this.removalHasNotices && this.removalEnabled,
        ].filter(Boolean).length;
        return n ? `${n} on` : "off";
      }
      case "transit":
        return this.transitEnabled ? "1 on" : "off";
      case "vehicles":
      case "towns":
        return null;
    }
  }

  setStatusText(text: string): void {
    if (this.statusText === text) return;
    this.statusText = text;
    this.notify();
  }

  setMenuOpen(open: boolean): void {
    if (this.menuOpen === open) return;
    this.menuOpen = open;
    this.notify();
  }

  setReplayBbox(bbox: string): void {
    const next = `/replay?bbox=${bbox}`;
    if (this.replayHref === next) return;
    this.replayHref = next;
    this.notify();
  }

  openChangelog(): void {
    if (this.changelogOpen) return;
    this.changelogOpen = true;
    this.notify();
  }

  closeChangelog(): void {
    if (location.hash === "#changelog") {
      history.replaceState(null, "", location.pathname + location.search);
    }
    if (!this.changelogOpen) return;
    this.changelogOpen = false;
    this.notify();
  }

  setStormChips(chips: readonly string[]): void {
    this.stormChips = chips;
    this.notify();
  }

  setStormOpen(open: boolean): void {
    if (this.stormOpen === open) return;
    this.stormOpen = open;
    this.notify();
  }

  revealStorm(): void {
    this.stormOpen = true;
    this.menuOpen = true;
    this.stormRevealSeq += 1;
    this.notify();
  }

  showPowerOnMap(): void {
    this.callbacks.onShowPower?.();
  }

  pickAddress(result: PlowSearchResult): void {
    this.callbacks.onPickAddress?.(result);
  }

  flyToSource(sourceId: string): void {
    const src = this.sources.find((s) => s.id === sourceId);
    if (src) this.callbacks.onFlyToSource?.(src);
  }

  setGroupOpen(key: LayerGroupKey, open: boolean): void {
    if (this.groupOpen[key] === open) return;
    this.groupOpen[key] = open;
    rememberStorage(`plow:group:${key}`, open);
    this.notify();
  }

  setSourceEnabled(sourceId: string, on: boolean): void {
    if (on) this.enabledSources.add(sourceId);
    else this.enabledSources.delete(sourceId);
    rememberStorage("plow:sources", [...this.enabledSources]);
    this.callbacks.onFiltersChanged?.();
    this.notify();
  }

  setTypeEnabled(typeKey: PlowTypeKey, on: boolean): void {
    if (on) this.enabledTypes.add(typeKey);
    else this.enabledTypes.delete(typeKey);
    this.callbacks.onFiltersChanged?.();
    this.notify();
  }

  setRadarEnabled(on: boolean): void {
    this.radarEnabled = on;
    rememberStorage("plow:radar", on);
    this.callbacks.onRadarChanged?.(on);
    this.notify();
  }

  setAlertsEnabled(on: boolean): void {
    this.alertsEnabled = on;
    rememberStorage("plow:alerts", on);
    this.callbacks.onAlertsChanged?.(on);
    this.notify();
  }

  setWindEnabled(on: boolean): void {
    this.windEnabled = on;
    rememberStorage("plow:wind", on);
    this.callbacks.onWindChanged?.(on);
    this.notify();
  }

  setSnowEnabled(on: boolean): void {
    this.snowEnabled = on;
    rememberStorage("plow:snow", on);
    this.callbacks.onSnowChanged?.(on);
    this.notify();
  }

  setPowerEnabled(on: boolean): void {
    this.powerEnabled = on;
    rememberStorage("plow:power", on);
    this.callbacks.onPowerChanged?.(on);
    this.notify();
  }

  setRoadsEnabled(on: boolean): void {
    this.roadsEnabled = on;
    rememberStorage("plow:roads", on);
    this.callbacks.onRoadsChanged?.(on);
    this.notify();
  }

  setStreetsEnabled(on: boolean): void {
    this.streetsEnabled = on;
    rememberStorage("plow:streets", on);
    this.callbacks.onStreetsChanged?.(on);
    this.notify();
  }

  setStreetsColour(colour: StreetsColour): void {
    this.streetsColour = colour;
    rememberStorage("plow:streets-colour", colour);
    this.callbacks.onStreetsColourChanged?.(colour);
    this.notify();
  }

  setRemovalEnabled(on: boolean): void {
    this.removalEnabled = on;
    rememberStorage("plow:removal", on);
    this.callbacks.onRemovalChanged?.(on);
    this.notify();
  }

  setTransitEnabled(on: boolean): void {
    this.transitEnabled = on;
    rememberStorage("plow:transit", on);
    this.callbacks.onTransitChanged?.(on);
    this.notify();
  }

  setMode(next: PlowMode): void {
    if (this.mode === next) return;
    this.mode = next;
    this.callbacks.onModeChanged?.(next);
    this.notify();
  }

  setDockCollapsed(collapsed: boolean): void {
    if (this.dockCollapsed === collapsed) return;
    this.dockCollapsed = collapsed;
    this.notify();
  }

  setCoveragePreset(preset: CoveragePreset): void {
    this.coveragePreset = preset;
    this.callbacks.onCoveragePresetChanged?.(preset);
    this.notify();
  }

  setCoverageCustomRange(from: string, to: string): void {
    this.customFromInput = from;
    this.customToInput = to;
    this.callbacks.onCoverageCustomRangeChanged?.(from, to);
    this.notify();
  }

  setCoverageStyle(style: CoverageStyle): void {
    if (this.coverageStyle === style) return;
    this.coverageStyle = style;
    this.callbacks.onCoverageStyleChanged?.(style);
    this.notify();
  }

  setPlaybackSpeedMs(ms: number): void {
    this.playbackSpeedMs = ms;
    this.notify();
  }

  toggleCoveragePlay(): void {
    this.callbacks.onCoverageTogglePlay?.();
  }

  scrubCoverage(sliderValue: number): void {
    this.callbacks.onCoverageScrub?.(sliderValue);
  }
}
