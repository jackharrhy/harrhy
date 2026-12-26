import { JsonScript } from "@harrhy/orbit/remix";
import { css, type Handle, type RemixNode } from "remix/component";

export type TelemetryIslandKind =
  | "topbar"
  | "sidebar"
  | "overlays"
  | "topology"
  | "globe"
  | "events-pane"
  | "waterfall-pane"
  | "policy-list";

const islandContentsStyles = css({
  display: "contents",
});

export function TelemetryIsland(
  handle: Handle<{
    kind: TelemetryIslandKind;
    props?: unknown;
    children: RemixNode;
  }>,
) {
  return () => {
    const { kind, props, children } = handle.props;
    return (
      <>
        <div data-telemetry-island={kind} mix={islandContentsStyles}>
          {children}
        </div>
        {props !== undefined ? (
          <JsonScript data={props} data-telemetry-props={kind} />
        ) : null}
      </>
    );
  };
}
