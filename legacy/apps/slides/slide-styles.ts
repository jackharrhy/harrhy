import { space } from "@harrhy/ui/styles";
import { tokens } from "@harrhy/ui/theme";
import { css } from "remix/component";

export const slideKeyframes = `@keyframes poster-blink{50%{opacity:0}}@keyframes poster-stretch{0%,100%{scale:1 1}38%{scale:0.94 1.1}}`;

export const slidesStyles = css({
  "& *": { boxSizing: "border-box" },
  "& body": {
    margin: 0,
    display: "grid",
    minHeight: "100svh",
    placeItems: "center",
  },
  "& main": {
    width: "min(100vw, calc(100svh * 16 / 9))",
    aspectRatio: "16 / 9",
    containerType: "size",
    overflow: "clip",
    background: tokens.surface,
    isolation: "isolate",
  },
  "@media (max-width: 48rem), (pointer: coarse)": {
    "& main": {
      width: "min(100vw, calc((100svh - 4rem) * 16 / 9))",
    },
    "& #open-clicker": {
      display: "inline-flex",
    },
  },
  "& [hidden]": {
    display: "none !important",
  },
  "& .slide": {
    minBlockSize: "100cqh",
    display: "flex",
    flexDirection: "column",
  },
  "& main .slide": {
    position: "relative",
  },
  "& .slide:not([data-poster-ready], .aside, .evolution)": {
    padding: "4cqh 6cqw 6cqh",
  },
  "& .slide:not(.aside) .copy": {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
  },
  "& .slide:not([data-poster-ready], .aside) .copy": {
    paddingBlock: "4cqh",
  },
  "& h1, & h2:not(.aside h2, .evolution h2, .pivot h2, .talk h2)": {
    margin: 0,
    maxInlineSize: "19ch",
    fontSize: "clamp(2.6875cqw, min(7.4cqw, 11cqh), 10cqw)",
    lineHeight: 1,
    letterSpacing: "-0.035em",
    overflowWrap: "anywhere",
    textWrap: "balance",
  },
  "& h1": {
    maxInlineSize: "14ch",
  },
  "& p, & ol:not(.history ol), & pre": {
    fontSize: "clamp(1.375cqw, min(2.6cqw, 4.2cqh), 3.5cqw)",
    lineHeight: 1.3,
    margin: "0.85em 0 0",
  },
  "& p": {
    maxInlineSize: "46ch",
  },
  "& ol:not(.history ol)": {
    paddingInlineStart: "1.65em",
  },
  "& li:not(.history li)": {
    paddingInlineStart: "0.2em",
  },
  "& li + li:not(.history li)": {
    marginBlockStart: "0.3em",
  },
  "& .cover": {
    background: tokens.surface,
    color: tokens.ink,
  },
  "& .cover .copy": {
    alignItems: "center",
    textAlign: "center",
  },
  "& .cover .poster-frame": {
    inlineSize: "100%",
  },
  "& .paper": {
    background: tokens.surface,
  },
  "& pre": {
    padding: "0.55em 0.7em",
    border: `1px solid ${tokens.border}`,
    background: tokens.surface,
    fontFamily: tokens.font.mono,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  "& pre:not(.garfield-code) span": {
    display: "block",
    color: tokens.success,
    background: tokens.successSurface,
  },
  "& pre:not(.garfield-code) span:first-child": {
    color: tokens.danger,
    background: tokens.dangerSurface,
  },
  "& .account": {
    position: "fixed",
    insetBlockStart: 0,
    insetInlineEnd: 0,
    padding: space(1.5),
    zIndex: 3,
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space(1),
  },
  "& #open-clicker": {
    display: "none",
  },
  "@media (hover: hover) and (pointer: fine) and (min-width: 48.01rem)": {
    "& .account:not(:hover, :focus-within)": {
      opacity: 0,
    },
  },
  "& #status": {
    position: "fixed",
    inset: "0 auto auto 0",
    inlineSize: "1px",
    blockSize: "1px",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
  "& #clicker": {
    width: "min(calc(100% - 2rem), 32rem)",
    border: `1px solid ${tokens.border}`,
    borderRadius: "1rem",
    padding: space(2),
    color: tokens.ink,
    background: tokens.surface,
  },
  "& #clicker::backdrop": {
    background: "rgb(0 0 0 / 0.44)",
  },
  "& #clicker form": {
    display: "flex",
    justifyContent: "end",
  },
  "& .clicker-arrows": {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: space(1.5),
    marginBlock: space(2),
  },
  "& #clicker .clicker-arrows button": {
    minHeight: "max(6rem, 20svh)",
    fontSize: "2rem",
  },
  "& #clicker-action": {
    width: "100%",
    minHeight: "3rem",
  },
  "& .stretch-poster-line": {
    transformBox: "fill-box",
    transformOrigin: "center",
  },
  "@media (prefers-reduced-motion: no-preference)": {
    "& [data-stretch-poster][data-poster-ready] .stretch-poster-line": {
      animation:
        "poster-stretch 850ms cubic-bezier(0.25, 0.8, 0.35, 1) var(--stretch-delay) both",
    },
  },
  "& main:has(> .cover:not([hidden]))": {
    inlineSize: "100vw",
    blockSize: "100svh",
    aspectRatio: "auto",
  },
});
