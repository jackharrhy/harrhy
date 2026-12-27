import type { Handle, RemixNode } from "remix/component";
import type { SitePluginDefinition } from "@harrhy/teacms/plugins";
import { CoreMediaComponent } from "../views/core-components.tsx";
import { eightMbPlugin } from "./8mb/index.tsx";
import { EightMbPublic } from "./8mb/ssr.tsx";
import { analyticsPlugin } from "./analytics/index.tsx";
import { cameraPlugin } from "./camera/index.tsx";
import {
  CameraBannerPublic,
  CameraCardPublic,
  CameraPairPublic,
  CameraPhotoPublic,
} from "./camera/ssr.tsx";
import { contactFormPlugin } from "./contact-form/index.tsx";
import { ContactFormPublic } from "./contact-form/ssr.tsx";
import { guestbookPlugin } from "./guestbook/index.tsx";
import type { GuestbookEntryRow } from "./guestbook/orb.ts";
import { GuestbookPublic } from "./guestbook/ssr.tsx";
import { lettersPlugin } from "./letters/index.tsx";
import { LettersPublic, type PublicLettersData } from "./letters/ssr.tsx";
import { refPlugin } from "./ref/index.tsx";
import { andrewRisoPlugin } from "./riso/index.tsx";
import { RisoImagePublic } from "./riso/ssr.tsx";
import { siteChromePlugin } from "./site-chrome/index.tsx";
import { slidesPlugin } from "./slides/index.tsx";
import type { SlideDeckRow } from "./slides/orb.ts";
import { SlidesDeckPublic } from "./slides/ssr.tsx";

export const ALL_SITE_PLUGINS: SitePluginDefinition[] = [
  andrewRisoPlugin,
  siteChromePlugin,
  analyticsPlugin,
  contactFormPlugin,
  guestbookPlugin,
  eightMbPlugin,
  refPlugin,
  slidesPlugin,
  lettersPlugin,
  cameraPlugin,
];

export interface PublicPluginRenderContext {
  routeId: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
  slideDecks?: SlideDeckRow[];
  letters?: PublicLettersData;
  isPreview?: boolean;
}

const PUBLIC_PLUGIN_RENDERERS: Readonly<
  Record<
    string,
    (props: Record<string, string>, ctx: PublicPluginRenderContext) => RemixNode
  >
> = {
  YouTube: (props) => <CoreMediaComponent name="YouTube" props={props} />,
  AudioEmbed: (props) => <CoreMediaComponent name="AudioEmbed" props={props} />,
  Image: (props) => <RisoImagePublic props={props} />,
  RisoImage: (props) => <RisoImagePublic props={props} />,
  ContactForm: (props, ctx) => <ContactFormPublic props={props} ctx={ctx} />,
  Guestbook: (props, ctx) => <GuestbookPublic props={props} ctx={ctx} />,
  EightMb: (props) => <EightMbPublic props={props} />,
  SlidesDeck: (props, ctx) => <SlidesDeckPublic props={props} ctx={ctx} />,
  Letters: (props, ctx) => <LettersPublic props={props} ctx={ctx} />,
  CameraPhoto: (props, ctx) => <CameraPhotoPublic props={props} ctx={ctx} />,
  CameraPair: (props, ctx) => <CameraPairPublic props={props} ctx={ctx} />,
  CameraCard: (props, ctx) => <CameraCardPublic props={props} ctx={ctx} />,
  CameraBanner: (props, ctx) => <CameraBannerPublic props={props} ctx={ctx} />,
};

export function PublicPluginComponent(
  handle: Handle<{
    name: string;
    props: Record<string, string>;
    ctx: PublicPluginRenderContext;
  }>,
) {
  return () => {
    const { name, props, ctx } = handle.props;
    const render = PUBLIC_PLUGIN_RENDERERS[name];
    return render ? render(props, ctx) : null;
  };
}
