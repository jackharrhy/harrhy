import { createRouter } from "remix/router";
import { get, post, route } from "remix/routes";
import {
  AtprotoPdsClient,
  buildClearSessionCookie,
  buildOAuthClientMetadata,
  buildSessionCookie,
  normalizeHandleInput,
  sealAuthBounce,
  sealSession,
  type PdsSession,
} from "@harrhy/atproto";

export interface AuthRouterDeps {
  getSession(request: Request): Promise<PdsSession | null>;
  getLocalDomain(): string;
  getSessionSecret(): string;
  getCookieDomain(url: URL): string | undefined;
  getDefaultAfterLoginUrl(url: URL): string;
  isDevLocalPds(): boolean;
  getPdsUrl(): string | undefined;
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
  claimForm: get("/claim"),
  claimSubmit: post("/claim"),
  logout: post("/logout"),
  bounce: get("/bounce"),
  oauthMeta: get("/.well-known/oauth-client-metadata.json"),
});

function sanitizeNext(raw: string | null, fallback: string): string {
  if (!raw) return fallback;
  if (raw.startsWith("/")) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed URLs
  }
  return fallback;
}

export function createAuthRouter(deps: AuthRouterDeps) {
  const router = createRouter();

  async function finishSignIn(
    nextSession: PdsSession,
    url: URL,
    next: string,
  ): Promise<Response> {
    const secret = deps.getSessionSecret();
    const sealed = await sealSession(nextSession, secret);
    const cookieDomain = deps.getCookieDomain(url);
    const setCookie = buildSessionCookie(sealed, url.origin, {
      domain: cookieDomain,
    });

    // If redirecting to another origin that doesn't share our cookie domain
    // (e.g. `*.localhost` in dev or custom domains like `jackharrhy.com`),
    // hand off via a signed 60s bounce token to `/_auth/callback`.
    let location = next;
    try {
      const targetUrl = new URL(next, url.origin);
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
        cb.searchParams.set("next", `${targetUrl.pathname}${targetUrl.search}`);
        location = cb.toString();
      }
    } catch {
      // Keep original next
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
        );
        return deps.renderLoginHtml({
          localDomain: deps.getLocalDomain(),
          next,
          error: url.searchParams.get("error") ?? undefined,
          devLocalPds: deps.isDevLocalPds(),
        });
      },

      async loginSubmit({ request, url }) {
        const form = await request.formData();
        const rawHandle = String(
          form.get("username") ?? form.get("handle") ?? "",
        );
        const password = String(form.get("password") ?? "");
        const fallback = deps.getDefaultAfterLoginUrl(url);
        const next = sanitizeNext(String(form.get("next") ?? ""), fallback);

        try {
          const { handle, isLocal } = normalizeHandleInput(
            rawHandle,
            deps.getLocalDomain(),
          );
          let nextSession: PdsSession;
          if (deps.isDevLocalPds()) {
            nextSession = await deps.createDevSession(handle, password);
          } else {
            const client = new AtprotoPdsClient({ pdsUrl: deps.getPdsUrl()! });
            nextSession = await client.createSession(handle, password, isLocal);
          }
          return await finishSignIn(nextSession, url, next);
        } catch (err) {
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
            const client = new AtprotoPdsClient({ pdsUrl: deps.getPdsUrl()! });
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
          return deps.renderClaimHtml({
            localDomain: deps.getLocalDomain(),
            error: err instanceof Error ? err.message : "Claim failed",
          });
        }
      },

      async logout({ request, url }) {
        const form = await request.formData().catch(() => null);
        const rawNext = form ? String(form.get("next") ?? "") : "";
        const next = sanitizeNext(rawNext, `${url.origin}/login`);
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
        const session = await deps.getSession(request);
        if (!session) {
          const returnHere = `${url.pathname}${url.search}`;
          return Response.redirect(
            `${url.origin}/login?next=${encodeURIComponent(returnHere)}`,
            303,
          );
        }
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
