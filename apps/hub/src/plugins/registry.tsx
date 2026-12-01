import type { RemixNode } from "remix/component";
import type {
  SpaceDefinition,
  SpaceMethodDef,
  SpaceViewsMap,
} from "@harrhy/orbit";
import type { SiteId } from "@harrhy/teacms";
import type {
  SitePluginDefinition,
  SitePluginSpaceClient,
} from "@harrhy/teacms/plugins";
import type { HubEnv } from "../env.ts";
import { renderCoreMediaComponent } from "../views/core-components.tsx";
import { eightMbPlugin } from "./8mb/index.tsx";
import { renderEightMbPublic } from "./8mb/ssr.tsx";
import { contactFormPlugin } from "./contact-form/index.tsx";
import { ContactFormSpace } from "./contact-form/space.ts";
import { renderContactFormPublic } from "./contact-form/ssr.tsx";
import { guestbookPlugin } from "./guestbook/index.tsx";
import { GuestbookSpace, type GuestbookEntryRow } from "./guestbook/space.ts";
import { renderGuestbookPublic } from "./guestbook/ssr.tsx";
import { andrewRisoPlugin } from "./riso/index.tsx";
import { renderRisoImagePublic } from "./riso/ssr.tsx";

export type { GuestbookEntryRow };

export const ALL_SITE_PLUGINS: SitePluginDefinition[] = [
  andrewRisoPlugin,
  contactFormPlugin,
  guestbookPlugin,
  eightMbPlugin,
];

export const PLUGIN_SPACE_BY_ID: Record<
  string,
  SpaceDefinition<SpaceViewsMap, Record<string, SpaceMethodDef>>
> = {
  "contact-form": ContactFormSpace as unknown as SpaceDefinition<
    SpaceViewsMap,
    Record<string, SpaceMethodDef>
  >,
  guestbook: GuestbookSpace as unknown as SpaceDefinition<
    SpaceViewsMap,
    Record<string, SpaceMethodDef>
  >,
};

export interface PublicPluginRenderContext {
  routeId: string;
  searchParams?: URLSearchParams;
  guestbookEntries?: GuestbookEntryRow[];
}

export function renderPublicPluginComponent(
  name: string,
  props: Record<string, string>,
  ctx: PublicPluginRenderContext,
): RemixNode | null {
  const core = renderCoreMediaComponent(name, props);
  if (core !== null) return core;
  if (name === "RisoImage") return renderRisoImagePublic(props);
  if (name === "ContactForm") return renderContactFormPublic(props, ctx);
  if (name === "Guestbook") return renderGuestbookPublic(props, ctx);
  if (name === "EightMb") return renderEightMbPublic(props);
  return null;
}

export function createPluginSpaceClient(
  env: HubEnv,
  siteId: SiteId,
  pluginId: string,
): SitePluginSpaceClient {
  const stub = env.PLUGIN_SPACES.get(
    env.PLUGIN_SPACES.idFromName(`site:${siteId}:plugin:${pluginId}`),
  );
  const qs = `siteId=${encodeURIComponent(siteId)}&pluginId=${encodeURIComponent(pluginId)}`;

  return {
    async readViews() {
      const res = await stub.fetch(`https://plugin.internal/views?${qs}`);
      if (!res.ok) return {};
      const data = (await res.json()) as { views?: Record<string, unknown> };
      return data.views ?? {};
    },

    async callRpc(session, method, arg = {}) {
      const res = await stub.fetch(`https://plugin.internal/rpc?${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: { did: session.did, handle: session.handle },
          session,
          method,
          arg,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      return {
        ok: res.ok && Boolean(data.ok),
        status: res.status,
        result: data.result,
        error: data.error,
      };
    },

    async callPublicRpc(method, arg = {}, rateLimitKey = "global") {
      const res = await stub.fetch(`https://plugin.internal/public-rpc?${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, arg, rateLimitKey }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      return {
        ok: res.ok && Boolean(data.ok),
        status: res.status,
        result: data.result,
        error: data.error,
      };
    },
  };
}
