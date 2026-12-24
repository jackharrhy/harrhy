import {
  readSessionFromRequest,
  unsealAuthBounce,
  unsealSession,
} from "@harrhy/atproto";
import { CommunityError } from "./data/community.ts";
import { cookie, hash, readCookie, token } from "./runtime.ts";
import type { Bindings, Runtime } from "./runtime.ts";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

function sessionSecret(env: Bindings): string {
  const secret = env.ORBIT_SESSION_SECRET?.trim();
  if (!secret) {
    throw new CommunityError(503, "Session secret is not configured");
  }
  return secret;
}

export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const ha = await hash(a);
  const hb = await hash(b);
  let diff = ha.length ^ hb.length;
  for (let i = 0; i < ha.length; i++) {
    diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  }
  return diff === 0;
}

export async function startLogin(
  env: Bindings,
  _store: Runtime,
  enrollmentId?: string | null,
) {
  const nextUrl = new URL("/auth/callback", env.AUTH_PUBLIC_ORIGIN);
  if (enrollmentId) {
    nextUrl.searchParams.set("enrollment", enrollmentId);
  }
  const bounce = new URL("/bounce", env.AUTH_ISSUER);
  bounce.searchParams.set("next", nextUrl.toString());
  return new Response(null, {
    status: 303,
    headers: {
      Location: bounce.toString(),
    },
  });
}

export async function finishLogin(
  request: Request,
  env: Bindings,
  store: Runtime,
  completed: (id: string) => void,
) {
  const url = new URL(request.url);
  const secret = sessionSecret(env);
  const bounceToken = url.searchParams.get("token")?.trim();

  const pdsSession = bounceToken
    ? await unsealAuthBounce(bounceToken, env.AUTH_PUBLIC_ORIGIN, secret)
    : await readSessionFromRequest(request, secret);

  if (!pdsSession?.did) {
    return new Response("Sign-in expired. Start again.", { status: 401 });
  }

  const enrollmentId =
    url.searchParams.get("enrollment")?.trim() ||
    readCookie(request, "fourm_enrollment") ||
    null;

  const member = enrollmentId
    ? await store.call(
        "finishEnrollment",
        enrollmentId,
        env.AUTH_ISSUER,
        pdsSession.did,
      )
    : await store.call("resolveIdentity", env.AUTH_ISSUER, pdsSession.did);

  const session = token();
  await store.call(
    "createSession",
    await hash(session),
    member.id,
    Date.now() + SESSION_TTL_SECONDS * 1000,
  );

  const headers = new Headers();
  headers.append(
    "Set-Cookie",
    cookie(env, "fourm_session", session, SESSION_TTL_SECONDS),
  );
  if (enrollmentId) {
    headers.append("Set-Cookie", cookie(env, "fourm_enrollment", "", 0));
    completed(enrollmentId);
  }
  headers.set(
    "Location",
    enrollmentId && !member.has_accepted_trust
      ? "/trust-agreement"
      : `/u/${encodeURIComponent(member.username)}`,
  );
  return new Response(null, { status: 303, headers });
}

export async function bearer(
  request: Request,
  env: Bindings,
  _permission?: string,
) {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) {
    throw new CommunityError(401, "Bearer token required");
  }
  const rawToken = header.slice(7).trim();
  const secret = sessionSecret(env);
  const pdsSession = await unsealSession(rawToken, secret);
  if (!pdsSession?.did) {
    throw new CommunityError(401, "Invalid or expired bearer token");
  }
  return {
    principalType: "user" as const,
    subject: pdsSession.did,
    handle: pdsSession.handle,
    roles: new Set<string>(["member"]),
    scopes: new Set<string>(),
  };
}
