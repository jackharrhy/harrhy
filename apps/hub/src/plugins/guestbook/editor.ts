import type { ProseComponentRenderer } from "@harrhy/prose";
import { makeHeader, makeInput } from "../../client/prose-node-ui.ts";

export const renderGuestbookNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "Guestbook",
      "New notes wait for approval in the TeaCMS Guestbook tab",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Guestbook heading", props.heading ?? "Guestbook", (val) => {
      ctx.updateProps({ ...props, heading: val });
    }),
  );
  row.appendChild(
    makeInput(
      "Prompt placeholder",
      props.placeholder ?? "Leave a note…",
      (val) => {
        ctx.updateProps({ ...props, placeholder: val });
      },
    ),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};
