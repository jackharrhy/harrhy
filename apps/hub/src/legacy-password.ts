import bcrypt from "bcryptjs";

function decodePasslibAb64(input: string): Uint8Array {
  const std = input.replace(/\./g, "+");
  const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(a), enc.encode(b));
}

/**
 * Verifies a plaintext password against a ZITADEL-exported encoded hash:
 * - `$pbkdf2-sha256$<iterations>$<ab64-salt>$<ab64-dk>` (Passlib adapted base64)
 * - `$2a$...` / `$2b$...` / `$2y$...` (bcrypt)
 */
export async function verifyLegacyPasswordHash(
  password: string,
  encodedHash: string,
): Promise<boolean> {
  if (!password || !encodedHash) return false;

  if (encodedHash.startsWith("$pbkdf2-sha256$")) {
    const parts = encodedHash.split("$");
    // ["", "pbkdf2-sha256", iterations, salt, dk]
    if (parts.length !== 5) return false;
    const iterations = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isFinite(iterations) || iterations < 1000) return false;
    try {
      const salt = decodePasslibAb64(parts[3] ?? "");
      const expectedDk = decodePasslibAb64(parts[4] ?? "");
      const enc = new TextEncoder();
      const baseKey = await crypto.subtle.importKey(
        "raw",
        enc.encode(password),
        { name: "PBKDF2" },
        false,
        ["deriveBits"],
      );
      const derived = new Uint8Array(
        await crypto.subtle.deriveBits(
          {
            name: "PBKDF2",
            hash: "SHA-256",
            salt: salt as BufferSource,
            iterations,
          },
          baseKey,
          expectedDk.length * 8,
        ),
      );
      return timingSafeEqualBytes(derived, expectedDk);
    } catch {
      return false;
    }
  }

  if (
    encodedHash.startsWith("$2a$") ||
    encodedHash.startsWith("$2b$") ||
    encodedHash.startsWith("$2y$")
  ) {
    const normalized = encodedHash.startsWith("$2y$")
      ? `$2a$${encodedHash.slice(4)}`
      : encodedHash;
    try {
      return await bcrypt.compare(password, normalized);
    } catch {
      return false;
    }
  }

  return false;
}

export interface AccountAliasRecord {
  loginName: string;
  handle: string;
  did: string;
  legacyId?: string;
  legacyHash?: string;
}

export function accountAliasKvKey(rawLogin: string): string {
  return `account-alias:${rawLogin.trim().replace(/^@+/, "").toLowerCase()}`;
}

/**
 * Updates an account's password on our self-hosted PDS via the admin XRPC
 * endpoint (`com.atproto.admin.updateAccountPassword`) using HTTP Basic auth.
 */
export async function adminUpdatePdsPassword(
  pdsUrl: string,
  adminPassword: string,
  did: string,
  newPassword: string,
): Promise<void> {
  const base = pdsUrl.replace(/\/+$/, "");
  const auth = btoa(`admin:${adminPassword}`);
  const res = await fetch(
    `${base}/xrpc/com.atproto.admin.updateAccountPassword`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ did, password: newPassword }),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `PDS admin password update failed (${res.status}): ${text.slice(0, 120)}`,
    );
  }
}
