import type { HubContext } from "../context.ts";
import { getFireOrbStub } from "../env.ts";
import { isFireLayer, isFireMode } from "../orbs/fire/store.ts";

/**
 * Operator API for the firewall, used by `harrhy fire`. Bearer-only (the CLI's
 * session token), so a browser cookie can't be used to change rules cross-site.
 */

const MAX_BAN_DAYS = 365;

async function operatorFromBearer(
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

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = (await request.json()) as unknown;
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const bad = (message: string) =>
  Response.json({ error: message }, { status: 400 });

export async function handleFireApi(
  request: Request,
  url: URL,
  hub: HubContext,
): Promise<Response> {
  if (!(await operatorFromBearer(request, hub))) {
    return Response.json({ error: "operator token required" }, { status: 401 });
  }
  const fire = getFireOrbStub(hub.env);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  try {
    if (method === "GET" && path === "/api/fire") {
      const days = Number(url.searchParams.get("days") ?? 7);
      return Response.json(
        await fire.status(
          Number.isFinite(days) ? Math.min(Math.max(days, 1), 90) : 7,
        ),
      );
    }
    if (method === "GET" && path === "/api/fire/bans") {
      const limit = Number(url.searchParams.get("limit") ?? 100);
      return Response.json(
        await fire.listBans(Number.isFinite(limit) ? limit : 100),
      );
    }
    if (method === "GET" && path === "/api/fire/check") {
      const ip = str(url.searchParams.get("ip"));
      if (!ip) return bad("ip required");
      return Response.json(await fire.check(ip));
    }
    if (method !== "POST") {
      return Response.json({ error: "not found" }, { status: 404 });
    }
    const b = await body(request);
    switch (path) {
      case "/api/fire/ban": {
        const days = Number(b.days ?? 1);
        if (!str(b.ip)) return bad("ip required");
        if (!Number.isFinite(days) || days <= 0 || days > MAX_BAN_DAYS)
          return bad(`days must be between 0 and ${MAX_BAN_DAYS}`);
        return Response.json(
          await fire.ban({
            ip: str(b.ip),
            reason: str(b.reason) || "manual",
            ttlMs: days * 86_400_000,
          }),
        );
      }
      case "/api/fire/unban":
        if (!str(b.ip)) return bad("ip required");
        return Response.json({ removed: await fire.unban(str(b.ip)) });
      case "/api/fire/allow":
        if (!str(b.cidr)) return bad("cidr required");
        await fire.allow(str(b.cidr), str(b.note) || undefined);
        return Response.json({ ok: true });
      case "/api/fire/disallow":
        if (!str(b.cidr)) return bad("cidr required");
        return Response.json({ removed: await fire.disallow(str(b.cidr)) });
      case "/api/fire/mode":
        if (!isFireLayer(b.layer))
          return bad("layer must be feeds or tripwire");
        if (!isFireMode(b.mode)) return bad("mode must be off, log or block");
        await fire.setMode(b.layer, b.mode);
        return Response.json({ ok: true });
      case "/api/fire/refresh":
        return Response.json(await fire.refreshFeeds());
      default:
        return Response.json({ error: "not found" }, { status: 404 });
    }
  } catch (err) {
    return bad(err instanceof Error ? err.message : String(err));
  }
}
