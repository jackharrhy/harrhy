import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import { currentLog } from "@harrhy/logger";
import {
  AtprotoPdsClient,
  buildClearSessionCookie,
  buildOAuthClientMetadata,
  buildSessionCookie,
  isSafeRelativeRedirectPath,
  normalizeHandleInput,
  resolvePdsEndpoint,
  sealAuthBounce,
  sealSession,
  type OAuthClient,
  type PdsSession,
} from "@harrhy/atproto";
import { warnCurrentLog } from "../logging.ts";

export interface AuthRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getLocalDomain(): string;
  getSessionSecret(): string;
  getCookieDomain(url: URL): string | undefined;
  getDefaultAfterLoginUrl(url: URL): string;
  isAllowedBounceOrigin?(origin: string, url: URL): boolean;
  isDevLocalPds(): boolean;
  getPdsUrl(): string | undefined;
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
}

const authRoutes = route({
  home: get("/"),
  loginForm: get("/login"),
  loginSubmit: post("/login"),
  oauthLogin: post("/oauth/login"),
  oauthCallback: get("/oauth/callback"),
  claimForm: get("/claim"),
  claimSubmit: post("/claim"),
  logout: post("/logout"),
  bounce: get("/bounce"),
  oauthMeta: get("/.well-known/oauth-client-metadata.json"),
});

export function createAuthRouter(deps: AuthRouterDeps) {
  const router = createRouter();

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
  ): Promise<Response> {
    currentLog()?.set({
      "actor.did": nextSession.did,
      "auth.mode": nextSession.authMode ?? "password",
    });
    const secret = deps.getSessionSecret();
    const sealed = await sealSession(nextSession, secret);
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
            cookieDomain &&
            (targetUrl.hostname === cookieDomain ||
              targetUrl.hostname.endsWith(`.${cookieDomain}`)),
          );
        if (!sharesCookie) {
          const token = await sealAuthBounce(
            nextSession,
            targetUrl.origin,
            secret,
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

    return new Response(null, {
      status: 303,
      headers: {
        Location: location,
        "Set-Cookie": setCookie,
      },
    });
  }

  router.map(authRoutes, {
    actions: {
      home({ url }) {
        return Response.redirect(`${url.origin}/login`, 303);
      },

      oauthMeta({ url }) {
        return Response.json(buildOAuthClientMetadata(url.origin));
      },

      async loginForm({ url }) {
        const next = sanitizeNext(
          url.searchParams.get("next"),
          deps.getDefaultAfterLoginUrl(url),
          url,
        );
        return deps.renderLoginHtml({
          localDomain: deps.getLocalDomain(),
          next,
          error: url.searchParams.get("error") ?? undefined,
          devLocalPds: deps.isDevLocalPds(),
        });
      },

      async oauthLogin({ request, url }) {
        const form = await request.formData();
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
          const authUrl = await oauth.authorize(handle, {
            state: next,
          });
          currentLog()?.set({ "auth.mode": "oauth" });
          return Response.redirect(authUrl.toString(), 303);
        } catch (err) {
          warnCurrentLog("auth.oauth_login_failed", err);
          const message =
            err instanceof Error ? err.message : "ATProto OAuth sign-in failed";
          return deps.renderLoginHtml({
            localDomain: deps.getLocalDomain(),
            next,
            error: message,
            devLocalPds: deps.isDevLocalPds(),
          });
        }
      },

      async oauthCallback({ url }) {
        const fallback = deps.getDefaultAfterLoginUrl(url);
        try {
          const oauth = deps.createOAuthClient(url.origin);
          const { session: oauthSession, state } = await oauth.callback(
            url.searchParams,
          );
          const did = oauthSession.did;
          const resolved = await resolvePdsEndpoint(did).catch((err) => {
            warnCurrentLog("auth.resolve_pds_failed", err, {
              "actor.did": did,
            });
            return null;
          });
          const handle = resolved?.handle ?? did;
          const localDomain = deps.getLocalDomain().toLowerCase();
          const isLocal =
            handle.toLowerCase() === localDomain ||
            handle.toLowerCase().endsWith(`.${localDomain}`);
          const nextSession: PdsSession = {
            did,
            handle,
            accessJwt: "",
            refreshJwt: "",
            pdsUrl: resolved?.pdsUrl ?? deps.getPdsUrl() ?? "",
            isLocal,
            authMode: "oauth",
          };
          const next = sanitizeNext(state, fallback, url);
          return await finishSignIn(nextSession, url, next);
        } catch (err) {
          warnCurrentLog("auth.oauth_callback_failed", err);
          const message =
            err instanceof Error
              ? err.message
              : "ATProto OAuth callback failed";
          return deps.renderLoginHtml({
            localDomain: deps.getLocalDomain(),
            next: fallback,
            error: message,
            devLocalPds: deps.isDevLocalPds(),
          });
        }
      },

      async loginSubmit({ request, url }) {
        const form = await request.formData();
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
          const { handle, isLocal } = normalizeHandleInput(
            rawHandle,
            deps.getLocalDomain(),
          );
          let nextSession: PdsSession;
          if (deps.isDevLocalPds()) {
            nextSession = await deps.createDevSession(handle, password);
          } else {
            const pdsUrl = deps.getPdsUrl();
            if (!pdsUrl) throw new Error("PDS URL not configured");
            const client = new AtprotoPdsClient({ pdsUrl });
            nextSession = await client.createSession(handle, password, isLocal);
          }
          return await finishSignIn(nextSession, url, next);
        } catch (err) {
          warnCurrentLog("auth.login_failed", err);
          const message = err instanceof Error ? err.message : "Sign-in failed";
          return deps.renderLoginHtml({
            localDomain: deps.getLocalDomain(),
            next,
            error: message,
            devLocalPds: deps.isDevLocalPds(),
          });
        }
      },

      async claimForm() {
        return deps.renderClaimHtml({ localDomain: deps.getLocalDomain() });
      },

      async claimSubmit({ request, url }) {
        const form = await request.formData();
        const inviteCode = String(form.get("inviteCode") ?? "").trim();
        const rawHandle = String(
          form.get("username") ?? form.get("handle") ?? "",
        );
        const email = String(form.get("email") ?? "").trim();
        const password = String(form.get("password") ?? "");
        try {
          const { handle } = normalizeHandleInput(
            rawHandle,
            deps.getLocalDomain(),
          );
          let nextSession: PdsSession;
          if (deps.isDevLocalPds()) {
            nextSession = await deps.createDevSession(handle, password);
          } else {
            const pdsUrl = deps.getPdsUrl();
            if (!pdsUrl) throw new Error("PDS URL not configured");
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
            error: err instanceof Error ? err.message : "Claim failed",
          });
        }
      },

      async logout({ request, url }) {
        const form = await request.formData().catch(() => null);
        const rawNext = form ? String(form.get("next") ?? "") : "";
        const next = sanitizeNext(rawNext, `${url.origin}/login`, url);
        return new Response(null, {
          status: 303,
          headers: {
            Location: next,
            "Set-Cookie": buildClearSessionCookie(
              url.origin,
              deps.getCookieDomain(url),
            ),
          },
        });
      },

      async bounce({ request, url }) {
        const targetRaw = url.searchParams.get("next");
        if (!targetRaw) {
          return Response.redirect(deps.getDefaultAfterLoginUrl(url), 303);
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
          session,
          targetUrl.origin,
          deps.getSessionSecret(),
        );
        const cb = new URL("/_auth/callback", targetUrl.origin);
        cb.searchParams.set("token", token);
        cb.searchParams.set("next", `${targetUrl.pathname}${targetUrl.search}`);
        return Response.redirect(cb.toString(), 303);
      },
    },
  });

  return router;
}
