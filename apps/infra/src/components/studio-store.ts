import type { TelemetryGear } from "@harrhy/logger/otlp";
import {
  buildOrbWsUrl,
  connectOrbSignals,
  type OrbSignalsClient,
} from "@harrhy/orbit/client";
import { ReactiveStore } from "@harrhy/orbit/remix";
import { effect } from "@harrhy/orbit/signal";
import type { TelemetryEventRow } from "../otlp.ts";
import type { SourcePolicyRow, TelemetryGeoPulse } from "../store.ts";

interface TelemetryOrbViews extends Record<string, unknown> {
  recent: TelemetryEventRow[];
  policies: SourcePolicyRow[];
}

export interface InspectedEvent {
  readonly title: string;
  readonly traceId: string;
  readonly rawJson: string;
}

export interface SavePolicyInput {
  readonly service: string;
  readonly gear: TelemetryGear;
  readonly sampleAssetRate: number;
  readonly slowMs: number;
  readonly autoBrake: boolean;
}

export interface StudioStoreEvents {
  change: Event;
  pulses: CustomEvent<TelemetryGeoPulse[]>;
  refreshTopology: Event;
}

export class TelemetryStudioStore extends ReactiveStore<StudioStoreEvents> {
  sidebarCollapsed = false;
  mobileDrawerOpen = false;
  expandedPaneId: string | null = null;
  inspector: InspectedEvent | null = null;

  hydrated = false;
  connected = false;
  livePulseCount = 0;

  readonly policies = new Map<string, SourcePolicyRow>();
  recentEvents: TelemetryEventRow[] | null = null;

  #orbit: OrbSignalsClient<TelemetryOrbViews> | null = null;
  #abort: AbortController | null = null;

  seedPolicies(initial: readonly SourcePolicyRow[]): void {
    let changed = false;
    for (const row of initial) {
      const prev = this.policies.get(row.service);
      if (!prev || row.version >= prev.version) {
        this.policies.set(row.service, row);
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  toggleSidebar(isMobile: boolean): void {
    if (isMobile) {
      this.mobileDrawerOpen = !this.mobileDrawerOpen;
    } else {
      this.sidebarCollapsed = !this.sidebarCollapsed;
    }
    this.notify();
  }

  setMobileDrawer(open: boolean): void {
    if (this.mobileDrawerOpen === open) return;
    this.mobileDrawerOpen = open;
    this.notify();
  }

  togglePane(paneId: string): void {
    this.setExpandedPane(this.expandedPaneId === paneId ? null : paneId);
  }

  collapsePane(): boolean {
    if (!this.expandedPaneId) return false;
    this.setExpandedPane(null);
    return true;
  }

  setExpandedPane(paneId: string | null): void {
    if (this.expandedPaneId === paneId) return;
    this.expandedPaneId = paneId;
    if (typeof document !== "undefined" && document.body) {
      document.body.style.overflow = paneId ? "hidden" : "";
    }
    this.notify();
  }

  openInspector(title: string, traceId: string, rawJson: string): void {
    this.inspector = {
      title: title || "Event Inspector",
      traceId,
      rawJson,
    };
    this.notify();
  }

  closeInspector(): boolean {
    if (!this.inspector) return false;
    this.inspector = null;
    this.notify();
    return true;
  }

  pushPulses(pulses: TelemetryGeoPulse[]): void {
    if (pulses.length === 0) return;
    this.livePulseCount += pulses.length;
    this.notify();
    this.dispatchEvent(
      new CustomEvent<TelemetryGeoPulse[]>("pulses", { detail: pulses }),
    );
    this.requestTopologyRefresh();
  }

  requestTopologyRefresh(): void {
    this.dispatchEvent(new Event("refreshTopology"));
  }

  async saveSourcePolicy(input: SavePolicyInput): Promise<SourcePolicyRow> {
    let updated: SourcePolicyRow;
    if (this.#orbit && this.#orbit.connected.peek()) {
      updated = await this.#orbit.call<SourcePolicyRow>(
        "setSourcePolicy",
        input,
      );
    } else {
      const res = await fetch("/api/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      updated = ((await res.json()) as { policy: SourcePolicyRow }).policy;
    }
    this.policies.set(updated.service, updated);
    this.notify();
    return updated;
  }

  connect(): void {
    if (this.#orbit || typeof window === "undefined") return;
    this.hydrated = true;

    const abort = new AbortController();
    this.#abort = abort;
    const { signal } = abort;
    const orbit = connectOrbSignals<TelemetryOrbViews>(
      buildOrbWsUrl("/ws", { peerId: crypto.randomUUID() }),
      { signal },
    );
    this.#orbit = orbit;

    effect(
      () => {
        this.connected = orbit.connected.get();
        this.notify();
      },
      { signal },
    );

    const recentSig = orbit.view("recent");
    effect(
      () => {
        const rows = recentSig.get();
        if (!rows) return;
        this.recentEvents = rows;
        this.notify();
      },
      { signal },
    );

    const policiesSig = orbit.view("policies");
    effect(
      () => {
        const list = policiesSig.get();
        if (!list) return;
        for (const p of list) {
          this.policies.set(p.service, p);
        }
        this.notify();
      },
      { signal },
    );

    orbit.onBinary((channel, bytes) => {
      if (channel !== "telemetry:pulses") return;
      try {
        const pulses = JSON.parse(
          new TextDecoder().decode(bytes),
        ) as TelemetryGeoPulse[];
        this.pushPulses(pulses);
      } catch {
        // Ignore malformed binary pulse frame
      }
    });
  }

  dispose(): void {
    this.#abort?.abort();
    this.#abort = null;
    this.#orbit = null;
    if (typeof document !== "undefined" && document.body) {
      document.body.style.overflow = "";
    }
  }
}
