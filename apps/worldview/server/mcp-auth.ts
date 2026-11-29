import {
  createIdentityClient,
  IdentityError,
  projectAudienceScope,
  PROJECT_ROLES_SCOPE,
  requireTokenRole,
  roleScope,
} from "@harrhy/identity";
import type { MapsServiceCell } from "./maps-service-cell.ts";
import {
  ServiceHttpError,
  type MapsMcpAuthConfig,
  type MapsUser,
} from "./service-http.ts";

export function mcpAuthorizationScopes(config: MapsMcpAuthConfig): string[] {
  return [
    "openid",
    "profile",
    projectAudienceScope(config.projectId),
    PROJECT_ROLES_SCOPE,
    roleScope("admin"),
  ];
}

export function mcpResourceUrl(config: MapsMcpAuthConfig): string {
  return `${config.publicUrl.replace(/\/$/, "")}/mcp`;
}

export async function requireMcpAdmin(
  authorization: string | undefined,
  config: MapsMcpAuthConfig | undefined,
  service: DurableObjectStub<MapsServiceCell>,
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<MapsUser> {
  if (!config) {
    throw new ServiceHttpError(503, "Worldview MCP is not configured");
  }
  const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? "")?.[1];
  if (!token) throw new ServiceHttpError(401, "Bearer token required");

  try {
    const principal = await createIdentityClient(config, fetcher).introspect(
      token,
      {
        clientId: config.introspectionClientId,
        clientSecret: config.introspectionSecret,
      },
    );
    requireTokenRole(principal, config.projectId, "admin");
    if (principal.principalType !== "user") {
      throw new ServiceHttpError(403, "A human Maps administrator is required");
    }
    const user = await service.userByAuthSubject(principal.subject);
    if (!user || !user.isAdmin) {
      throw new ServiceHttpError(403, "Maps administrator access is required");
    }
    return user;
  } catch (error) {
    if (error instanceof IdentityError) {
      throw new ServiceHttpError(error.status, error.message);
    }
    throw error;
  }
}
