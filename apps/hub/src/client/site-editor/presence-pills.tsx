import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";

export interface PeerPresenceItem {
  id: string;
  title: string;
  text: string;
  color: string;
}

const cmsPresenceStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  fontSize: "0.72rem",
  fontFamily: tokens.font.mono,
  color: tokens.muted,
  "&[data-peers='0']": {
    display: "none",
  },
  "& .cms-peer-pill": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.28rem",
    padding: "0.12rem 0.45rem",
    borderRadius: "999px",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    color: tokens.ink,
    lineHeight: 1.3,
    whiteSpace: "nowrap",
  },
  "& .cms-peer-dot": {
    width: "0.45rem",
    height: "0.45rem",
    borderRadius: "999px",
    flexShrink: 0,
  },
});

export function TeaCmsPresencePills(
  handle: Handle<{ peers: readonly PeerPresenceItem[] }>,
) {
  return () => {
    const { peers } = handle.props;
    return (
      <div
        id="cms-presence"
        data-peers={String(peers.length)}
        aria-live="polite"
        mix={cmsPresenceStyles}
      >
        {peers.map((peer) => (
          <span key={peer.id} class="cms-peer-pill" title={peer.title}>
            <span
              class="cms-peer-dot"
              style={{ background: peer.color || "#2f6fed" }}
            />
            <span>{peer.text}</span>
          </span>
        ))}
      </div>
    );
  };
}
