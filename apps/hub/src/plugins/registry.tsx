import type { Handle } from "remix/component";
import type { OrbDefinition, OrbMethodDef, OrbViewsMap } from "@harrhy/orbit";
import type { SiteId } from "@harrhy/teacms";
import type {
  SitePluginDefinition,
  SitePluginOrbClient,
} from "@harrhy/teacms/plugins";
import type { HubEnv } from "../env.ts";
import { spanCurrentLog } from "../logging.ts";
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
import { refPlugin } from "./ref/index.tsx";
import { RefOrb } from "./ref/orb.ts";
import { andrewRisoPlugin } from "./riso/index.tsx";
import { RisoImagePublic } from "./riso/ssr.tsx";

export type { GuestbookEntryRow };

export const ALL_SITE_PLUGINS: SitePluginDefinition[] = [
  andrewRisoPlugin,
  analyticsPlugin,
  contactFormPlugin,
  guestbookPlugin,
  eightMbPlugin,
  refPlugin,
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
};

export interface PublicPluginRenderContext {
  routeId: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
}

export function PublicPluginComponent(
  handle: Handle<{
    name: string;
    props: Record<string, string>;
    ctx: PublicPluginRenderContext;
  }>,
) {
  return () => {
    const { name, props, ctx } = handle.props;
    if (name === "YouTube" || name === "AudioEmbed") {
      return <CoreMediaComponent name={name} props={props} />;
    }
    if (name === "RisoImage") return <RisoImagePublic props={props} />;
    if (name === "ContactForm") {
      return <ContactFormPublic props={props} ctx={ctx} />;
    }
    if (name === "Guestbook") {
      return <GuestbookPublic props={props} ctx={ctx} />;
    }
    if (name === "EightMb") return <EightMbPublic props={props} />;
    return null;
  };
}

export function createPluginOrbClient(
  env: HubEnv,
  siteId: SiteId,
  pluginId: string,
): SitePluginOrbClient {
  const stub = env.PLUGIN_ORBS.getByName(`site:${siteId}:plugin:${pluginId}`);

  return {
    readViews: () =>
      spanCurrentLog(
        `do.plugin.readViews`,
        {
          "peer.service": "do:PluginOrbObject",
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
          "peer.service": "do:PluginOrbObject",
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
          "peer.service": "do:PluginOrbObject",
          "span.kind": "client",
          "plugin.id": pluginId,
          "site.id": siteId,
        },
        () => stub.callPublicRpc(siteId, pluginId, method, arg, rateLimitKey),
      ),
  };
}
