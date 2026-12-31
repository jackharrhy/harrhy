import type { AsyncKvAdapter } from "@harrhy/atproto";

export interface PdsAdminAccountInfo {
  readonly did: string;
  readonly handle: string;
  readonly email: string | null;
  readonly indexedAt: string | null;
  readonly deactivatedAt: string | null;
}

export interface PasswordResetRecord {
  readonly did: string;
  readonly handle: string;
  readonly createdByDid: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

const DEFAULT_RESET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_KV_PREFIX = "password-reset:";

function randomHex(bytesLen: number): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashResetToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function createPasswordResetToken(
  kv: AsyncKvAdapter,
  input: {
    did: string;
    handle: string;
    createdByDid: string;
    ttlMs?: number;
    nowMs?: number;
  },
): Promise<{ token: string; expiresAt: number }> {
  const now = input.nowMs ?? Date.now();
  const expiresAt = now + (input.ttlMs ?? DEFAULT_RESET_TTL_MS);
  const token = randomHex(24);
  const hash = await hashResetToken(token);
  const record: PasswordResetRecord = {
    did: input.did,
    handle: input.handle,
    createdByDid: input.createdByDid,
    createdAt: now,
    expiresAt,
  };
  await kv.put(`${RESET_KV_PREFIX}${hash}`, JSON.stringify(record));
  return { token, expiresAt };
}

export async function lookupPasswordResetToken(
  kv: AsyncKvAdapter,
  token: string,
  nowMs: number = Date.now(),
): Promise<PasswordResetRecord | null> {
  const clean = token.trim();
  if (!clean || clean.length < 16) return null;
  const hash = await hashResetToken(clean);
  const key = `${RESET_KV_PREFIX}${hash}`;
  const raw = await kv.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PasswordResetRecord;
    if (
      !parsed?.did ||
      !parsed?.handle ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    if (nowMs > parsed.expiresAt) {
      await kv.del(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function consumePasswordResetToken(
  kv: AsyncKvAdapter,
  token: string,
  nowMs: number = Date.now(),
): Promise<PasswordResetRecord | null> {
  const clean = token.trim();
  if (!clean || clean.length < 16) return null;
  const hash = await hashResetToken(clean);
  const key = `${RESET_KV_PREFIX}${hash}`;
  const raw = kv.take ? await kv.take(key) : await kv.get(key);
  if (!raw) return null;
  if (!kv.take) {
    await kv.del(key);
  }
  try {
    const parsed = JSON.parse(raw) as PasswordResetRecord;
    if (
      !parsed?.did ||
      !parsed?.handle ||
      typeof parsed.expiresAt !== "number" ||
      nowMs > parsed.expiresAt
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function adminBasicAuthHeader(adminPassword: string): string {
  return `Basic ${btoa(`admin:${adminPassword}`)}`;
}

/**
 * Lists all accounts hosted on our self-hosted PDS using
 * `com.atproto.sync.listRepos` + `com.atproto.admin.getAccountInfos`.
 */
export async function adminListPdsAccounts(
  pdsUrl: string,
  adminPassword: string,
): Promise<PdsAdminAccountInfo[]> {
  const base = pdsUrl.replace(/\/+$/, "");
  const authHeader = adminBasicAuthHeader(adminPassword);
  const dids: string[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ limit: "100" });
    if (cursor) qs.set("cursor", cursor);
    const res = await fetch(`${base}/xrpc/com.atproto.sync.listRepos?${qs}`, {
      headers: { Authorization: authHeader },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `PDS listRepos failed (${res.status}): ${text.slice(0, 120)}`,
      );
    }
    const body = (await res.json()) as {
      repos?: Array<{ did: string }>;
      cursor?: string;
    };
    for (const r of body.repos ?? []) {
      if (r.did) dids.push(r.did);
    }
    if (!body.cursor || !body.repos?.length) break;
    cursor = body.cursor;
  }

  if (dids.length === 0) return [];

  const accounts: PdsAdminAccountInfo[] = [];
  for (let i = 0; i < dids.length; i += 100) {
    const chunk = dids.slice(i, i + 100);
    const qs = new URLSearchParams();
    for (const did of chunk) qs.append("dids", did);
    const res = await fetch(
      `${base}/xrpc/com.atproto.admin.getAccountInfos?${qs}`,
      {
        headers: { Authorization: authHeader },
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `PDS getAccountInfos failed (${res.status}): ${text.slice(0, 120)}`,
      );
    }
    const body = (await res.json()) as {
      infos?: Array<{
        did: string;
        handle: string;
        email?: string;
        indexedAt?: string;
        deactivatedAt?: string;
      }>;
    };
    for (const info of body.infos ?? []) {
      accounts.push({
        did: info.did,
        handle: info.handle,
        email: info.email ?? null,
        indexedAt: info.indexedAt ?? null,
        deactivatedAt: info.deactivatedAt ?? null,
      });
    }
  }

  return accounts.toSorted((a, b) => a.handle.localeCompare(b.handle));
}

/**
 * Operator-side provisioning of a full-fat PDS account. Mints a single-use
 * invite code and creates the account with an unguessable random password so
 * the user cannot log in until they complete a one-time setup/reset link.
 */
export async function adminCreatePdsAccount(
  pdsUrl: string,
  adminPassword: string,
  input: { handle: string; email: string },
): Promise<{ did: string; handle: string }> {
  const base = pdsUrl.replace(/\/+$/, "");
  const authHeader = adminBasicAuthHeader(adminPassword);

  const invRes = await fetch(
    `${base}/xrpc/com.atproto.server.createInviteCode`,
    {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ useCount: 1 }),
    },
  );
  if (!invRes.ok) {
    const text = await invRes.text().catch(() => "");
    throw new Error(
      `PDS createInviteCode failed (${invRes.status}): ${text.slice(0, 120)}`,
    );
  }
  const invBody = (await invRes.json()) as { code?: string };
  if (!invBody.code) {
    throw new Error("PDS did not return an invite code.");
  }

  // Cryptographically random 32-byte password that is immediately discarded.
  const lockedPassword = `Harrhy!${randomHex(24)}`;
  const createRes = await fetch(
    `${base}/xrpc/com.atproto.server.createAccount`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        handle: input.handle,
        email: input.email,
        password: lockedPassword,
        inviteCode: invBody.code,
      }),
    },
  );
  if (!createRes.ok) {
    const errBody = (await createRes.json().catch(() => null)) as {
      message?: string;
      error?: string;
    } | null;
    throw new Error(
      errBody?.message ?? `PDS createAccount failed (${createRes.status})`,
    );
  }
  const created = (await createRes.json()) as { did: string; handle: string };
  return { did: created.did, handle: created.handle };
}
