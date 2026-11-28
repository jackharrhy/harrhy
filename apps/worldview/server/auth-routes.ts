import { HostedHealthResponseSchema } from "@harrhy/maps-protocol";
import { z } from "zod";
import {
  beginAuthorization,
  completeAuthorization,
  consumeAuthorizationTransaction,
} from "./oauth.ts";
import {
  appendWebCookie,
  AUTOMATION_COOKIE,
  cookie,
  OAUTH_COOKIE,
  rejectCrossOriginMutation,
  resolveOAuthConfig,
  resolvePublicOrigin,
  SESSION_COOKIE,
  webError,
  webErrorFromUnknown,
  webJson,
  webOk,
  webRedirect,
  webRequestBody,
} from "./service-http.ts";

export async function handleAuthRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const publicOrigin = resolvePublicOrigin(request, env);
  const secureCookies = publicOrigin.startsWith("https://");
  const service = env.MAPS_SERVICE.getByName("main");

  if (method === "GET" && pathname === "/health") {
    return webJson(200, HostedHealthResponseSchema, { status: "ok" });
  }

  if (method === "GET" && pathname === "/auth/login") {
    const oauth = resolveOAuthConfig(env);
    if (!oauth) {
      return webError(503, "Authentication is not configured");
    }
    try {
      const auth = await beginAuthorization(
        service,
        { ...oauth, publicUrl: publicOrigin },
        url.searchParams.get("returnTo") ?? "/",
      );
      const headers = new Headers();
      appendWebCookie(headers, OAUTH_COOKIE, auth.state, 600, secureCookies);
      return webRedirect(auth.url, headers);
    } catch (error) {
      return webErrorFromUnknown(error);
    }
  }

  if (method === "GET" && pathname === "/auth/callback") {
    const oauth = resolveOAuthConfig(env);
    if (!oauth) {
      return webError(503, "Authentication is not configured");
    }
    const cookieState = cookie(request, OAUTH_COOKIE);
    const headers = new Headers();
    appendWebCookie(headers, OAUTH_COOKIE, "", 0, secureCookies);
    try {
      const error = url.searchParams.get("error");
      const state = url.searchParams.get("state");
      if (error) {
        if (!state) return webError(400, "OAuth state is required", headers);
        await consumeAuthorizationTransaction({
          service,
          state,
          cookieState,
        });
        return webRedirect(
          `/?authError=${encodeURIComponent(error)}`,
          headers,
        );
      }
      const code = url.searchParams.get("code");
      if (!state || !code) {
        return webError(400, "OAuth code and state are required", headers);
      }
      const completed = await completeAuthorization({
        service,
        config: { ...oauth, publicUrl: publicOrigin },
        state,
        code,
        cookieState,
        fetch: globalThis.fetch,
      });
      const session = await service.createSession(
        completed.user.id,
        completed.proofExpiresAt,
      );
      appendWebCookie(
        headers,
        SESSION_COOKIE,
        session.token,
        (session.expiresAt - Date.now()) / 1000,
        secureCookies,
      );
      return webRedirect(completed.returnTo, headers);
    } catch (error) {
      return webErrorFromUnknown(error, headers);
    }
  }

  if (method === "POST" && pathname === "/auth/logout") {
    const denied = rejectCrossOriginMutation(request, publicOrigin);
    if (denied) return denied;
    await service.deleteSession(cookie(request, SESSION_COOKIE));
    const headers = new Headers();
    appendWebCookie(headers, SESSION_COOKIE, "", 0, secureCookies);
    return webOk(headers);
  }

  if (method === "POST" && pathname === "/api/automation/redeem") {
    const denied = rejectCrossOriginMutation(request, publicOrigin);
    if (denied) return denied;
    try {
      const input = await webRequestBody(
        request,
        z.strictObject({ code: z.string().min(32).max(256) }),
      );
      const grant = await service.redeemAutomationGrant(input.code);
      if (!grant) {
        return webError(401, "Browser grant is invalid or expired");
      }
      const headers = new Headers();
      appendWebCookie(
        headers,
        AUTOMATION_COOKIE,
        grant.token,
        (grant.expiresAt - Date.now()) / 1000,
        secureCookies,
      );
      return webJson(
        200,
        z.strictObject({ projectId: z.string(), expiresAt: z.number() }),
        { projectId: grant.projectId, expiresAt: grant.expiresAt },
        headers,
      );
    } catch (error) {
      return webErrorFromUnknown(error);
    }
  }

  return null;
}
