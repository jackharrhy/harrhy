function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}

const COOKIE_NAME = "telemetry_auth";

export async function deriveTelemetryCookieValue(
  secret: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode("harrhy:telemetry:session:v1"),
  );
  const bytes = new Uint8Array(sig);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export function buildTelemetryAuthCookie(
  cookieVal: string,
  origin: string,
): string {
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(cookieVal)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${secure}`;
}

export function buildTelemetryClearCookie(origin: string): string {
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

export function checkTelemetryToken(
  provided: string | null | undefined,
  configured: string | undefined,
): boolean {
  const expected = configured?.trim();
  if (!expected || !provided) return false;
  return timingSafeEqual(provided, expected);
}

export async function verifyTelemetryRequest(
  request: Request,
  env: {
    NODE_ENV?: string;
    TELEMETRY_TOKEN?: string;
    TELEMETRY_DEV_ALLOW_UNAUTH?: string;
  },
  options?: { allowCookie?: boolean },
): Promise<
  | { ok: true; mode: "dev" | "bearer" | "cookie" }
  | { ok: false; status: 401 | 503; reason: string }
> {
  const expected = env.TELEMETRY_TOKEN?.trim();
  if (!expected) {
    if (
      env.TELEMETRY_DEV_ALLOW_UNAUTH === "1" &&
      env.NODE_ENV?.trim().toLowerCase() !== "production"
    ) {
      return { ok: true, mode: "dev" };
    }
    return {
      ok: false,
      status: 503,
      reason: "TELEMETRY_TOKEN is not configured",
    };
  }

  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (timingSafeEqual(token, expected)) {
      return { ok: true, mode: "bearer" };
    }
  }

  if (options?.allowCookie) {
    const cookie = readCookie(request, COOKIE_NAME);
    if (cookie) {
      const derived = await deriveTelemetryCookieValue(expected);
      if (timingSafeEqual(cookie, derived)) {
        return { ok: true, mode: "cookie" };
      }
    }
  }

  return { ok: false, status: 401, reason: "Unauthorized" };
}
