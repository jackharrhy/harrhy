import type { ProseComponentRenderer } from "@harrhy/prose";
import { CORE_PROSE_COMPONENT_RENDERERS } from "./prose-core-components.ts";
import { renderEightMbNode } from "../plugins/8mb/editor.ts";
import { renderContactFormNode } from "../plugins/contact-form/editor.ts";
import { renderGuestbookNode } from "../plugins/guestbook/editor.ts";
import {
  liveImageGesture,
  mountAdornmentEasel,
  renderRisoImageNode,
  type LiveImageGesture,
} from "../plugins/riso/editor.ts";

export { liveImageGesture, mountAdornmentEasel, type LiveImageGesture };

export const HUB_PROSE_COMPONENT_RENDERERS: Record<
  string,
  ProseComponentRenderer
> = {
  ...CORE_PROSE_COMPONENT_RENDERERS,
  RisoImage: renderRisoImageNode,
  ContactForm: renderContactFormNode,
  Guestbook: renderGuestbookNode,
  EightMb: renderEightMbNode,
};
