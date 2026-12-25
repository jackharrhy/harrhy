import type { RemixNode } from "remix/component";
import type { SystemSnapshot } from "../system.ts";
import { renderTopologyPane } from "./map-globe.tsx";

/** Home: every node in the Lean model, with this window's traffic on top. */
export function renderSystemView(props: { system: SystemSnapshot }): RemixNode {
  const active = props.system.nodes.filter((n) => n.requests > 0).length;
  return renderTopologyPane({
    topology: props.system,
    title: "System",
    subtitle: `${props.system.nodes.length} nodes from the model · ${active} active in this window · click an Orb to open it`,
    tall: true,
  });
}
