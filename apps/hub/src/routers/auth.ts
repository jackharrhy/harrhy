import { csp } from "remix/middleware/csp";
import { formData } from "remix/middleware/form-data";
import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { currentLog } from "@harrhy/logger";
import {
  AtprotoPdsClient,
  buildAuthNonceCookie,
  buildClearAuthNonceCookie,
  buildClearSessionCookies,
  buildOAuthClientMetadata,
  buildSessionCookie,
  encodeBoundOAuthState,
  generateAuthNonce,
  handleManagedSpaceCheckAccess,
  handleSpaceConfirmRegistration,
  handleSpaceUpdateNotification,
  isSafeRelativeRedirectPath,
  normalizeHandleInput,
  readAuthNonceCookie,
  resolveExpectedCheckAccessIssuers,
  resolvePdsEndpoint,
  sealAuthBounce,
  sealSession,
  sessionCookieName,
  SITE_SPACE_TYPE,
  verifyAtprotoServiceAuthJwt,
  verifyBoundOAuthState,
  type AsyncKvAdapter,
  type OAuthClient,
  type PdsSession,
} from "@harrhy/atproto";
import {
  buildJwksDocument,
  buildOidcDiscovery,
} from "../shared/oidc-issuer.ts";
import {
  handleOAuthAuthorizeGet,
  handleOAuthAuthorizePost,
  handleOAuthRegister,
  handleOAuthRevoke,
  handleOAuthServerMetadata,
  handleOAuthToken,
  oauthCorsMiddleware,
  oauthCorsPreflight,
  sealCliLoginCsrfToken,
  verifyCliLoginCsrfToken,
  type OAuthAuthorizePageProps,
} from "../shared/oauth-as.ts";
import {
  accountAliasKvKey,
  adminUpdatePdsPassword,
  verifyLegacyPasswordHash,
  type AccountAliasRecord,
} from "../shared/legacy-password.ts";
import type {
  PasswordResetLinkResult,
  ProvisionedAccountResult,
} from "../orbs/auth-admin-orb.ts";
import type {
  PasswordResetRecord,
  PdsAdminAccountInfo,
} from "../shared/pds-admin.ts";
import { formatUserErrorWithRef, warnCurrentLog } from "../logging.ts";
import { clientAddress } from "../shared/request-ip.ts";

const AUTH_RATE_WINDOW_MS = 5 * 60_000;
const MAX_AUTH_RATE_ENTRIES = 4096;
const AUTH_RATE_LIMITS = {
  login: 20,
  claim: 15,
  oauth: 20,
  reset: 10,
} as const;
const RESERVED_HANDLES = new Set([
  "auth",
  "api",
  "teacms",
  "infra",
  "pds",
  "4orm",
  "plow",
  "map",
  "ref",
  "lists",
  "artbin",
  "ui",
  "www",
  "s3",
  "mail",
  "admin",
  "root",
]);
const PUBLIC_HANDLE_RESOLVER_URL = "https://public.api.bsky.app";
const authRateWindows = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(
  bucket: keyof typeof AUTH_RATE_LIMITS,
  request: Request,
  nowMs = Date.now(),
): Response | null {
  const ip = clientAddress(request) || "unknown";
  const key = `${bucket}:${ip}`;
  const limit = AUTH_RATE_LIMITS[bucket];
  const entry = authRateWindows.get(key);
  if (!entry || nowMs >= entry.resetAt) {
    if (authRateWindows.size >= 1000) {
      for (const [k, v] of authRateWindows) {
        if (nowMs >= v.resetAt) authRateWindows.delete(k);
      }
      while (authRateWindows.size >= MAX_AUTH_RATE_ENTRIES) {
        const oldest = authRateWindows.keys().next().value;
        if (oldest === undefined) break;
        authRateWindows.delete(oldest);
      }
    }
    authRateWindows.set(key, {
      count: 1,
      resetAt: nowMs + AUTH_RATE_WINDOW_MS,
    });
    return null;
  }
  entry.count += 1;
  if (entry.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000));
    return new Response("Too many requests. Please try again later.", {
      status: 429,
      headers: { "Retry-After": String(retryAfter) },
    });
  }
  return null;
}

export function resetAuthRateLimits(): void {
  authRateWindows.clear();
}

function stripSessionTokens(session: PdsSession): PdsSession {
  return {
    ...session,
    accessJwt: "",
    refreshJwt: "",
  };
}

class UserFacingAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingAuthError";
  }
}

function toSafeAuthErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof UserFacingAuthError) return err.message;
  if (err instanceof Error) {
    const msg = err.message;
    // Allowlist safe, user-actionable PDS/validation messages; hide all runtime internals
    if (
      /^(Invalid identifier or password|Handle is required|Invalid invite code|Handle already taken|Handle not available|Invalid handle|Email already taken|Password)/i.test(
        msg,
      )
    ) {
      return msg;
    }
  }
  return formatUserErrorWithRef(fallback);
}

export interface AuthRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getLocalDomain(): string;
  getSessionSecret(): string;
  getCookieDomain(url: URL): string | undefined;
  getDefaultAfterLoginUrl(url: URL): string;
  isAllowedBounceOrigin?(origin: string, url: URL): boolean;
  isDevLocalPds(): boolean;
  getPdsUrl(): string | undefined;
  getPdsAdminPassword?(): string | undefined;
  getOidcSigningJwk?(): string | undefined;
  getOidcPreviousPublicJwks?(): string | undefined;
  getOperatorDid?(): string | null;
  createOAuthClient(origin: string): OAuthClient;
  createDevSession(handle: string, password: string): Promise<PdsSession>;
  renderLoginHtml(props: {
    localDomain: string;
    next: string;
    error?: string;
    devLocalPds: boolean;
  }): Promise<Response>;
  renderClaimHtml(props: {
    localDomain: string;
    error?: string;
  }): Promise<Response>;
  renderCliAuthorizeHtml?(props: {
    handle: string;
    did: string;
    port: number;
    state: string;
    csrfToken: string;
  }): Promise<Response>;
  renderOAuthAuthorizeHtml?(props: OAuthAuthorizePageProps): Promise<Response>;
  renderAccountHomeHtml?(props: {
    session: PdsSession;
    url: URL;
  }): Promise<Response>;
  renderManageAccountsHtml?(props: {
    operatorHandle: string;
    localDomain: string;
    accounts: readonly PdsAdminAccountInfo[];
    csrfToken: string;
    requestUrl: string;
    generatedLink?: {
      handle: string;
      url: string;
      createdNew?: boolean;
    } | null;
    error?: string | null;
  }): Promise<Response>;
  renderResetPasswordHtml?(props: {
    handle: string | null;
    token: string;
    error?: string | null;
    invalid?: boolean;
  }): Promise<Response>;
  authAdminOrb?: {
    listAccounts(): Promise<PdsAdminAccountInfo[]>;
    provisionAccount(
      input: { handle: string; email: string },
      createdByDid: string,
    ): Promise<ProvisionedAccountResult>;
    createPasswordResetLink(
      input: { did: string; handle: string },
      createdByDid: string,
    ): Promise<PasswordResetLinkResult>;
    lookupPasswordReset(token: string): Promise<PasswordResetRecord | null>;
    completePasswordReset(input: {
      token: string;
      password: string;
    }): Promise<{ did: string; handle: string } | null>;
  };
  getAuthKv?(): AsyncKvAdapter;
  resolveHandle?(handle: string): Promise<string | null>;
  getManagingAppDid?(): string | undefined;
  getSpaceHostDid?(): string | undefined;
  checkManagedSpaceAccess?(
    skey: string,
    repo: string,
  ): Promise<{ read: boolean; write: boolean } | null>;
}

const authRoutes = route({
  home: get("/"),
  loginForm: get("/login"),
  loginSubmit: post("/login"),
  oauthLogin: post("/oauth/login"),
  oauthCallback: get("/oauth/callback"),
  claimForm: get("/claim"),
  claimSubmit: post("/claim"),
  manageAccounts: get("/manage"),
  manageCreateAccount: post("/manage/accounts"),
  manageResetLink: post("/manage/accounts/reset-link"),
  resetPasswordForm: get("/reset/:token"),
  resetPasswordSubmit: post("/reset/:token"),
  logout: post("/logout"),
  bounce: get("/bounce"),
  cliLoginForm: get("/cli/login"),
  cliLoginSubmit: post("/cli/login"),
  cliWhoami: get("/cli/whoami"),
  oauthMeta: get("/.well-known/oauth-client-metadata.json"),
  oauthServerMeta: "/.well-known/oauth-authorization-server",
  oidcDiscovery: get("/.well-known/openid-configuration"),
  oidcJwks: get("/.well-known/jwks.json"),
  oauthRegister: "/oauth/register",
  oauthAuthorizeForm: get("/oauth/authorize"),
  oauthAuthorizeSubmit: post("/oauth/authorize"),
  oauthToken: "/oauth/token",
  oauthRevoke: "/oauth/revoke",
  xrpcCheckAccess: "/xrpc/com.atproto.managedspace.checkAccess",
  xrpcConfirmRegistration: "/xrpc/com.atproto.space.confirmRegistration",
  xrpcNotifySpaceUpdate: "/xrpc/com.atproto.space.notifySpaceUpdate",
});

const authCspMiddleware = csp({
  policy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "https:"],
    fontSrc: ["'self'", "data:"],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    frameAncestors: ["'none'"],
  },
});

const authFormDataMiddleware = formData({ suppressErrors: true });

export function createAuthRouter(deps: AuthRouterDeps) {
  const router = createRouter({
    middleware: [authCspMiddleware],
  });

  function allowBounceOrigin(candidateOrigin: string, url: URL): boolean {
    return deps.isAllowedBounceOrigin
      ? deps.isAllowedBounceOrigin(candidateOrigin, url)
      : candidateOrigin === url.origin;
  }

  function sanitizeNext(
    raw: string | null,
    fallback: string,
    url: URL,
  ): string {
    if (!raw) return fallback;
    if (isSafeRelativeRedirectPath(raw)) return raw;
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        allowBounceOrigin(parsed.origin, url)
      ) {
        return parsed.toString();
      }
    } catch {
      // Ignore malformed redirect URLs
    }
    return fallback;
  }

  async function finishSignIn(
    nextSession: PdsSession,
    url: URL,
    next: string,
    extraSetCookies?: readonly string[],
  ): Promise<Response> {
    const authMode = nextSession.authMode ?? "password";
    currentLog()?.set({
      "actor.did": nextSession.did,
      "auth.mode": authMode,
    });
    if (
      authMode === "password" &&
      nextSession.accessJwt &&
      nextSession.refreshJwt
    ) {
      const kv = deps.getAuthKv?.();
      if (kv) {
        // put() may be sync or async depending on the adapter.
        await Promise.resolve()
          .then(() =>
            kv.put(
              `pds-session-tokens:${nextSession.did}`,
              JSON.stringify({
                accessJwt: nextSession.accessJwt,
                refreshJwt: nextSession.refreshJwt,
                updatedAt: Date.now(),
              }),
            ),
          )
          .catch((err: unknown) => {
            warnCurrentLog("auth.persist_pds_tokens_failed", err, {
              "actor.did": nextSession.did,
            });
          });
      }
    }
    const secret = deps.getSessionSecret();
    const cookieSession = stripSessionTokens(nextSession);
    const sealed = await sealSession(cookieSession, secret);
    const cookieDomain = deps.getCookieDomain(url);
    const setCookie = buildSessionCookie(sealed, url.origin, {
      domain: cookieDomain,
    });

    // If redirecting to another allowed origin that doesn't share our cookie domain
    // (e.g. `*.localhost` in dev or custom domains like `jackharrhy.com`),
    // hand off via a signed 60s bounce token to `/_auth/callback`.
    let location = next;
    try {
      const targetUrl = new URL(next, url.origin);
      if (!allowBounceOrigin(targetUrl.origin, url)) {
        warnCurrentLog("auth.finish_signin_origin_rejected", undefined, {
          "auth.target_origin": targetUrl.origin,
        });
        location = deps.getDefaultAfterLoginUrl(url);
      } else {
        const sharesCookie =
          targetUrl.origin === url.origin ||
          Boolean(
            !url.origin.startsWith("https:") &&
            cookieDomain &&
            (targetUrl.hostname === cookieDomain ||
              targetUrl.hostname.endsWith(`.${cookieDomain}`)),
          );
        if (!sharesCookie) {
          const token = await sealAuthBounce(
            cookieSession,
            targetUrl.origin,
            secret,
            { authOrigin: url.origin },
          );
          const cb = new URL("/_auth/callback", targetUrl.origin);
          cb.searchParams.set("token", token);
          cb.searchParams.set(
            "next",
            `${targetUrl.pathname}${targetUrl.search}`,
          );
          location = cb.toString();
        }
      }
    } catch (err) {
      warnCurrentLog("auth.finish_signin_target_invalid", err);
    }

    const headers = new Headers({
      Location: location,
      "Set-Cookie": setCookie,
    });
    for (const extra of extraSetCookies ?? []) {
      headers.append("Set-Cookie", extra);
    }

    return new Response(null, {
      status: 303,
      headers,
    });
  }

  router.map(authRoutes, {
    actions: {
      async home({ request, url }) {
        const session = await deps.getSession(request);
        if (session && deps.renderAccountHomeHtml) {
          return deps.renderAccountHomeHtml({ session, url });
        }
        return Response.redirect(`${url.origin}/login`, 303);
      },

      oauthMeta({ url }) {
        return Response.json(buildOAuthClientMetadata(url.origin));
      },

      oauthServerMeta: {
        middleware: [oauthCorsMiddleware],
        handler({ request, url }) {
          if (request.method === "OPTIONS") return oauthCorsPreflight();
          if (request.method !== "GET" && request.method !== "HEAD") {
            return new Response("Method not allowed", { status: 405 });
          }
          return handleOAuthServerMetadata(url);
        },
      },

      oidcDiscovery({ url }) {
        return Response.json(buildOidcDiscovery(url.origin), {
          headers: { "Cache-Control": "public, max-age=3600" },
        });
      },

      oidcJwks() {
        const doc = buildJwksDocument(
          deps.getOidcSigningJwk?.(),
          deps.getOidcPreviousPublicJwks?.(),
        );
        if (doc.keys.length === 0) {
          return Response.json(
            { error: "OIDC signing key not configured" },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
        return Response.json(doc, {
          headers: { "Cache-Control": "public, max-age=300" },
        });
      },

      oauthRegister: {
        middleware: [oauthCorsMiddleware],
        handler({ request }) {
          if (request.method === "OPTIONS") return oauthCorsPreflight();
          if (request.method !== "POST") {
            return new Response("Method not allowed", { status: 405 });
          }
          return handleOAuthRegister(request, deps.getAuthKv?.());
        },
      },

      oauthAuthorizeForm({ request, url }) {
        return handleOAuthAuthorizeGet(request, url, deps);
      },

      oauthAuthorizeSubmit({ request, url }) {
        return handleOAuthAuthorizePost(request, url, deps);
      },

      oauthToken: {
        middleware: [oauthCorsMiddleware],
        handler({ request }) {
          if (request.method === "OPTIONS") return oauthCorsPreflight();
          if (request.method !== "POST") {
            return new Response("Method not allowed", { status: 405 });
          }
          return handleOAuthToken(
            request,
            deps.getAuthKv?.(),
            deps.getSessionSecret(),
          );
        },
      },

      oauthRevoke: {
        middleware: [oauthCorsMiddleware],
        handler({ request }) {
          if (request.method === "OPTIONS") return oauthCorsPreflight();
          if (request.method !== "POST") {
            return new Response("Method not allowed", { status: 405 });
          }
          return handleOAuthRevoke(request, deps.getAuthKv?.());
        },
      },

      async loginForm({ request, url }) {
        const rawNext = url.searchParams.get("next");
        const next = sanitizeNext(
          rawNext,
          deps.getDefaultAfterLoginUrl(url),
          url,
        );
        if (!rawNext && deps.renderAccountHomeHtml) {
          const session = await deps.getSession(request);
          if (session) {
            return Response.redirect(`${url.origin}/`, 303);
          }
        }
        return deps.renderLoginHtml({
          localDomain: deps.getLocalDomain(),
          next,
          error: url.searchParams.get("error") ?? undefined,
          devLocalPds: deps.isDevLocalPds(),
        });
      },

      oauthLogin: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const limited = checkAuthRateLimit("oauth", request);
          if (limited) return limited;
          const rawHandle = String(form.get("handle") ?? "");
          const fallback = deps.getDefaultAfterLoginUrl(url);
          const next = sanitizeNext(
            String(form.get("next") ?? ""),
            fallback,
            url,
          );

          try {
            const { handle } = normalizeHandleInput(
              rawHandle,
              deps.getLocalDomain(),
            );
            const oauth = deps.createOAuthClient(url.origin);
            const nonce = generateAuthNonce();
            const authUrl = await oauth.authorize(handle, {
              state: encodeBoundOAuthState(next, nonce),
            });
            currentLog()?.set({ "auth.mode": "oauth" });
            return new Response(null, {
              status: 303,
              headers: {
                Location: authUrl.toString(),
                "Set-Cookie": buildAuthNonceCookie(nonce, url.origin),
              },
            });
          } catch (err) {
            warnCurrentLog("auth.oauth_login_failed", err);
            return deps.renderLoginHtml({
              localDomain: deps.getLocalDomain(),
              next,
              error: toSafeAuthErrorMessage(
                err,
                "Sign-in failed. Please try again.",
              ),
              devLocalPds: deps.isDevLocalPds(),
            });
          }
        },
      },

      async oauthCallback({ request, url }) {
        const fallback = deps.getDefaultAfterLoginUrl(url);
        const cookieNonce = readAuthNonceCookie(request);
        if (!cookieNonce) {
          warnCurrentLog("auth.oauth_nonce_missing");
          const loginRes = await deps.renderLoginHtml({
            localDomain: deps.getLocalDomain(),
            next: fallback,
            error:
              "Sign-in session expired or did not match this browser. Please try again.",
            devLocalPds: deps.isDevLocalPds(),
          });
          const headers = new Headers(loginRes.headers);
          headers.append("Set-Cookie", buildClearAuthNonceCookie(url.origin));
          return new Response(loginRes.body, {
            status: 403,
            headers,
          });
        }
        try {
          const oauth = deps.createOAuthClient(url.origin);
          const { session: oauthSession, state } = await oauth.callback(
            url.searchParams,
          );
          const verifiedState = verifyBoundOAuthState(state, cookieNonce);
          if (!verifiedState.ok) {
            warnCurrentLog("auth.oauth_nonce_mismatch");
            const loginRes = await deps.renderLoginHtml({
              localDomain: deps.getLocalDomain(),
              next: fallback,
              error:
                "Sign-in session expired or did not match this browser. Please try again.",
              devLocalPds: deps.isDevLocalPds(),
            });
            const headers = new Headers(loginRes.headers);
            headers.append("Set-Cookie", buildClearAuthNonceCookie(url.origin));
            return new Response(loginRes.body, {
              status: 403,
              headers,
            });
          }
          const did = oauthSession.did;
          const resolved = await resolvePdsEndpoint(did).catch((err) => {
            warnCurrentLog("auth.resolve_pds_failed", err, {
              "actor.did": did,
            });
            return null;
          });
          const localDomain = deps.getLocalDomain().toLowerCase();
          const claimedHandle = resolved?.handle?.trim() || null;
          let verifiedHandle: string | null = null;
          if (claimedHandle) {
            const forwardResolve = async (): Promise<string | null> => {
              if (deps.resolveHandle) {
                return deps.resolveHandle(claimedHandle);
              }
              const candidates: string[] = [];
              const lowerClaimed = claimedHandle.toLowerCase();
              const isClaimedLocal =
                lowerClaimed === localDomain ||
                lowerClaimed.endsWith(`.${localDomain}`);
              const configuredPds = deps.getPdsUrl();
              if (isClaimedLocal && configuredPds) {
                candidates.push(configuredPds);
              }
              if (!candidates.includes(PUBLIC_HANDLE_RESOLVER_URL)) {
                candidates.push(PUBLIC_HANDLE_RESOLVER_URL);
              }
              for (const pdsUrl of candidates) {
                const resolvedDid = await new AtprotoPdsClient({ pdsUrl })
                  .resolveHandle(claimedHandle)
                  .catch(() => null);
                if (resolvedDid) return resolvedDid;
              }
              return null;
            };
            const forwardDid = await forwardResolve().catch(() => null);
            if (forwardDid === did) {
              verifiedHandle = claimedHandle;
            } else {
              warnCurrentLog("auth.handle_forward_verify_failed", undefined, {
                "actor.did": did,
                "actor.claimed_handle": claimedHandle,
                "actor.forward_did": forwardDid ?? "",
              });
            }
          }
          const handle = verifiedHandle ?? "handle.invalid";
          const isLocal = verifiedHandle
            ? handle.toLowerCase() === localDomain ||
              handle.toLowerCase().endsWith(`.${localDomain}`)
            : false;
          const nextSession: PdsSession = {
            did,
            handle,
            accessJwt: "",
            refreshJwt: "",
            pdsUrl: resolved?.pdsUrl ?? deps.getPdsUrl() ?? "",
            isLocal,
            authMode: "oauth",
          };
          const next = sanitizeNext(verifiedState.next, fallback, url);
          return await finishSignIn(nextSession, url, next, [
            buildClearAuthNonceCookie(url.origin),
          ]);
        } catch (err) {
          warnCurrentLog("auth.oauth_callback_failed", err);
          const loginRes = await deps.renderLoginHtml({
            localDomain: deps.getLocalDomain(),
            next: fallback,
            error: toSafeAuthErrorMessage(
              err,
              "Sign-in could not be completed. Please try again.",
            ),
            devLocalPds: deps.isDevLocalPds(),
          });
          const headers = new Headers(loginRes.headers);
          headers.append("Set-Cookie", buildClearAuthNonceCookie(url.origin));
          return new Response(loginRes.body, {
            status: loginRes.status,
            headers,
          });
        }
      },

      loginSubmit: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const limited = checkAuthRateLimit("login", request);
          if (limited) return limited;
          const rawHandle = String(
            form.get("username") ?? form.get("handle") ?? "",
          );
          const password = String(form.get("password") ?? "");
          const fallback = deps.getDefaultAfterLoginUrl(url);
          const next = sanitizeNext(
            String(form.get("next") ?? ""),
            fallback,
            url,
          );

          try {
            const kv = deps.getAuthKv?.();
            const aliasKey = accountAliasKvKey(rawHandle);
            const aliasRaw = kv ? await kv.get(aliasKey) : null;
            const alias = aliasRaw
              ? (JSON.parse(aliasRaw) as AccountAliasRecord)
              : null;
            const { handle, isLocal } = alias
              ? { handle: alias.handle, isLocal: true }
              : normalizeHandleInput(rawHandle, deps.getLocalDomain());
            // Seamless invisible-PDS / handle sign-in: if a user enters an external
            // handle (e.g. `jackharrhy.dev` or `you.bsky.social`) with no password,
            // hand straight off to ATProto OAuth without exposing protocol jargon.
            if (!password.trim() && !deps.isDevLocalPds()) {
              if (!isLocal) {
                const oauth = deps.createOAuthClient(url.origin);
                const nonce = generateAuthNonce();
                const authUrl = await oauth.authorize(handle, {
                  state: encodeBoundOAuthState(next, nonce),
                });
                currentLog()?.set({ "auth.mode": "oauth" });
                return new Response(null, {
                  status: 303,
                  headers: {
                    Location: authUrl.toString(),
                    "Set-Cookie": buildAuthNonceCookie(nonce, url.origin),
                  },
                });
              }
              throw new UserFacingAuthError("Password is required");
            }
            let nextSession: PdsSession;
            if (deps.isDevLocalPds()) {
              nextSession = await deps.createDevSession(handle, password);
            } else {
              const pdsUrl = deps.getPdsUrl();
              if (!pdsUrl) {
                throw new UserFacingAuthError(
                  "Local account sign-in is not enabled yet",
                );
              }
              const client = new AtprotoPdsClient({ pdsUrl });
              try {
                nextSession = await client.createSession(
                  handle,
                  password,
                  isLocal,
                );
              } catch (pdsErr) {
                const adminPassword = deps.getPdsAdminPassword?.();
                if (!alias?.legacyHash || !adminPassword || !kv) {
                  throw pdsErr;
                }
                const matched = await verifyLegacyPasswordHash(
                  password,
                  alias.legacyHash,
                );
                if (!matched) {
                  throw pdsErr;
                }
                await adminUpdatePdsPassword(
                  pdsUrl,
                  adminPassword,
                  alias.did,
                  password,
                );
                const upgraded: AccountAliasRecord = {
                  loginName: alias.loginName,
                  handle: alias.handle,
                  did: alias.did,
                  ...(alias.legacyId ? { legacyId: alias.legacyId } : {}),
                };
                await kv.put(aliasKey, JSON.stringify(upgraded));
                currentLog()?.set({ "auth.legacy_upgraded": true });
                nextSession = await client.createSession(
                  handle,
                  password,
                  isLocal,
                );
              }
            }
            return await finishSignIn(nextSession, url, next);
          } catch (err) {
            warnCurrentLog("auth.login_failed", err);
            return deps.renderLoginHtml({
              localDomain: deps.getLocalDomain(),
              next,
              error: toSafeAuthErrorMessage(
                err,
                "Sign-in failed. Please try again.",
              ),
              devLocalPds: deps.isDevLocalPds(),
            });
          }
        },
      },

      async claimForm() {
        return deps.renderClaimHtml({ localDomain: deps.getLocalDomain() });
      },

      claimSubmit: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const limited = checkAuthRateLimit("claim", request);
          if (limited) return limited;
          const inviteCode = String(form.get("inviteCode") ?? "").trim();
          const rawHandle = String(
            form.get("username") ?? form.get("handle") ?? "",
          );
          const email = String(form.get("email") ?? "").trim();
          const password = String(form.get("password") ?? "");
          try {
            if (!deps.isDevLocalPds() && !inviteCode) {
              throw new UserFacingAuthError("Invalid invite code");
            }
            const localDomain = deps.getLocalDomain().toLowerCase();
            const { handle, isLocal } = normalizeHandleInput(
              rawHandle,
              deps.getLocalDomain(),
            );
            if (!isLocal) {
              throw new UserFacingAuthError("Invalid handle");
            }
            const lowerHandle = handle.toLowerCase();
            const localPart = lowerHandle.endsWith(`.${localDomain}`)
              ? lowerHandle.slice(0, -(localDomain.length + 1))
              : "";
            const topLabel = localPart.split(".")[0] ?? "";
            if (
              !localPart ||
              localPart.includes(".") ||
              RESERVED_HANDLES.has(localPart) ||
              RESERVED_HANDLES.has(topLabel)
            ) {
              throw new UserFacingAuthError("Handle not available");
            }
            let nextSession: PdsSession;
            if (deps.isDevLocalPds()) {
              nextSession = await deps.createDevSession(handle, password);
            } else {
              const pdsUrl = deps.getPdsUrl();
              if (!pdsUrl) {
                throw new UserFacingAuthError(
                  "Account sign-up is not enabled yet",
                );
              }
              const client = new AtprotoPdsClient({ pdsUrl });
              nextSession = await client.createAccount({
                handle,
                email,
                password,
                inviteCode,
              });
            }
            return await finishSignIn(
              nextSession,
              url,
              deps.getDefaultAfterLoginUrl(url),
            );
          } catch (err) {
            warnCurrentLog("auth.claim_failed", err);
            return deps.renderClaimHtml({
              localDomain: deps.getLocalDomain(),
              error: toSafeAuthErrorMessage(
                err,
                "Could not create account. Please try again.",
              ),
            });
          }
        },
      },

      manageAccounts: {
        async handler({ request, url }) {
          const session = await deps.getSession(request).catch(() => null);
          const operatorDid = deps.getOperatorDid?.() ?? null;
          if (!session) {
            return Response.redirect(
              `${url.origin}/login?next=${encodeURIComponent("/manage")}`,
              303,
            );
          }
          if (!operatorDid || session.did !== operatorDid) {
            return new Response("Operator access required", { status: 403 });
          }
          if (!deps.renderManageAccountsHtml) {
            return new Response("Not configured", { status: 501 });
          }
          const csrfToken = await sealCliLoginCsrfToken(
            { did: session.did, port: 0, state: "auth-manage" },
            deps.getSessionSecret(),
          );
          let accounts: PdsAdminAccountInfo[] = [];
          let error: string | null = null;
          try {
            if (!deps.authAdminOrb) {
              error = "Auth Orb is not configured.";
            } else {
              accounts = await deps.authAdminOrb.listAccounts();
            }
          } catch (err) {
            warnCurrentLog("auth.manage_list_accounts_failed", err);
            error = "Could not load accounts from Auth Orb.";
          }
          const res = await deps.renderManageAccountsHtml({
            operatorHandle: session.handle,
            localDomain: deps.getLocalDomain(),
            accounts,
            csrfToken,
            requestUrl: url.href,
            error,
          });
          res.headers.set("Cache-Control", "no-store");
          return res;
        },
      },

      manageCreateAccount: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const session = await deps.getSession(request).catch(() => null);
          const operatorDid = deps.getOperatorDid?.() ?? null;
          if (!session) {
            return Response.redirect(
              `${url.origin}/login?next=${encodeURIComponent("/manage")}`,
              303,
            );
          }
          if (!operatorDid || session.did !== operatorDid) {
            return new Response("Operator access required", { status: 403 });
          }
          if (!deps.renderManageAccountsHtml) {
            return new Response("Not configured", { status: 501 });
          }
          const csrfTokenIn = String(form.get("csrf_token") ?? "").trim();
          const csrfOk = await verifyCliLoginCsrfToken(
            csrfTokenIn,
            { did: session.did, port: 0, state: "auth-manage" },
            deps.getSessionSecret(),
          );
          if (!csrfOk) {
            return new Response("Invalid CSRF token", { status: 403 });
          }
          const rawHandle = String(form.get("handle") ?? "").trim();
          const email = String(form.get("email") ?? "").trim();
          let error: string | null = null;
          let generatedLink: {
            handle: string;
            url: string;
            createdNew?: boolean;
          } | null = null;

          try {
            if (!deps.authAdminOrb) {
              throw new UserFacingAuthError("Auth Orb is not configured.");
            }
            const localDomain = deps.getLocalDomain().toLowerCase();
            const { handle, isLocal } = normalizeHandleInput(
              rawHandle,
              deps.getLocalDomain(),
            );
            if (!isLocal) {
              throw new UserFacingAuthError("Invalid handle");
            }
            const lowerHandle = handle.toLowerCase();
            const localPart = lowerHandle.endsWith(`.${localDomain}`)
              ? lowerHandle.slice(0, -(localDomain.length + 1))
              : "";
            const topLabel = localPart.split(".")[0] ?? "";
            if (
              !localPart ||
              localPart.includes(".") ||
              RESERVED_HANDLES.has(localPart) ||
              RESERVED_HANDLES.has(topLabel)
            ) {
              throw new UserFacingAuthError("Handle not available");
            }
            if (!email || !email.includes("@")) {
              throw new UserFacingAuthError("Valid email is required");
            }

            const provisioned = await deps.authAdminOrb.provisionAccount(
              { handle, email },
              session.did,
            );
            generatedLink = {
              handle: provisioned.handle,
              url: `${url.origin}/reset/${provisioned.resetToken}`,
              createdNew: true,
            };
          } catch (err) {
            warnCurrentLog("auth.manage_create_account_failed", err);
            error = toSafeAuthErrorMessage(
              err,
              "Could not create account. Please try again.",
            );
          }

          const csrfToken = await sealCliLoginCsrfToken(
            { did: session.did, port: 0, state: "auth-manage" },
            deps.getSessionSecret(),
          );
          let accounts: PdsAdminAccountInfo[] = [];
          try {
            if (deps.authAdminOrb) {
              accounts = await deps.authAdminOrb.listAccounts();
            }
          } catch {
            // Keep existing error or show empty list
          }
          const res = await deps.renderManageAccountsHtml({
            operatorHandle: session.handle,
            localDomain: deps.getLocalDomain(),
            accounts,
            csrfToken,
            requestUrl: url.href,
            generatedLink,
            error,
          });
          res.headers.set("Cache-Control", "no-store");
          return res;
        },
      },

      manageResetLink: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const session = await deps.getSession(request).catch(() => null);
          const operatorDid = deps.getOperatorDid?.() ?? null;
          if (!session) {
            return Response.redirect(
              `${url.origin}/login?next=${encodeURIComponent("/manage")}`,
              303,
            );
          }
          if (!operatorDid || session.did !== operatorDid) {
            return new Response("Operator access required", { status: 403 });
          }
          if (!deps.renderManageAccountsHtml) {
            return new Response("Not configured", { status: 501 });
          }
          const csrfTokenIn = String(form.get("csrf_token") ?? "").trim();
          const csrfOk = await verifyCliLoginCsrfToken(
            csrfTokenIn,
            { did: session.did, port: 0, state: "auth-manage" },
            deps.getSessionSecret(),
          );
          if (!csrfOk) {
            return new Response("Invalid CSRF token", { status: 403 });
          }
          const did = String(form.get("did") ?? "").trim();
          const handle = String(form.get("handle") ?? "").trim();
          let error: string | null = null;
          let generatedLink: {
            handle: string;
            url: string;
            createdNew?: boolean;
          } | null = null;

          try {
            if (!deps.authAdminOrb) {
              throw new UserFacingAuthError("Auth Orb is not configured.");
            }
            if (!did || !handle) {
              throw new UserFacingAuthError("Missing account DID or handle.");
            }
            const minted = await deps.authAdminOrb.createPasswordResetLink(
              { did, handle },
              session.did,
            );
            generatedLink = {
              handle: minted.handle,
              url: `${url.origin}/reset/${minted.resetToken}`,
              createdNew: false,
            };
          } catch (err) {
            warnCurrentLog("auth.manage_reset_link_failed", err);
            error = toSafeAuthErrorMessage(
              err,
              "Could not generate reset link.",
            );
          }

          const csrfToken = await sealCliLoginCsrfToken(
            { did: session.did, port: 0, state: "auth-manage" },
            deps.getSessionSecret(),
          );
          let accounts: PdsAdminAccountInfo[] = [];
          try {
            if (deps.authAdminOrb) {
              accounts = await deps.authAdminOrb.listAccounts();
            }
          } catch {
            // Keep existing error or show empty list
          }
          const res = await deps.renderManageAccountsHtml({
            operatorHandle: session.handle,
            localDomain: deps.getLocalDomain(),
            accounts,
            csrfToken,
            requestUrl: url.href,
            generatedLink,
            error,
          });
          res.headers.set("Cache-Control", "no-store");
          return res;
        },
      },

      async resetPasswordForm({ params }) {
        if (!deps.renderResetPasswordHtml) {
          return new Response("Not configured", { status: 501 });
        }
        const record = deps.authAdminOrb
          ? await deps.authAdminOrb.lookupPasswordReset(params.token)
          : null;
        const res = await deps.renderResetPasswordHtml({
          handle: record?.handle ?? null,
          token: params.token,
          invalid: !record,
        });
        res.headers.set("Cache-Control", "no-store");
        return res;
      },

      resetPasswordSubmit: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, params, formData: form }) {
          const limited = checkAuthRateLimit("reset", request);
          if (limited) return limited;
          if (!deps.renderResetPasswordHtml) {
            return new Response("Not configured", { status: 501 });
          }
          const preview = deps.authAdminOrb
            ? await deps.authAdminOrb.lookupPasswordReset(params.token)
            : null;
          if (!preview || !deps.authAdminOrb) {
            const res = await deps.renderResetPasswordHtml({
              handle: null,
              token: params.token,
              invalid: true,
            });
            res.headers.set("Cache-Control", "no-store");
            return res;
          }

          const password = String(form.get("password") ?? "");
          const confirmPassword = String(form.get("confirmPassword") ?? "");
          if (password.length < 8) {
            const res = await deps.renderResetPasswordHtml({
              handle: preview.handle,
              token: params.token,
              error: "Password must be at least 8 characters.",
            });
            res.headers.set("Cache-Control", "no-store");
            return res;
          }
          if (password !== confirmPassword) {
            const res = await deps.renderResetPasswordHtml({
              handle: preview.handle,
              token: params.token,
              error: "Passwords do not match.",
            });
            res.headers.set("Cache-Control", "no-store");
            return res;
          }

          try {
            const completed = await deps.authAdminOrb.completePasswordReset({
              token: params.token,
              password,
            });
            if (!completed) {
              const res = await deps.renderResetPasswordHtml({
                handle: null,
                token: params.token,
                invalid: true,
              });
              res.headers.set("Cache-Control", "no-store");
              return res;
            }

            let nextSession: PdsSession;
            if (deps.isDevLocalPds()) {
              nextSession = await deps.createDevSession(
                completed.handle,
                password,
              );
            } else {
              const pdsUrl = deps.getPdsUrl();
              if (!pdsUrl) {
                throw new UserFacingAuthError("Sign-in is not configured.");
              }
              const client = new AtprotoPdsClient({ pdsUrl });
              nextSession = await client.createSession(
                completed.handle,
                password,
              );
            }
            return await finishSignIn(
              nextSession,
              url,
              deps.getDefaultAfterLoginUrl(url),
            );
          } catch (err) {
            warnCurrentLog("auth.reset_password_failed", err);
            const res = await deps.renderResetPasswordHtml({
              handle: preview.handle,
              token: params.token,
              error: toSafeAuthErrorMessage(
                err,
                "Could not update password. Please try again.",
              ),
            });
            res.headers.set("Cache-Control", "no-store");
            return res;
          }
        },
      },

      logout: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const session = await deps.getSession(request).catch(() => null);
          const kv = deps.getAuthKv?.();
          if (session?.did && kv) {
            await Promise.all([
              Promise.resolve(
                kv.del(`atproto-oauth-session:${session.did}`),
              ).catch(() => {}),
              Promise.resolve(
                kv.del(`pds-session-tokens:${session.did}`),
              ).catch(() => {}),
            ]);
          }
          const rawNext = String(form.get("next") ?? "");
          const next = sanitizeNext(rawNext, `${url.origin}/login`, url);
          const headers = new Headers({ Location: next });
          for (const cookie of buildClearSessionCookies(
            url.origin,
            deps.getCookieDomain(url),
          )) {
            headers.append("Set-Cookie", cookie);
          }
          return new Response(null, { status: 303, headers });
        },
      },

      async bounce({ request, url }) {
        const targetRaw = url.searchParams.get("next");
        if (!targetRaw) {
          return Response.redirect(deps.getDefaultAfterLoginUrl(url), 303);
        }
        const rawNonce = url.searchParams.get("nonce");
        if (rawNonce !== null && !/^[A-Za-z0-9_-]{16,128}$/.test(rawNonce)) {
          return new Response("Invalid auth nonce", { status: 400 });
        }
        let targetUrl: URL;
        try {
          targetUrl = new URL(targetRaw);
        } catch {
          return new Response("Invalid next URL", { status: 400 });
        }
        if (
          (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") ||
          !allowBounceOrigin(targetUrl.origin, url)
        ) {
          warnCurrentLog("auth.bounce_origin_rejected", undefined, {
            "auth.target_origin": targetUrl.origin,
          });
          return new Response("Forbidden redirect origin", { status: 400 });
        }
        const session = await deps.getSession(request);
        if (!session) {
          const returnHere = `${url.pathname}${url.search}`;
          return Response.redirect(
            `${url.origin}/login?next=${encodeURIComponent(returnHere)}`,
            303,
          );
        }
        currentLog()?.set({
          "actor.did": session.did,
          "auth.bounce_origin": targetUrl.origin,
        });
        const token = await sealAuthBounce(
          stripSessionTokens(session),
          targetUrl.origin,
          deps.getSessionSecret(),
          rawNonce ? { nonce: rawNonce } : { authOrigin: url.origin },
        );
        const cb = new URL("/_auth/callback", targetUrl.origin);
        cb.searchParams.set("token", token);
        cb.searchParams.set("next", `${targetUrl.pathname}${targetUrl.search}`);
        return Response.redirect(cb.toString(), 303);
      },

      async cliLoginForm({ request, url }) {
        const port = Number.parseInt(url.searchParams.get("port") ?? "", 10);
        const state = (url.searchParams.get("state") ?? "").trim();
        if (
          !Number.isInteger(port) ||
          port < 1024 ||
          port > 65535 ||
          state.length < 8 ||
          state.length > 128
        ) {
          return new Response("Invalid CLI login parameters", { status: 400 });
        }
        const session = await deps.getSession(request);
        if (!session) {
          const returnHere = `${url.pathname}${url.search}`;
          return Response.redirect(
            `${url.origin}/login?next=${encodeURIComponent(returnHere)}`,
            303,
          );
        }
        if (!deps.renderCliAuthorizeHtml) {
          return new Response("CLI login not enabled", { status: 404 });
        }
        const csrfToken = await sealCliLoginCsrfToken(
          { did: session.did, port, state },
          deps.getSessionSecret(),
        );
        return deps.renderCliAuthorizeHtml({
          handle: session.handle,
          did: session.did,
          port,
          state,
          csrfToken,
        });
      },

      cliLoginSubmit: {
        middleware: [authFormDataMiddleware],
        async handler({ request, url, formData: form }) {
          const port = Number.parseInt(String(form.get("port") ?? ""), 10);
          const state = String(form.get("state") ?? "").trim();
          if (
            !Number.isInteger(port) ||
            port < 1024 ||
            port > 65535 ||
            state.length < 8 ||
            state.length > 128
          ) {
            return new Response("Invalid CLI login parameters", {
              status: 400,
            });
          }
          const session = await deps.getSession(request);
          if (!session) {
            const returnHere = `/cli/login?port=${port}&state=${encodeURIComponent(state)}`;
            return Response.redirect(
              `${url.origin}/login?next=${encodeURIComponent(returnHere)}`,
              303,
            );
          }
          const csrfToken = String(form.get("csrf_token") ?? "").trim();
          const csrfOk = await verifyCliLoginCsrfToken(
            csrfToken,
            { did: session.did, port, state },
            deps.getSessionSecret(),
          );
          if (!csrfOk) {
            return new Response(
              "Invalid or expired CLI authorization form token.",
              { status: 403 },
            );
          }
          const sealed = await sealSession(
            stripSessionTokens(session),
            deps.getSessionSecret(),
          );
          const cb = new URL(`http://127.0.0.1:${port}/callback`);
          cb.searchParams.set("token", sealed);
          cb.searchParams.set("state", state);
          cb.searchParams.set("handle", session.handle);
          cb.searchParams.set("did", session.did);
          return Response.redirect(cb.toString(), 303);
        },
      },

      async cliWhoami({ request }) {
        let session = await deps.getSession(request);
        if (!session) {
          const auth = request.headers.get("Authorization") ?? "";
          if (auth.startsWith("Bearer ")) {
            const tok = auth.slice("Bearer ".length).trim();
            if (tok) {
              const cookieName = sessionCookieName(request);
              const synthHeaders = new Headers({
                Cookie: `${cookieName}=${encodeURIComponent(tok)}`,
              });
              const forwardedProto = request.headers.get("X-Forwarded-Proto");
              if (forwardedProto) {
                synthHeaders.set("X-Forwarded-Proto", forwardedProto);
              }
              const synth = new Request(request.url, {
                headers: synthHeaders,
              });
              session = await deps.getSession(synth);
            }
          }
        }
        if (!session) {
          return Response.json({ authenticated: false }, { status: 401 });
        }
        const operatorDid = deps.getOperatorDid?.();
        const isOperator = Boolean(operatorDid && session.did === operatorDid);
        const capabilities = isOperator ? ["operator"] : [];
        return Response.json({
          authenticated: true,
          did: session.did,
          handle: session.handle,
          authMode: session.authMode ?? "password",
          pdsUrl: session.pdsUrl,
          capabilities,
        });
      },

      xrpcCheckAccess({ request }) {
        currentLog()?.set({
          "hub.app": "xrpc",
          operation: "xrpc.managedspace.checkAccess",
        });
        return handleManagedSpaceCheckAccess(request, {
          verifyServiceAuth: deps.isDevLocalPds()
            ? undefined
            : async (authHeader, space) => {
                if (!authHeader?.startsWith("Bearer ")) {
                  return false;
                }
                if (space.spaceType !== SITE_SPACE_TYPE) {
                  return false;
                }
                const managingAppDid = deps.getManagingAppDid?.();
                if (!managingAppDid) {
                  warnCurrentLog("spaces.missing_managing_app_did");
                  return false;
                }
                const authorityAccess = await deps.checkManagedSpaceAccess?.(
                  space.skey,
                  space.authority,
                );
                if (!authorityAccess?.write) {
                  warnCurrentLog(
                    "spaces.untrusted_space_authority",
                    undefined,
                    {
                      "space.uri": space.uri,
                      "space.authority": space.authority,
                      "space.skey": space.skey,
                    },
                  );
                  return false;
                }
                const expectedIssuers = await resolveExpectedCheckAccessIssuers(
                  space.authority,
                  {
                    extraIssuers: [deps.getSpaceHostDid?.()],
                  },
                );
                const ok = await verifyAtprotoServiceAuthJwt(authHeader, {
                  expectedIss: expectedIssuers,
                  expectedAud: managingAppDid,
                  expectedLxm: "com.atproto.managedspace.checkAccess",
                });
                if (!ok) {
                  warnCurrentLog("spaces.service_auth_rejected", undefined, {
                    "space.uri": space.uri,
                    "space.authority": space.authority,
                  });
                }
                return ok;
              },
          async checkAccess({ space, repo }) {
            if (space.spaceType !== SITE_SPACE_TYPE) {
              currentLog()?.set({
                "space.access": "denied_type",
                "space.type": space.spaceType,
              });
              return { read: false, write: false };
            }
            const authorityAccess = await deps.checkManagedSpaceAccess?.(
              space.skey,
              space.authority,
            );
            if (!authorityAccess?.write) {
              currentLog()?.set({
                "space.access": "denied_authority",
                "space.authority": space.authority,
                "space.skey": space.skey,
              });
              return { read: false, write: false };
            }
            const decision =
              repo === space.authority
                ? authorityAccess
                : await deps.checkManagedSpaceAccess?.(space.skey, repo);
            if (!decision) {
              currentLog()?.set({
                "space.access": "denied_site",
                "space.skey": space.skey,
              });
              return { read: false, write: false };
            }
            currentLog()?.set({
              "site.id": space.skey,
              "actor.did": repo,
              "space.read": decision.read,
              "space.write": decision.write,
            });
            return decision;
          },
        });
      },

      xrpcConfirmRegistration({ request }) {
        currentLog()?.set({
          "hub.app": "xrpc",
          operation: "xrpc.space.confirmRegistration",
        });
        const kv = deps.getAuthKv?.();
        if (!kv) return new Response("Not configured", { status: 503 });
        return handleSpaceConfirmRegistration(request, (space) =>
          kv.get(`space-notify-token:${space.uri}`),
        );
      },

      xrpcNotifySpaceUpdate({ request }) {
        currentLog()?.set({
          "hub.app": "xrpc",
          operation: "xrpc.space.notifySpaceUpdate",
        });
        const kv = deps.getAuthKv?.();
        if (!kv) return new Response("Not configured", { status: 503 });
        return handleSpaceUpdateNotification(request, {
          getExpectedToken: (space) =>
            kv.get(`space-notify-token:${space.uri}`),
          async onUpdate(event) {
            currentLog()?.set({
              "space.uri": event.space.uri,
              "space.repo": event.repo ?? "",
              "space.rev": event.rev ?? "",
            });
            await kv.put(
              `space-last-update:${event.space.uri}`,
              JSON.stringify({
                repo: event.repo ?? null,
                repoRev: event.repoRev ?? null,
                rev: event.rev ?? null,
                at: Date.now(),
              }),
            );
          },
        });
      },
    },
  });

  return router;
}
