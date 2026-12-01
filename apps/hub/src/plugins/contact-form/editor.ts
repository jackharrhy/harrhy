import type { ProseComponentRenderer } from "@harrhy/prose";
import { makeHeader, makeInput } from "../../client/prose-node-ui.ts";

export const renderContactFormNode: ProseComponentRenderer = (dom, ctx) => {
  const props = { ...ctx.props };
  dom.appendChild(
    makeHeader(
      "Contact Form",
      "Submissions appear in the TeaCMS Inbox tab",
      ctx.deleteNode,
    ),
  );
  const controls = document.createElement("div");
  controls.className = "prose-plugin-controls";
  const row = document.createElement("div");
  row.className = "prose-plugin-row";
  row.appendChild(
    makeInput("Form heading", props.heading ?? "Get in touch", (val) => {
      ctx.updateProps({ ...props, heading: val });
    }),
  );
  row.appendChild(
    makeInput("Button label", props.buttonLabel ?? "Send message", (val) => {
      ctx.updateProps({ ...props, buttonLabel: val });
    }),
  );
  controls.appendChild(row);
  dom.appendChild(controls);
};
