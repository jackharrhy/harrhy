import { AtprotoPdsClient, type PdsSession } from "@harrhy/atproto";
import type { JsonObject, PdsBridge } from "@harrhy/orbit";
import type { OrbitDirectoryCell } from "./cells/directory-cell.ts";
import type { PluginSpaceCell } from "./cells/plugin-space-cell.ts";
import type { SiteSpaceCell } from "./cells/site-space-cell.ts";
import type { SpaceCell } from "./cells/space-cell.ts";

export interface HubEnv {
  SITE_SPACES: DurableObjectNamespace<SiteSpaceCell>;
  SPACE_CELLS: DurableObjectNamespace<SpaceCell>;
  ORBIT_DIRECTORY: DurableObjectNamespace<OrbitDirectoryCell>;
  PLUGIN_SPACES: DurableObjectNamespace<PluginSpaceCell>;
  MEDIA_BUCKET: R2Bucket;
  ASSETS: Fetcher;
  ORBIT_PDS_URL?: string;
  ORBIT_HANDLE_DOMAIN?: string;
  ORBIT_SESSION_SECRET?: string;
  ORBIT_DEV_LOCAL_PDS?: string;
  ORBIT_HUB_OWNER_DID?: string;
  JACKHARRHY_LASTFM_API_KEY?: string;
  WORLD_SERVER_URL?: string;
  WORLD_CLIENT_URL?: string;
}

export type HostTarget =
  | { app: "auth" }
  | { app: "cms" }
  | { app: "clank" }
  | { app: "garden" }
  | { app: "site"; siteId: "andrew" | "luke" };

export function getLocalDomain(env: HubEnv): string {
  return env.ORBIT_HANDLE_DOMAIN ?? "harrhy.xyz";
}

export function getSessionSecret(env: HubEnv): string {
  return env.ORBIT_SESSION_SECRET ?? "orbit-dev-secret-do-not-use-in-prod";
}

export function isDevLocalPds(env: HubEnv): boolean {
  return env.ORBIT_DEV_LOCAL_PDS === "1" || !env.ORBIT_PDS_URL;
}

export function devDidForShortName(name: string, localDomain: string): string {
  const handle = `${name}.${localDomain}`.toLowerCase();
  const slug = handle.replace(/[^a-z0-9]+/g, "").slice(0, 20);
  return `did:plc:orbitdev${slug}`;
}

export function getOperatorDid(env: HubEnv): string {
  return (
    env.ORBIT_HUB_OWNER_DID ?? devDidForShortName("jack", getLocalDomain(env))
  );
}

function getBaseDomainForRequest(url: URL, env: HubEnv): string {
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    return "localhost";
  }
  return getLocalDomain(env);
}

/**
 * Shared cookie domain for `*.localhost` (dev) or `*.harrhy.xyz` (prod).
 * Returns `undefined` for custom external domains (e.g. `jackharrhy.com`)
 * so their cookie is scoped strictly to that custom domain.
 */
export function getCookieDomain(url: URL, env: HubEnv): string | undefined {
  const host = url.hostname.toLowerCase();
  // Single-label `localhost` is a Public Suffix in browsers (cannot hold Domain=localhost).
  // Use host-only cookies + signed `/bounce` -> `/_auth/callback` on `*.localhost` and custom domains.
  if (host === "localhost" || host.endsWith(".localhost")) {
    return undefined;
  }
  const local = getLocalDomain(env).toLowerCase();
  if (host === local || host.endsWith(`.${local}`)) {
    return local;
  }
  return undefined;
}

export function buildSubdomainOrigin(
  url: URL,
  env: HubEnv,
  sub: "auth" | "cms" | "clank" | "jack" | "andrew" | "luke",
): string {
  const base = getBaseDomainForRequest(url, env);
  const port = url.port ? `:${url.port}` : "";
  return `${url.protocol}//${sub}.${base}${port}`;
}

export function resolveHostTarget(url: URL): HostTarget {
  const host = url.hostname.toLowerCase();
  if (host.startsWith("auth.")) return { app: "auth" };
  if (host.startsWith("cms.") || host.startsWith("teacms.")) {
    return { app: "cms" };
  }
  if (host.startsWith("clank.")) return { app: "clank" };
  if (
    host.startsWith("andrew.") ||
    host === "andrewgossecomposer.com" ||
    host === "www.andrewgossecomposer.com"
  ) {
    return { app: "site", siteId: "andrew" };
  }
  if (host.startsWith("luke.") || host === "luke.jackharrhy.dev") {
    return { app: "site", siteId: "luke" };
  }
  return { app: "garden" };
}

export function makePdsBridge(env: HubEnv, session: PdsSession): PdsBridge {
  if (!isDevLocalPds(env) && env.ORBIT_PDS_URL) {
    return new AtprotoPdsClient({
      pdsUrl: env.ORBIT_PDS_URL,
      accessJwt: session.accessJwt,
    }).asBridge(session.did);
  }
  const dir = env.ORBIT_DIRECTORY.get(
    env.ORBIT_DIRECTORY.idFromName("default"),
  );
  return {
    async putRecord(collection, record, rkey) {
      const res = await dir.fetch("http://dir/dev-pds/put-record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          did: session.did,
          handle: session.handle,
          collection,
          record,
          rkey,
        }),
      });
      if (!res.ok) throw new Error(`Dev PDS putRecord failed (${res.status})`);
      return (await res.json()) as { uri: string; cid: string; rkey: string };
    },
    async listRecords(collection, did) {
      const u = new URL("http://dir/dev-pds/list-records");
      u.searchParams.set("collection", collection);
      if (did) u.searchParams.set("did", did);
      const res = await dir.fetch(u.href);
      if (!res.ok) return [];
      const data = (await res.json()) as {
        records: Array<{ uri: string; cid: string; value: JsonObject }>;
      };
      return data.records;
    },
    async uploadBlob(bytes, mimeType) {
      return {
        cid: `bafydev${Date.now().toString(36)}`,
        mimeType,
        size: bytes.byteLength,
      };
    },
  };
}
