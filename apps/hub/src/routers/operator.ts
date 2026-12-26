import { sessionCookieName, type PdsSession } from "@harrhy/atproto";
import type { HubContext } from "../context.ts";

export type OperatorBearerAuthResult =
  | { status: "ok"; session: PdsSession }
  | { status: "unauthenticated" }
  | { status: "forbidden"; did: string };

/**
 * Authenticates an operator strictly via `Authorization: Bearer <token>`.
 * Never reads browser cookies from the incoming request, preventing cross-site
 * CSRF against operator APIs. Fails closed (`forbidden`) when `operatorDid` is
 * unset or when a valid signed session belongs to a non-operator user.
 */
export async function resolveOperatorFromBearer(
  request: Request,
  hub: HubContext,
): Promise<OperatorBearerAuthResult> {
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return { status: "unauthenticated" };
  }
  const token = auth.slice("Bearer ".length).trim();
  if (!token) {
    return { status: "unauthenticated" };
  }
  const cookieName = sessionCookieName(request);
  const headers = new Headers({
    Cookie: `${cookieName}=${encodeURIComponent(token)}`,
  });
  const forwardedProto = request.headers.get("X-Forwarded-Proto");
  if (forwardedProto) headers.set("X-Forwarded-Proto", forwardedProto);
  const session = await hub.auth.readSession(
    new Request(request.url, { headers }),
  );
  if (!session || !session.did) {
    return { status: "unauthenticated" };
  }
  const operatorDid = hub.config.operatorDid?.trim() || null;
  if (!operatorDid || session.did !== operatorDid) {
    return { status: "forbidden", did: session.did };
  }
  return { status: "ok", session };
}

/**
 * True when the request carries the operator's session token as a bearer (the
 * CLI, or infra acting for a signed-in operator). Bearer-only, so a browser
 * cookie can't be used cross-site.
 */
export async function operatorFromBearer(
  request: Request,
  hub: HubContext,
): Promise<boolean> {
  const resolved = await resolveOperatorFromBearer(request, hub);
  return resolved.status === "ok";
}
