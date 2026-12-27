import type { OrbDefinition, OrbMethodDef, OrbViewsMap } from "@harrhy/orbit";
import type { SiteId } from "@harrhy/teacms";
import type { SitePluginOrbClient } from "@harrhy/teacms/plugins";
import type { HubEnv } from "../env.ts";
import { pluginOrbNode, spanCurrentLog } from "../logging.ts";
import { ContactFormOrb } from "./contact-form/orb.ts";
import { GuestbookOrb } from "./guestbook/orb.ts";
import { LettersOrb } from "./letters/orb.ts";
import { RefOrb } from "./ref/orb.ts";
import { SlidesOrb } from "./slides/orb.ts";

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
