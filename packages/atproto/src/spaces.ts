import { createSsrfSafeFetch } from "./ssrf.ts";
import { verifySignature } from "@atproto/crypto";
import { Client, type Agent, type DidString } from "@atproto/lex-client";
import {
  SpaceClient,
  SpaceManager,
  SpaceReader,
  delegationTokenProviderFor,
  listSpaces,
  managedspace,
  memberspace,
  personalspace,
} from "@atproto/lex-space";
import {
  BLOG_ENTRY_COLLECTION,
  SITE_PAGE_COLLECTION,
  SITE_SPACE_TYPE,
  buildBlogEntryRecord,
  buildSitePageSpaceRecord,
  teacmsSiteSpace,
} from "./lexicons.ts";
import {
  extractAtprotoSigningDidKey,
  resolveDidDocument,
  resolvePdsEndpoint,
  type PdsRecordResult,
} from "./pds.ts";

export {
  Client,
  SpaceClient,
  SpaceManager,
  SpaceReader,
  delegationTokenProviderFor,
  listSpaces,
  managedspace,
  memberspace,
  personalspace,
  type Agent,
  type DidString,
};

export interface ParsedSpaceRef {
  uri: string;
  authority: string;
  spaceType: string;
  skey: string;
}

/**
 * Parses an ATProto Space URI:
 * `at:space/{authority}/{spaceType}/{skey}`
 */
export function parseSpaceUri(uri: string): ParsedSpaceRef | null {
  if (!uri.startsWith("at:space/")) return null;
  const parts = uri.slice("at:space/".length).split("/");
  if (parts.length !== 3) return null;
  const [authority, spaceType, skey] = parts;
  if (!authority?.startsWith("did:") || !spaceType || !skey) return null;
  return { uri, authority, spaceType, skey };
}

export function formatSiteSpaceUri(
  authorityDid: string,
  siteId: string,
): string {
  return `at:space/${authorityDid}/${SITE_SPACE_TYPE}/${siteId}`;
}

export interface EnsureSiteSpaceOptions {
  authority: DidString;
  skey: string;
  /** When provided, creates a `managedspace` delegating `checkAccess` to this `did#serviceId`. */
  managingApp?: string;
}

/**
 * Opens the TeaCMS ATProto Space (`xyz.harrhy.teacms.site`) for `skey`,
 * creating it with either `managedspace` or `personalspace` policy if absent.
 */
export async function ensureSiteAtprotoSpace(
  agent: Agent,
  options: EnsureSiteSpaceOptions,
): Promise<SpaceClient<typeof teacmsSiteSpace>> {
  const client = new Client(agent);
  const { spaces } = await client.call(listSpaces, {
    spaceType: teacmsSiteSpace.$spaceType,
    spaceDid: options.authority,
  });
  const expectedSpaceUri = formatSiteSpaceUri(options.authority, options.skey);
  const exists = spaces.some((s) => s.space === expectedSpaceUri);

  if (!exists) {
    const policy = options.managingApp
      ? managedspace.policy.$build({
          managingApp: options.managingApp,
          publishPolicy: true,
        })
      : personalspace.policy.$build({});
    return SpaceClient.createSpace(
      agent,
      teacmsSiteSpace,
      {
        skey: options.skey,
        policy,
      },
      { safeFetch: createSsrfSafeFetch() },
    );
  }

  return SpaceClient.openSpace(
    teacmsSiteSpace,
    { authority: options.authority, skey: options.skey },
    { agent, safeFetch: createSsrfSafeFetch() },
  );
}

export async function putSitePageInSpace(
  space: SpaceClient<typeof teacmsSiteSpace>,
  input: {
    rkey: string;
    path: string;
    title: string;
    content: string;
    subtitle?: string;
    ogImage?: string;
    customLayout?: string;
    visibility?: "public" | "private";
    theme?: string;
    createdAt?: string;
  },
): Promise<PdsRecordResult> {
  const record = buildSitePageSpaceRecord(input);
  const res = await space.put(record, { rkey: input.rkey });
  return {
    uri: res.uri,
    cid: res.cid,
    rkey: input.rkey,
  };
}

export async function deleteSitePageInSpace(
  space: SpaceClient<typeof teacmsSiteSpace>,
  rkey: string,
): Promise<void> {
  await space.delete(SITE_PAGE_COLLECTION, { rkey });
}

export async function listSitePagesInSpace(
  space: SpaceClient<typeof teacmsSiteSpace>,
  repo?: DidString,
) {
  const { records } = await space.list(SITE_PAGE_COLLECTION, {
    repo,
    limit: 100,
  });
  return records;
}

/**
 * High-level sync adapter used by TeaCMS / Hub so Sites can publish public pages
 * to a user's public ATProto repo AND mirror private pages to an ATProto Space
 * (while seamlessly swapping in a local dev PDS store in `hub:dev`).
 */
export interface SiteAtprotoSync {
  putPublicPage(input: {
    rkey: string;
    collection?: string;
    title: string;
    content: string;
    subtitle?: string;
    path?: string;
    ogImage?: string;
    customLayout?: string;
    createdAt?: string;
  }): Promise<PdsRecordResult>;
  putPrivateSpacePage(input: {
    siteId: string;
    rkey: string;
    path: string;
    title: string;
    content: string;
    subtitle?: string;
    ogImage?: string;
    customLayout?: string;
    theme?: string;
    createdAt?: string;
  }): Promise<PdsRecordResult>;
  deletePrivateSpacePage?(siteId: string, rkey: string): Promise<void>;
}

/**
 * Creates a real OAuth-backed `SiteAtprotoSync` using `@atproto/lex-client`
 * for public blog entries and `@atproto/lex-space` for private site pages.
 */
export function createOAuthSiteAtprotoSync(options: {
  agent: Agent;
  authorityDid: DidString;
  managingApp?: string;
}): SiteAtprotoSync {
  const lexClient = new Client(options.agent);

  return {
    async putPublicPage(input) {
      const collection = (input.collection ??
        BLOG_ENTRY_COLLECTION) as `${string}.${string}.${string}`;
      const record = {
        ...buildBlogEntryRecord({
          title: input.title,
          content: input.content,
          subtitle: input.subtitle,
          path: input.path,
          ogImage: input.ogImage,
          customLayout: input.customLayout,
          createdAt: input.createdAt,
        }),
        $type: collection,
      };
      const res = await lexClient.putRecord(record, input.rkey);
      return {
        uri: res.body.uri,
        cid: res.body.cid,
        rkey: input.rkey,
      };
    },

    async putPrivateSpacePage(input) {
      const space = await ensureSiteAtprotoSpace(options.agent, {
        authority: options.authorityDid,
        skey: input.siteId,
        managingApp: options.managingApp,
      });
      return putSitePageInSpace(space, {
        rkey: input.rkey,
        path: input.path,
        title: input.title,
        content: input.content,
        subtitle: input.subtitle,
        ogImage: input.ogImage,
        customLayout: input.customLayout,
        visibility: "private",
        theme: input.theme,
        createdAt: input.createdAt,
      });
    },

    async deletePrivateSpacePage(siteId, rkey) {
      const space = await ensureSiteAtprotoSpace(options.agent, {
        authority: options.authorityDid,
        skey: siteId,
        managingApp: options.managingApp,
      });
      await deleteSitePageInSpace(space, rkey);
    },
  };
}

function fromBase64Url(input: string): Uint8Array {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface VerifyServiceAuthOptions {
  expectedIss: string | readonly string[];
  expectedAud: string;
  expectedLxm?: string;
  resolveDidKey?: (did: string) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  nowSeconds?: number;
}

export function didWebFromEndpoint(endpointUrl: string): string | null {
  try {
    const parsed = new URL(endpointUrl);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    const authority = parsed.port
      ? `${parsed.hostname}:${parsed.port}`
      : parsed.hostname;
    return `did:web:${encodeURIComponent(authority)}`;
  } catch {
    return null;
  }
}

/**
 * Resolves the trusted issuer DIDs for a `managedspace.checkAccess` call:
 * both `authorityDid` (when the PDS signs via the user's identity key) and the
 * `did:web` of the authority's declared `#atproto_pds` host (when the Space host
 * signs with its own service DID).
 */
export async function resolveExpectedCheckAccessIssuers(
  authorityDid: string,
  options?: {
    plcDirectoryUrl?: string;
    fetchImpl?: typeof fetch;
    extraIssuers?: readonly (string | undefined)[];
  },
): Promise<string[]> {
  const issuers = new Set<string>([authorityDid]);
  for (const extra of options?.extraIssuers ?? []) {
    if (extra) issuers.add(extra);
  }
  const pds = await resolvePdsEndpoint(authorityDid, {
    plcDirectoryUrl: options?.plcDirectoryUrl,
    fetchImpl: options?.fetchImpl,
  }).catch(() => null);
  const pdsDid = pds?.pdsUrl ? didWebFromEndpoint(pds.pdsUrl) : null;
  if (pdsDid) issuers.add(pdsDid);
  return [...issuers];
}

/**
 * Verifies an ATProto inter-service auth JWT (`Authorization: Bearer <jwt>`)
 * signed by one of `expectedIss`'s `#atproto` DID signing keys (`ES256` or `ES256K`).
 */
export async function verifyAtprotoServiceAuthJwt(
  authorizationHeader: string | null,
  options: VerifyServiceAuthOptions,
): Promise<boolean> {
  if (!authorizationHeader?.startsWith("Bearer ")) return false;
  const token = authorizationHeader.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [headerPart, payloadPart, sigPart] = parts as [string, string, string];
  try {
    const header = JSON.parse(
      new TextDecoder().decode(fromBase64Url(headerPart)),
    ) as { alg?: string; typ?: string };
    const payload = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payloadPart)),
    ) as {
      iss?: string;
      aud?: string;
      lxm?: string;
      exp?: number;
      iat?: number;
    };
    if (!header.alg || (header.alg !== "ES256" && header.alg !== "ES256K")) {
      return false;
    }
    const allowedIssuers = Array.isArray(options.expectedIss)
      ? options.expectedIss
      : [options.expectedIss];
    if (!payload.iss || !allowedIssuers.includes(payload.iss)) return false;
    const expectedAudBare = options.expectedAud.split("#")[0];
    if (
      payload.aud !== options.expectedAud &&
      payload.aud !== expectedAudBare
    ) {
      return false;
    }
    if (options.expectedLxm && payload.lxm !== options.expectedLxm) {
      return false;
    }
    const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= now - 30) {
      return false;
    }
    if (typeof payload.iat === "number" && payload.iat > now + 60) {
      return false;
    }

    const didKey = options.resolveDidKey
      ? await options.resolveDidKey(payload.iss)
      : await resolveDidDocument(payload.iss, {
          fetchImpl: options.fetchImpl,
        }).then((doc) => (doc ? extractAtprotoSigningDidKey(doc) : null));
    if (!didKey) return false;

    const signingInput = new TextEncoder().encode(
      `${headerPart}.${payloadPart}`,
    );
    const sigBytes = fromBase64Url(sigPart);
    return await verifySignature(didKey, signingInput, sigBytes, {
      jwtAlg: header.alg,
      allowMalleableSig: true,
    });
  } catch {
    return false;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export interface ManagedSpaceAccessDecision {
  read: boolean;
  write: boolean;
}

/**
 * Handles `GET /xrpc/com.atproto.managedspace.checkAccess` for spaces using
 * `com.atproto.managedspace.policy`.
 */
export async function handleManagedSpaceCheckAccess(
  request: Request,
  options: {
    verifyServiceAuth?: (
      authorizationHeader: string | null,
      space: ParsedSpaceRef,
    ) => Promise<boolean> | boolean;
    checkAccess: (query: {
      space: ParsedSpaceRef;
      repo: string;
      clientId?: string;
    }) => Promise<ManagedSpaceAccessDecision> | ManagedSpaceAccessDecision;
  },
): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json(
      { error: "MethodNotAllowed", message: "Expected GET" },
      { status: 405 },
    );
  }
  const url = new URL(request.url);
  const rawSpace = url.searchParams.get("space") ?? "";
  const repo = url.searchParams.get("repo") ?? "";
  const clientId = url.searchParams.get("client_id") ?? undefined;
  const parsed = parseSpaceUri(rawSpace);
  if (!parsed || !repo.startsWith("did:")) {
    return Response.json(
      {
        error: "InvalidRequest",
        message: "Valid 'space' URI and 'repo' DID are required",
      },
      { status: 400 },
    );
  }
  if (options.verifyServiceAuth) {
    const ok = await options.verifyServiceAuth(
      request.headers.get("Authorization"),
      parsed,
    );
    if (!ok) {
      return Response.json(
        { error: "AuthRequired", message: "Invalid service auth" },
        { status: 401 },
      );
    }
  }
  const decision = await options.checkAccess({
    space: parsed,
    repo,
    clientId,
  });
  return Response.json({
    read: decision.read,
    write: decision.write,
  });
}

export interface SpaceUpdateNotification {
  space: ParsedSpaceRef;
  token: string;
  repo?: string;
  repoRev?: string;
  rev?: string;
  prev?: string;
  expired?: boolean;
  deleted?: boolean;
  raw: Record<string, unknown>;
}

/**
 * Handles `POST /xrpc/com.atproto.space.confirmRegistration` by checking the
 * opaque per-space notification token and echoing back the `challenge`.
 */
export async function handleSpaceConfirmRegistration(
  request: Request,
  getExpectedToken: (
    space: ParsedSpaceRef,
  ) => Promise<string | null> | string | null,
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "MethodNotAllowed" }, { status: 405 });
  }
  let body: { token?: string; space?: string; challenge?: string };
  try {
    body = (await request.json()) as {
      token?: string;
      space?: string;
      challenge?: string;
    };
  } catch {
    return Response.json({ error: "InvalidRequest" }, { status: 400 });
  }
  const parsed = parseSpaceUri(body.space ?? "");
  if (!parsed || !body.token || !body.challenge) {
    return Response.json(
      {
        error: "InvalidRequest",
        message: "Missing space, token, or challenge",
      },
      { status: 400 },
    );
  }
  const expected = await getExpectedToken(parsed);
  if (!expected || !timingSafeStringEqual(body.token, expected)) {
    return Response.json(
      { error: "Unauthorized", message: "Unknown registration token" },
      { status: 401 },
    );
  }
  return Response.json({ challenge: body.challenge });
}

/**
 * Handles `POST /xrpc/com.atproto.space.notifySpaceUpdate` webhook prompts from
 * a Space host so a Cloudflare Worker can wake the target Orb and pull changes.
 */
export async function handleSpaceUpdateNotification(
  request: Request,
  options: {
    getExpectedToken: (
      space: ParsedSpaceRef,
    ) => Promise<string | null> | string | null;
    onUpdate: (event: SpaceUpdateNotification) => Promise<void> | void;
  },
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "MethodNotAllowed" }, { status: 405 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "InvalidRequest" }, { status: 400 });
  }
  const spaceStr = typeof body.space === "string" ? body.space : "";
  const token = typeof body.token === "string" ? body.token : "";
  const parsed = parseSpaceUri(spaceStr);
  if (!parsed || !token) {
    return Response.json(
      { error: "InvalidRequest", message: "Missing space or token" },
      { status: 400 },
    );
  }
  const expected = await options.getExpectedToken(parsed);
  if (!expected || !timingSafeStringEqual(token, expected)) {
    return Response.json(
      { error: "Unauthorized", message: "Unknown registration token" },
      { status: 401 },
    );
  }
  await options.onUpdate({
    space: parsed,
    token,
    repo: typeof body.repo === "string" ? body.repo : undefined,
    repoRev: typeof body.repoRev === "string" ? body.repoRev : undefined,
    rev: typeof body.rev === "string" ? body.rev : undefined,
    prev: typeof body.prev === "string" ? body.prev : undefined,
    expired: body.expired === true,
    deleted: body.deleted === true,
    raw: body,
  });
  return Response.json({ ok: true });
}
