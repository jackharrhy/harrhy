import type { Handle } from "remix/component";
import type { SystemSnapshot } from "../system.ts";
import { TopologyPane } from "./map-globe.tsx";

/** Home: every node in the Lean model, with this window's traffic on top. */
export function SystemView(handle: Handle<{ system: SystemSnapshot }>) {
  return () => {
    const { system } = handle.props;
    const active = system.nodes.filter((n) => n.requests > 0).length;
    return (
      <TopologyPane
        topology={system}
        title="System"
        subtitle={`${system.nodes.length} nodes from the model · ${active} active in this window · click an Orb to open it`}
        tall
      />
    );
  };
}
