import { nodeStyle, type Box } from "@harrhy/canvas/geometry";
import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import type { TelemetryTopologyNode } from "../store.ts";
import {
  nodeCardTheme,
  streamHrefForNode,
  TIER_TAG,
} from "./topology-layout.ts";

const topoNodeCardStyles = css({
  position: "absolute",
  pointerEvents: "auto",
  boxSizing: "border-box",
  borderRadius: "8px",
  padding: "7px 10px",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  cursor: "grab",
  userSelect: "none",
  transition: "opacity 120ms ease, box-shadow 120ms ease",
  "&[data-dragging='true']": {
    cursor: "grabbing",
    zIndex: 10,
  },
});

const cardTopRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "6px",
  minWidth: 0,
});

const cardLabelStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "11px",
  fontWeight: 700,
  color: "#18181b",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const cardTierBadgeStyles = css({
  flexShrink: 0,
  fontFamily: tokens.font.mono,
  fontSize: "9px",
  fontWeight: 600,
  padding: "1px 4px",
  borderRadius: "3px",
  background: "#f4f2ed",
  color: "#64748b",
});

const cardBottomRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "6px",
  fontFamily: tokens.font.mono,
  fontSize: "9.5px",
  color: "#64748b",
});

const cardOpenLinkStyles = css({
  color: "#2563eb",
  textDecoration: "none",
  fontWeight: 600,
  padding: "0 2px",
});

export interface TopologyNodeCardProps {
  node: TelemetryTopologyNode;
  box: Box;
  windowId: string;
  isSelected: boolean;
  isDimmed: boolean;
  isDragging: boolean;
  onPointerDown: (event: PointerEvent, href: string) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerEnd: (event: PointerEvent) => void;
}

export function TopologyNodeCard(handle: Handle<TopologyNodeCardProps>) {
  return () => {
    const {
      node,
      box,
      windowId,
      isSelected,
      isDimmed,
      isDragging,
      onPointerDown,
      onPointerMove,
      onPointerEnd,
    } = handle.props;
    const { emoji, color, accent } = nodeCardTheme(node);
    const href = streamHrefForNode(node, windowId);
    const idle = node.requests === 0;
    const opacity = isDimmed ? 0.35 : idle ? 0.6 : 1;
    const boxShadow = isSelected
      ? "0 0 0 2px #2563eb, 0 8px 20px rgba(37, 99, 235, 0.16)"
      : node.errors > 0
        ? "0 0 0 2px rgba(220, 38, 38, 0.25), 0 2px 6px rgba(15, 23, 42, 0.06)"
        : `inset 0 1px 0 rgba(255,255,255,0.8), 0 1px 2px color-mix(in srgb, ${color} 25%, transparent)`;

    return (
      <div
        data-topo-node={node.id}
        data-has-errors={String(node.errors > 0)}
        data-idle={String(idle)}
        data-dragging={String(isDragging)}
        mix={[
          topoNodeCardStyles,
          on("pointerdown", (e) => onPointerDown(e, href)),
          on("pointermove", (e) => onPointerMove(e)),
          on("pointerup", (e) => onPointerEnd(e)),
          on("lostpointercapture", (e) => onPointerEnd(e)),
        ]}
        style={{
          ...nodeStyle(box),
          opacity,
          background: `linear-gradient(135deg, color-mix(in srgb, ${color} 16%, #ffffff), color-mix(in srgb, ${color} 5%, #ffffff) 70%)`,
          boxShadow,
          border: `1.5px solid ${accent}`,
          borderLeft: `5px solid ${accent}`,
        }}
      >
        <div mix={cardTopRowStyles}>
          <span title={node.label} mix={cardLabelStyles}>
            {emoji ? `${emoji} ${node.label}` : node.label}
          </span>
          <span mix={cardTierBadgeStyles}>{TIER_TAG[node.tier]}</span>
        </div>
        <div mix={cardBottomRowStyles}>
          <span>
            {idle ? "idle" : `${node.requests} req · p95 ${node.p95Ms}ms`}
            {node.errors > 0 ? (
              <span mix={css({ color: "#dc2626", fontWeight: 700 })}>
                {` · ${node.errors} err`}
              </span>
            ) : null}
          </span>
          <a
            href={href}
            title={
              node.id.startsWith("do:") ? "Open Orb" : "Open filtered Stream"
            }
            mix={[
              cardOpenLinkStyles,
              on("pointerdown", (e) => e.stopPropagation()),
            ]}
          >
            ↗
          </a>
        </div>
      </div>
    );
  };
}
