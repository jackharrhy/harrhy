import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { headshotUrl, playerInitials } from "./types.ts";

export type PlayerAvatarSize = "sm" | "md" | "lg" | "xl";

const SIZE_PX: Record<PlayerAvatarSize, number> = {
  sm: 26,
  md: 40,
  lg: 50,
  xl: 76,
};

const avatarWrapStyles = css({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: tokens.control.radius,
  background: "rgb(0 0 0 / 0.14)",
  flexShrink: 0,
  overflow: "visible",
});

const capBadgeStyles = css({
  position: "absolute",
  top: "-5px",
  left: "-5px",
  background: "#facc15",
  color: "#111827",
  borderRadius: "999px",
  fontSize: "0.6rem",
  fontWeight: 900,
  padding: "0.06rem 0.28rem",
  lineHeight: 1.2,
  pointerEvents: "none",
});

const starBadgeStyles = css({
  position: "absolute",
  bottom: "-2px",
  right: "1px",
  color: "#facc15",
  fontSize: "0.75rem",
  lineHeight: 1,
  textShadow: "0 1px 2px #000",
  pointerEvents: "none",
});

export function PlayerAvatar(
  handle: Handle<{
    readonly name?: string | null;
    readonly imageUrl?: string | null;
    readonly size?: PlayerAvatarSize;
    readonly isCaptain?: boolean;
    readonly isStarred?: boolean;
    readonly isQuestionMark?: boolean;
    readonly animateImage?: boolean;
  }>,
) {
  return () => {
    const {
      name = null,
      imageUrl = null,
      size = "md",
      isCaptain = false,
      isStarred = false,
      isQuestionMark = false,
      animateImage = false,
    } = handle.props;
    const px = SIZE_PX[size];
    const url = isQuestionMark ? null : headshotUrl(imageUrl);
    const fontSize =
      size === "xl" ? "1.65rem" : size === "lg" ? "1rem" : "0.75rem";

    return (
      <span
        mix={avatarWrapStyles}
        style={`width:${px}px;height:${px}px`}
      >
        {isQuestionMark ? (
          <span style={`font-weight:900;color:#facc15;font-size:${fontSize}`}>
            ?
          </span>
        ) : url ? (
          <img
            key={animateImage ? url : undefined}
            src={url}
            alt={name ?? ""}
            width={px}
            height={px}
            loading="lazy"
            style={`width:${px}px;height:${px}px;object-fit:contain;border-radius:7px${animateImage ? ";animation:sluggersFadeIn 130ms ease-out" : ""}`}
          />
        ) : (
          <span
            key={animateImage ? (name ?? "") : undefined}
            style={`font-weight:800;color:#f8fafc;font-size:${fontSize}${animateImage ? ";animation:sluggersFadeIn 130ms ease-out" : ""}`}
          >
            {name ? playerInitials(name) : ""}
          </span>
        )}
        {isCaptain ? <span mix={capBadgeStyles}>C</span> : null}
        {isStarred ? <span mix={starBadgeStyles}>★</span> : null}
      </span>
    );
  };
}
