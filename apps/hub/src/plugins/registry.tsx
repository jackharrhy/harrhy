import type { Handle, RemixNode } from "remix/component";
import type { OrbDefinition, OrbMethodDef, OrbViewsMap } from "@harrhy/orbit";
import type { SiteId } from "@harrhy/teacms";
import type {
  SitePluginDefinition,
  SitePluginOrbClient,
} from "@harrhy/teacms/plugins";
import type { HubEnv } from "../env.ts";
import { pluginOrbNode, spanCurrentLog } from "../logging.ts";
import { CoreMediaComponent } from "../views/core-components.tsx";
import { eightMbPlugin } from "./8mb/index.tsx";
import { EightMbPublic } from "./8mb/ssr.tsx";
import { analyticsPlugin } from "./analytics/index.tsx";
import { contactFormPlugin } from "./contact-form/index.tsx";
import { ContactFormOrb } from "./contact-form/orb.ts";
import { ContactFormPublic } from "./contact-form/ssr.tsx";
import { guestbookPlugin } from "./guestbook/index.tsx";
import { GuestbookOrb, type GuestbookEntryRow } from "./guestbook/orb.ts";
import { GuestbookPublic } from "./guestbook/ssr.tsx";
import { lettersPlugin } from "./letters/index.tsx";
import { LettersOrb } from "./letters/orb.ts";
import { LettersPublic, type PublicLettersData } from "./letters/ssr.tsx";
import { refPlugin } from "./ref/index.tsx";
import { RefOrb } from "./ref/orb.ts";
import { andrewRisoPlugin } from "./riso/index.tsx";
import { RisoImagePublic } from "./riso/ssr.tsx";
import { siteChromePlugin } from "./site-chrome/index.tsx";
import { slidesPlugin } from "./slides/index.tsx";
import { SlidesOrb, type SlideDeckRow } from "./slides/orb.ts";
import { SlidesDeckPublic } from "./slides/ssr.tsx";

export type { GuestbookEntryRow, PublicLettersData, SlideDeckRow };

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
];

export const PLUGIN_ORB_BY_ID: Record<
  string,
  OrbDefinition<any, OrbViewsMap, Record<string, OrbMethodDef>>
> = {
  "contact-form": ContactFormOrb as unknown as OrbDefinition<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>
  >,
  guestbook: GuestbookOrb as unknown as OrbDefinition<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>
  >,
  ref: RefOrb as unknown as OrbDefinition<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>
  >,
  slides: SlidesOrb as unknown as OrbDefinition<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>
  >,
  letters: LettersOrb as unknown as OrbDefinition<
    any,
    OrbViewsMap,
    Record<string, OrbMethodDef>
  >,
};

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

export function createPluginOrbClient(
  env: HubEnv,
  siteId: SiteId,
  pluginId: string,
): SitePluginOrbClient {
  const stub = env.PLUGIN_ORBS.getByName(`site:${siteId}:plugin:${pluginId}`);
  const peerNode = pluginOrbNode(pluginId);

  return {
    readViews: () =>
      spanCurrentLog(
        `do.plugin.readViews`,
        {
          "peer.service": peerNode,
          "span.kind": "client",
          "plugin.id": pluginId,
          "site.id": siteId,
        },
        () => stub.readViews(pluginId),
      ),

    callRpc: (session, method, arg = {}) =>
      spanCurrentLog(
        `do.plugin.${method}`,
        {
          "peer.service": peerNode,
          "span.kind": "client",
          "plugin.id": pluginId,
          "site.id": siteId,
        },
        () =>
          stub.callRpc(
            siteId,
            pluginId,
            { did: session.did, handle: session.handle },
            method,
            arg,
          ),
      ),

    callPublicRpc: (method, arg = {}, rateLimitKey = "global") =>
      spanCurrentLog(
        `do.plugin.public.${method}`,
        {
          "peer.service": peerNode,
          "span.kind": "client",
          "plugin.id": pluginId,
          "site.id": siteId,
        },
        () => stub.callPublicRpc(siteId, pluginId, method, arg, rateLimitKey),
      ),
  };
}
