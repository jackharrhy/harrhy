import {
  createIdentityClient,
  createLoginTransaction,
  type IdentityConfig,
  type LoginTransaction,
} from "@harrhy/identity";
import type { MapsServiceCell } from "./maps-service-cell.ts";
import { ServiceHttpError, type MapsUser } from "./service-http.ts";

export interface OAuthConfig extends IdentityConfig {
  readonly publicUrl: string;
}

function safeReturnTo(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\"))
    return "/";
  try {
    const parsed = new URL(value, "https://maps.invalid");
    return parsed.origin === "https://maps.invalid"
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/";
  } catch {
    return "/";
  }
}

export async function beginAuthorization(
  service: DurableObjectStub<MapsServiceCell>,
  config: OAuthConfig,
  returnTo: string,
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<{ url: string; state: string }> {
  const transaction = createLoginTransaction();
  await service.beginOauth(safeReturnTo(returnTo), transaction);
  const url = await createIdentityClient(config, fetcher).authorizationUrl(
    transaction,
    `${config.publicUrl}/auth/callback`,
  );
  return { url, state: transaction.state };
}

export async function consumeAuthorizationTransaction(input: {
  readonly service: DurableObjectStub<MapsServiceCell>;
  readonly state: string;
  readonly cookieState: string | undefined;
}): Promise<{ transaction: LoginTransaction; returnTo: string }> {
  if (!input.cookieState || input.cookieState !== input.state) {
    throw new ServiceHttpError(400, "OAuth state mismatch");
  }
  const transaction = await input.service.consumeOauth(input.state);
  if (!transaction) {
    throw new ServiceHttpError(400, "OAuth transaction is missing or expired");
  }
  return transaction;
}

export async function completeAuthorization(input: {
  readonly service: DurableObjectStub<MapsServiceCell>;
  readonly config: OAuthConfig;
  readonly state: string;
  readonly code: string;
  readonly cookieState: string | undefined;
  readonly fetch: typeof fetch;
}): Promise<{ user: MapsUser; returnTo: string; proofExpiresAt: number }> {
  const { transaction, returnTo } =
    await consumeAuthorizationTransaction(input);
  const profile = await createIdentityClient(
    input.config,
    input.fetch,
  ).exchange(
    input.code,
    transaction,
    `${input.config.publicUrl}/auth/callback`,
  );
  return {
    user: await input.service.upsertUser({
      authSubject: profile.subject,
      username: profile.username,
      displayName: profile.displayName,
      isAdmin: profile.roles.has("admin"),
    }),
    returnTo,
    proofExpiresAt: profile.expiresAt,
  };
}
