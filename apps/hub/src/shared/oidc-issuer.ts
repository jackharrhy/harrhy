export interface PublicRsaJwk {
  readonly kty: "RSA";
  readonly use: "sig";
  readonly alg: "RS256";
  readonly kid: string;
  readonly n: string;
  readonly e: string;
}

const enc = new TextEncoder();

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? enc.encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Extracts strictly the public RSA JWK fields (`kty`, `use`, `alg`, `kid`, `n`, `e`)
 * from a private JWK JSON string. Never exposes private key material.
 */
function extractPublicJwk(
  privateJwkJson: string | undefined | null,
): PublicRsaJwk | null {
  if (!privateJwkJson?.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(privateJwkJson) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (
    parsed.kty !== "RSA" ||
    typeof parsed.n !== "string" ||
    typeof parsed.e !== "string" ||
    !parsed.n ||
    !parsed.e
  ) {
    return null;
  }
  const kid =
    typeof parsed.kid === "string" && parsed.kid.trim()
      ? parsed.kid.trim()
      : "harrhy-oidc-1";
  return {
    kty: "RSA",
    use: "sig",
    alg: "RS256",
    kid,
    n: parsed.n,
    e: parsed.e,
  };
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

export function buildJwksDocument(privateJwkJson: string | undefined | null): {
  keys: PublicRsaJwk[];
} {
  const pub = extractPublicJwk(privateJwkJson);
  return { keys: pub ? [pub] : [] };
}

/**
 * Signs a short-lived RS256 OIDC JWT using WebCrypto SubtleCrypto for AWS STS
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
  const privateJwk = JSON.parse(privateJwkJson) as JsonWebKey;
  const key = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const now = claims.nowSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(Math.max(claims.ttlSeconds ?? 300, 60), 900);
  const header = { alg: "RS256", typ: "JWT", kid: pub.kid };
  const payload = {
    iss: claims.iss.replace(/\/+$/, ""),
    sub: claims.sub,
    aud: claims.aud,
    iat: now,
    nbf: now - 5,
    exp: now + ttl,
    jti: crypto.randomUUID(),
  };

  const signingInput = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}`;
  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    enc.encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
}
