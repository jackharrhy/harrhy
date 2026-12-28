import {
  AtprotoPdsClient,
  BLOG_ENTRY_COLLECTION,
  SITE_PAGE_COLLECTION,
  SITE_SPACE_TYPE,
  buildBlogEntryRecord,
  buildSitePageSpaceRecord,
  createAtprotoOAuthClient,
  createJsonKvSessionStore,
  createJsonKvStateStore,
  createOAuthSiteAtprotoSync,
  type AsyncKvAdapter,
  type AtprotoJsonObject,
  type DidString,
  type OAuthClient,
  type PdsSession,
  type SiteAtprotoSync,
} from "@harrhy/atproto";
import { isDevLocalPds, isLocalHostname, type HubEnv } from "./env.ts";
import { getAuthStoreStub } from "./orb-bindings.gen.ts";

export function createAuthStoreKv(env: HubEnv): AsyncKvAdapter {
  const store = getAuthStoreStub(env);
  return {
    get: (key) => store.kvGet(key),
    put: (key, value) => store.kvPut(key, value),
    del: (key) => store.kvDel(key),
    take: (key) => store.kvTake(key),
  };
}

export function createHubOAuthClient(env: HubEnv, origin: string): OAuthClient {
  const kv = createAuthStoreKv(env);
  const handleResolver =
    env.ATPROTO_HANDLE_RESOLVER ?? env.ORBIT_PDS_URL ?? "https://bsky.social";
  const parsedOrigin = new URL(origin);
  const allowHttp =
    parsedOrigin.protocol === "http:" && isLocalHostname(parsedOrigin.hostname);
  return createAtprotoOAuthClient({
    origin,
    handleResolver,
    stateStore: createJsonKvStateStore(kv),
    sessionStore: createJsonKvSessionStore(kv),
    allowHttp,
  });
}

/**
 * Builds the `SiteAtprotoSync` adapter for a signed-in session:
 * - In dev mode (`ORBIT_DEV_LOCAL_PDS=1`), writes both public records and
 *   private ATProto Space records via `AuthStoreOrbObject` native DO RPC.
 * - For OAuth sessions, uses official `@atproto/lex-client` + `@atproto/lex-space`.
 * - For legacy password sessions against a real PDS, syncs public records via `AtprotoPdsClient`.
 */
export async function resolveSiteAtprotoSync(
  env: HubEnv,
  session: PdsSession,
  authOrigin: string,
): Promise<SiteAtprotoSync | null> {
  if (isDevLocalPds(env)) {
    const store = getAuthStoreStub(env);
    return {
      async putPublicPage(input) {
        const collection = input.collection ?? BLOG_ENTRY_COLLECTION;
        const record = buildBlogEntryRecord({
          collection,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          path: input.path,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          createdAt: input.createdAt,
        });
        return store.devPdsPutRecord({
          did: session.did,
          handle: session.handle,
          collection,
          record,
          rkey: input.rkey,
        });
      },

      async putPrivateSpacePage(input) {
        const record = buildSitePageSpaceRecord({
          path: input.path,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          visibility: "private",
          theme: input.theme,
          createdAt: input.createdAt,
        }) as unknown as AtprotoJsonObject;
        return store.devPdsSpacePutRecord({
          authority: session.did,
          spaceType: SITE_SPACE_TYPE,
          skey: input.siteId,
          author: session.did,
          collection: SITE_PAGE_COLLECTION,
          rkey: input.rkey,
          record,
        });
      },

      async deletePrivateSpacePage(siteId, rkey) {
        await store.devPdsSpaceDeleteRecord({
          authority: session.did,
          spaceType: SITE_SPACE_TYPE,
          skey: siteId,
          collection: SITE_PAGE_COLLECTION,
          rkey,
        });
      },
    };
  }

  if (session.authMode === "oauth") {
    const oauth = createHubOAuthClient(env, authOrigin);
    const oauthSession = await oauth.restore(session.did);
    return createOAuthSiteAtprotoSync({
      agent: oauthSession,
      authorityDid: session.did as DidString,
      managingApp: env.ATPROTO_MANAGING_APP_DID,
    });
  }

  if (env.ORBIT_PDS_URL) {
    const tokenKey = `pds-session-tokens:${session.did}`;
    const authKv = env.AUTH_STORE ? createAuthStoreKv(env) : null;
    let accessJwt = session.accessJwt;
    let refreshJwt = session.refreshJwt;
    if (authKv) {
      try {
        const storedRaw = await authKv.get(tokenKey);
        if (storedRaw) {
          const stored = JSON.parse(storedRaw) as {
            accessJwt?: string;
            refreshJwt?: string;
          };
          if (stored.accessJwt) accessJwt = stored.accessJwt;
          if (stored.refreshJwt) refreshJwt = stored.refreshJwt;
        }
      } catch {
        // Fall back to tokens in the session cookie.
      }
    }
    if (!accessJwt && !refreshJwt) {
      return null;
    }
    const client = new AtprotoPdsClient({
      pdsUrl: session.pdsUrl || env.ORBIT_PDS_URL,
      accessJwt,
      refreshJwt,
      onSessionRefresh: authKv
        ? async (tokens) => {
            await authKv.put(
              tokenKey,
              JSON.stringify({
                accessJwt: tokens.accessJwt,
                refreshJwt: tokens.refreshJwt,
                updatedAt: Date.now(),
              }),
            );
          }
        : undefined,
    });
    return {
      async putPublicPage(input) {
        const collection = input.collection ?? BLOG_ENTRY_COLLECTION;
        const record = buildBlogEntryRecord({
          collection,
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          path: input.path,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          createdAt: input.createdAt,
        });
        return client.putRecord(session.did, collection, record, input.rkey);
      },
      async putPrivateSpacePage() {
        throw new Error(
          "Private ATProto Space sync requires OAuth sign-in (app passwords cannot access ATProto Spaces)",
        );
      },
    };
  }

  return null;
}
