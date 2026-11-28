import { readRequestBody } from "@harrhy/request-body";
import {
  HostedErrorResponseSchema,
  HostedOkResponseSchema,
  type HostedGame,
  type HostedSessionUser,
  type ProjectRole,
} from "@harrhy/maps-protocol";
import type { z } from "zod";
import type { ArtbinConfig } from "./artbin.ts";

export const SESSION_COOKIE = "tea_maps_session";
export const AUTOMATION_COOKIE = "tea_maps_automation";
export const OAUTH_COOKIE = "tea_maps_oauth";
export const MAX_HOSTED_MAP_BYTES = 2 * 1024 * 1024;

export interface MapsUser {
  readonly id: string;
  readonly authSubject: string;
  readonly username: string;
  readonly displayName: string;
  readonly isAdmin: boolean;
}

export interface AuthContext {
  readonly user: MapsUser;
  readonly automationProjectId: string | null;
  readonly sessionToken: string;
}

export interface OAuthBaseConfig {
  readonly issuer: string;
  readonly clientId: string;
  readonly projectId: string;
  readonly organizationId: string;
  readonly publicUrl?: string;
}

export interface MapsMcpAuthConfig {
  readonly issuer: string;
  readonly clientId: string;
  readonly projectId: string;
  readonly organizationId: string;
  readonly publicUrl: string;
  readonly introspectionClientId: string;
  readonly introspectionSecret: string;
}

export class ServiceHttpError extends Error {
  public constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function canEditProject(
  role: ProjectRole | null,
): role is "owner" | "editor" {
  return role === "owner" || role === "editor";
}

export function cookie(request: Request, name: string): string | undefined {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function publicSessionUser(
  user: MapsUser | null,
): HostedSessionUser | null {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    isAdmin: user.isAdmin,
  };
}

export function resolvePublicOrigin(request: Request, env: Env): string {
  const url = new URL(request.url);
  const configured = env.HARRHY_MAPS_URL?.trim();
  const candidates = [
    ...(configured ? [configured] : []),
    ...(env.HARRHY_MAPS_ADDITIONAL_PUBLIC_ORIGINS?.split(",") ?? []),
  ]
    .map((entry) => entry.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin === url.origin) return parsed.origin;
    } catch {
      // Ignore malformed origin entries.
    }
  }
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall back to request URL origin.
    }
  }
  return url.origin;
}

export function resolveOAuthConfig(env: Env): OAuthBaseConfig | undefined {
  const issuer = env.AUTH_ISSUER?.trim();
  const clientId = env.AUTH_CLIENT_ID?.trim();
  const projectId = env.AUTH_PROJECT_ID?.trim();
  const organizationId = env.AUTH_ORGANIZATION_ID?.trim();
  if (!issuer || !clientId || !projectId || !organizationId) return undefined;
  const publicUrl = env.HARRHY_MAPS_URL?.trim() || undefined;
  return {
    issuer,
    clientId,
    projectId,
    organizationId,
    ...(publicUrl ? { publicUrl } : {}),
  };
}

export function resolveMcpAuthConfig(
  request: Request,
  env: Env,
): MapsMcpAuthConfig | undefined {
  const oauth = resolveOAuthConfig(env);
  const introspectionClientId = env.AUTH_INTROSPECTION_CLIENT_ID?.trim();
  const introspectionSecret = env.AUTH_INTROSPECTION_SECRET?.trim();
  if (!oauth || !introspectionClientId || !introspectionSecret) {
    return undefined;
  }
  return {
    ...oauth,
    publicUrl: oauth.publicUrl ?? resolvePublicOrigin(request, env),
    introspectionClientId,
    introspectionSecret,
  };
}

export function resolveArtbinConfig(env: Env): ArtbinConfig | undefined {
  const url = env.HARRHY_MAPS_ARTBIN_URL?.trim();
  const issuer = env.AUTH_ISSUER?.trim();
  const projectId = env.AUTH_ARTBIN_PROJECT_ID?.trim();
  const clientId = env.AUTH_ARTBIN_CLIENT_ID?.trim();
  const clientSecret = env.AUTH_ARTBIN_CLIENT_SECRET?.trim();
  if (!url || !issuer || !projectId || !clientId || !clientSecret) {
    return undefined;
  }
  return { url, issuer, projectId, clientId, clientSecret };
}

export function resolveCompilerEndpoints(
  env: Env,
): Partial<Record<HostedGame, string>> {
  const endpoints: Partial<Record<HostedGame, string>> = {};
  if (env.HARRHY_MAPS_QUAKE_COMPILER_URL?.trim()) {
    endpoints.quake = env.HARRHY_MAPS_QUAKE_COMPILER_URL.trim();
  }
  if (env.HARRHY_MAPS_GOLDSRC_COMPILER_URL?.trim()) {
    endpoints.goldsrc = env.HARRHY_MAPS_GOLDSRC_COMPILER_URL.trim();
  }
  if (env.HARRHY_MAPS_GOWER_COMPILER_URL?.trim()) {
    endpoints.gower = env.HARRHY_MAPS_GOWER_COMPILER_URL.trim();
  }
  return endpoints;
}

export function webJson<Schema extends z.ZodType>(
  status: number,
  schema: Schema,
  value: z.input<Schema>,
  headers: Headers = new Headers(),
): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(schema.parse(value)), { status, headers });
}

export function webError(
  status: number,
  message: string,
  headers?: Headers,
): Response {
  return webJson(
    status,
    HostedErrorResponseSchema,
    { error: message.slice(0, 16_384) },
    headers,
  );
}

export function webOk(headers?: Headers): Response {
  return webJson(200, HostedOkResponseSchema, { ok: true }, headers);
}

export function webRedirect(location: string, headers: Headers): Response {
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 303, headers });
}

export function appendWebCookie(
  headers: Headers,
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
): void {
  headers.append(
    "Set-Cookie",
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}${secure ? "; Secure" : ""}`,
  );
}

export function rejectCrossOriginMutation(
  request: Request,
  publicOrigin: string,
): Response | null {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const allowed =
    (!site || site === "same-origin" || site === "none") &&
    (!origin || origin === publicOrigin);
  return allowed ? null : webError(403, "Cross-origin mutation rejected");
}

export async function webRequestBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  limit = 1024 * 1024,
): Promise<T> {
  const body = await readRequestBody(request, { maxBytes: limit });
  if (!body.ok) {
    throw new ServiceHttpError(
      body.error === "too_large" ? 413 : 400,
      body.error === "too_large"
        ? "Request body is too large"
        : "Request body is invalid",
    );
  }
  let value: unknown;
  try {
    value = body.bytes.length
      ? JSON.parse(new TextDecoder().decode(body.bytes))
      : null;
  } catch {
    throw new ServiceHttpError(400, "Request body contains invalid JSON");
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    const path = result.error.issues[0]?.path.join(".");
    throw new ServiceHttpError(
      400,
      path ? `Request field ${path} is invalid` : "Request body is invalid",
    );
  }
  return result.data;
}

export function webErrorFromUnknown(
  error: unknown,
  headers?: Headers,
): Response {
  const candidate =
    typeof error === "object" &&
    error &&
    "status" in error &&
    typeof error.status === "number"
      ? error.status
      : 500;
  const status =
    Number.isInteger(candidate) && candidate >= 400 && candidate <= 599
      ? candidate
      : 500;
  if (status >= 500) console.error(error);
  return webError(
    status,
    status >= 500
      ? "Internal server error"
      : error instanceof Error
        ? error.message
        : String(error),
    headers,
  );
}
