import type { Handle } from "remix/component";
import type { TelemetryWindowId } from "../components/format.ts";
import { TelemetryIsland } from "../components/island.tsx";
import {
  TelemetryTopologyBoard,
  type TelemetryTopologyBoardProps,
} from "../components/topology-board.tsx";
import type { SystemSnapshot } from "../system.ts";

/** Home: every node in the Lean model, with this window's traffic on top. */
export function SystemView(
  handle: Handle<{ system: SystemSnapshot; windowId?: TelemetryWindowId }>,
) {
  return () => {
    const { system, windowId = "24h" } = handle.props;
    const topoProps: TelemetryTopologyBoardProps = {
      initialTopology: system,
      mode: "system",
      windowId,
      tall: true,
    };
    return (
      <TelemetryIsland kind="topology" props={topoProps}>
        <TelemetryTopologyBoard {...topoProps} />
      </TelemetryIsland>
    );
  };
}
