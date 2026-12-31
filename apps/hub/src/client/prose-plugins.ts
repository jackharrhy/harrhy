import type { ProseComponentRenderer } from "@harrhy/prose";
import { CORE_PROSE_COMPONENT_RENDERERS } from "./prose-core-components.tsx";
import { createPluginCardNodeRenderer } from "./prose-node-ui.tsx";
import {
  renderCameraBannerNode,
  renderCameraCardNode,
  renderCameraPairNode,
  renderCameraPhotoNode,
} from "../plugins/camera/editor.tsx";
import { renderLettersNode } from "../plugins/letters/editor.tsx";
import {
  liveImageGesture,
  mountAdornmentEasel,
  renderRisoImageNode,
  type LiveImageGesture,
} from "../plugins/riso/editor/index.ts";

export { liveImageGesture, mountAdornmentEasel, type LiveImageGesture };

export const HUB_PROSE_COMPONENT_RENDERERS: Record<
  string,
  ProseComponentRenderer
> = {
  ...CORE_PROSE_COMPONENT_RENDERERS,
  Image: renderRisoImageNode,
  RisoImage: renderRisoImageNode,
  ContactForm: createPluginCardNodeRenderer({
    title: "Contact Form",
    subtitle: "Submissions appear in the TeaCMS Inbox tab",
    fields: [
      { label: "Form heading", prop: "heading", fallback: "Get in touch" },
      { label: "Button label", prop: "buttonLabel", fallback: "Send message" },
    ],
  }),
  Guestbook: createPluginCardNodeRenderer({
    title: "Guestbook",
    subtitle: "New notes wait for approval in the TeaCMS Guestbook tab",
    fields: [
      { label: "Guestbook heading", prop: "heading", fallback: "Guestbook" },
      {
        label: "Prompt placeholder",
        prop: "placeholder",
        fallback: "Leave a note…",
      },
    ],
  }),
  EightMb: createPluginCardNodeRenderer({
    title: "8mb Video Compressor",
    subtitle:
      "Browser-local WebCodecs + FFmpeg WASM - Cross-Origin Isolated (COOP/COEP)",
    fields: [
      {
        label: "Default target size (MB)",
        prop: "targetMb",
        fallback: "8",
        normalize: (val) => val.trim() || "8",
      },
    ],
  }),
  Letters: renderLettersNode,
  CameraPhoto: renderCameraPhotoNode,
  CameraPair: renderCameraPairNode,
  CameraCard: renderCameraCardNode,
  CameraBanner: renderCameraBannerNode,
  SlidesDeck: createPluginCardNodeRenderer({
    title: "Slides Deck",
    subtitle: "Embeds a published slide deck with link to fullscreen view",
    fields: [
      { label: "Deck slug", prop: "slug", fallback: "" },
      { label: "Title override (optional)", prop: "title", fallback: "" },
    ],
  }),
};
