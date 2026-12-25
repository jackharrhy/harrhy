import type { HubContext } from "../context.ts";

/**
 * True when the request carries the operator's session token as a bearer (the
 * CLI, or infra acting for a signed-in operator). Bearer-only, so a browser
 * cookie can't be used cross-site.
 */
export async function operatorFromBearer(
  request: Request,
  hub: HubContext,
): Promise<boolean> {
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice("Bearer ".length).trim();
  if (!token) return false;
  const session = await hub.auth.readSession(
    new Request(request.url, {
      headers: { Cookie: `harrhy_session=${encodeURIComponent(token)}` },
    }),
  );
  const operatorDid = hub.config.operatorDid;
  return Boolean(session && operatorDid && session.did === operatorDid);
}
