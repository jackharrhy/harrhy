import { importJWK, SignJWT, type JWK } from "jose";

export interface PublicRsaJwk {
  readonly kty: "RSA";
  readonly use: "sig";
  readonly alg: "RS256";
  readonly kid: string;
  readonly n: string;
  readonly e: string;
}

/**
 * Extracts strictly the public RSA JWK fields (`kty`, `use`, `alg`, `kid`, `n`, `e`)
 * from a parsed JWK object. Never exposes private key material.
 */
function extractPublicJwkFromObject(
  parsed: unknown,
  defaultKid?: string,
): PublicRsaJwk | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.kty !== "RSA" ||
    typeof obj.n !== "string" ||
    typeof obj.e !== "string" ||
    !obj.n ||
    !obj.e
  ) {
    return null;
  }
  const kid =
    typeof obj.kid === "string" && obj.kid.trim() ? obj.kid.trim() : defaultKid;
  if (!kid) return null;
  return {
    kty: "RSA",
    use: "sig",
    alg: "RS256",
    kid,
    n: obj.n,
    e: obj.e,
  };
}

/**
 * Extracts strictly the public RSA JWK fields (`kty`, `use`, `alg`, `kid`, `n`, `e`)
 * from a private JWK JSON string. Never exposes private key material.
 */
function extractPublicJwk(
  privateJwkJson: string | undefined | null,
): PublicRsaJwk | null {
  if (!privateJwkJson?.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(privateJwkJson);
  } catch {
    return null;
  }
  return extractPublicJwkFromObject(parsed, "harrhy-oidc-1");
}

export function buildOidcDiscovery(origin: string) {
  const issuer = origin.replace(/\/+$/, "");
  return {
    issuer,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    response_types_supported: ["id_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    claims_supported: ["iss", "sub", "aud", "exp", "iat", "jti"],
  };
}

export function buildJwksDocument(
  privateJwkJson: string | undefined | null,
  previousPublicJwksJson?: string | null,
): {
  keys: PublicRsaJwk[];
} {
  const keys: PublicRsaJwk[] = [];
  const seenKids = new Set<string>();
  const active = extractPublicJwk(privateJwkJson);
  if (active) {
    keys.push(active);
    seenKids.add(active.kid);
  }
  if (previousPublicJwksJson?.trim()) {
    try {
      const parsed = JSON.parse(previousPublicJwksJson);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const prev = extractPublicJwkFromObject(entry);
          if (prev && !seenKids.has(prev.kid)) {
            keys.push(prev);
            seenKids.add(prev.kid);
          }
        }
      }
    } catch {
      // Ignore malformed previous JWKS JSON so active signing key stays served.
    }
  }
  return { keys };
}

/**
 * Signs a short-lived RS256 OIDC JWT using `jose` for AWS STS
 * AssumeRoleWithWebIdentity (zero long-lived AWS credentials).
 */
export async function signOidcJwt(
  privateJwkJson: string,
  claims: {
    iss: string;
    sub: string;
    aud: string;
    ttlSeconds?: number;
    nowSec?: number;
  },
): Promise<string> {
  const pub = extractPublicJwk(privateJwkJson);
  if (!pub) {
    throw new Error("Invalid OIDC_SIGNING_JWK: expected RSA private JWK");
  }
  const parsedJwk = JSON.parse(privateJwkJson) as JWK;
  const { key_ops: _keyOps, ...sanitizedJwk } = parsedJwk;
  const privateKey = await importJWK(sanitizedJwk, "RS256");

  const now = claims.nowSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(Math.max(claims.ttlSeconds ?? 300, 60), 900);

  return await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", typ: "JWT", kid: pub.kid })
    .setIssuer(claims.iss.replace(/\/+$/, ""))
    .setSubject(claims.sub)
    .setAudience(claims.aud)
    .setIssuedAt(now)
    .setNotBefore(now - 5)
    .setExpirationTime(now + ttl)
    .setJti(crypto.randomUUID())
    .sign(privateKey);
}
