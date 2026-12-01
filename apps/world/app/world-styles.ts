import { css } from "remix/component";

export const worldStyles = css({
  "& [hidden]": {
    display: "none !important",
  },
  "& .reticle": {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: "6px",
    height: "6px",
    borderRadius: "50%",
    background: "#f4f4f5",
    boxShadow: "0 0 0 1px #0f1116",
    pointerEvents: "none",
  },
});
