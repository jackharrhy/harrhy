/**
 * Shared human-readable account label & handle-to-DID resolution for Hub
 * management views (Lists, Plow, Harbour). Never leak raw `did:plc:...` strings
 * in default UI text; resolve ATProto handles and keep raw DIDs hover-only.
 */

const SYSTEM_ACTOR_LABELS: Record<string, string> = {
  "system:admin-import": "Admin import",
  "system:admin-sync": "Nightmail sync",
  "system:seed": "System",
  "system:migration": "Migration",
  "system:scheduler": "Scheduler",
  "public:web": "Public signup",
};

interface CachedLabel {
  label: string;
  expiresAt: number;
}

const DID_LABEL_CACHE = new Map<string, CachedLabel>();
const CACHE_TTL_MS = 10 * 60 * 1000;

function formatSystemActorLabel(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "System";
  const direct = SYSTEM_ACTOR_LABELS[trimmed];
  if (direct) return direct;
  if (trimmed.startsWith("system:")) {
    const rest = trimmed.slice("system:".length).replace(/[-_]+/g, " ");
    return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : "System";
  }
  return null;
}

function formatHandleLabel(handle: string): string {
  const clean = handle.trim().replace(/^@+/, "");
  return clean ? `@${clean}` : "Account";
}

function truncateDid(did: string): string {
  const trimmed = did.trim();
  if (trimmed.length <= 20) return trimmed;
  return `${trimmed.slice(0, 14)}…${trimmed.slice(-4)}`;
}

async function verifyHandleForDid(
  handle: string,
  expectedDid: string,
  options?: { pdsUrl?: string; fetchFn?: typeof fetch },
): Promise<boolean> {
  const cleanHandle = handle.trim().replace(/^@+/, "").toLowerCase();
  if (!cleanHandle || !cleanHandle.includes(".")) return false;

  const fetchImpl = options?.fetchFn ?? fetch;
  const endpoints: string[] = [];
  if (options?.pdsUrl) {
    endpoints.push(
      new URL(
        `/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(cleanHandle)}`,
        options.pdsUrl,
      ).toString(),
    );
  }
  endpoints.push(
    `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(cleanHandle)}`,
  );

  for (const endpoint of endpoints) {
    try {
      const res = await fetchImpl(endpoint, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { did?: string };
      const resolvedDid = typeof data.did === "string" ? data.did.trim() : "";
      if (resolvedDid) {
        return resolvedDid === expectedDid;
      }
    } catch {
      // Try next resolver
    }
  }
  return false;
}

export async function fetchDidHandle(
  did: string,
  pdsUrl?: string,
  fetchFn?: typeof fetch,
): Promise<string | null> {
  const now = Date.now();
  const useCache = !fetchFn;
  if (useCache) {
    const cached = DID_LABEL_CACHE.get(did);
    if (cached && cached.expiresAt > now) {
      return cached.label;
    }
  }

  const fetchImpl = fetchFn ?? fetch;
  let handle: string | null = null;
  if (did.startsWith("did:plc:")) {
    try {
      const res = await fetchImpl(
        `https://plc.directory/${encodeURIComponent(did)}`,
        {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(2500),
        },
      );
      if (res.ok) {
        const doc = (await res.json()) as { alsoKnownAs?: string[] };
        const candidates = (doc.alsoKnownAs ?? [])
          .filter((u) => u.startsWith("at://"))
          .slice(0, 3);
        for (const atUri of candidates) {
          const candidateHandle = atUri.slice("at://".length).trim();
          if (
            candidateHandle &&
            (await verifyHandleForDid(candidateHandle, did, {
              pdsUrl,
              fetchFn: fetchImpl,
            }))
          ) {
            handle = formatHandleLabel(candidateHandle);
            break;
          }
        }
      }
    } catch {
      // Fall through to PDS lookup or fallback
    }
  } else if (did.startsWith("did:web:")) {
    const domain = did.slice("did:web:".length).split(":")[0];
    if (domain) handle = formatHandleLabel(domain);
  }

  if (!handle && pdsUrl && did.startsWith("did:")) {
    try {
      const url = new URL(
        `/xrpc/com.atproto.repo.describeRepo?repo=${encodeURIComponent(did)}`,
        pdsUrl,
      );
      const res = await fetchImpl(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          handle?: string;
          handleIsCorrect?: boolean;
        };
        if (
          data.handle &&
          data.handleIsCorrect !== false &&
          (await verifyHandleForDid(data.handle, did, {
            pdsUrl,
            fetchFn: fetchImpl,
          }))
        ) {
          handle = formatHandleLabel(data.handle);
        }
      }
    } catch {
      // Ignore network errors
    }
  }

  if (handle && useCache) {
    DID_LABEL_CACHE.set(did, { label: handle, expiresAt: now + CACHE_TTL_MS });
  }
  return handle;
}

/**
 * Resolve a set of actor/subject DIDs to human-readable labels (`@handle`,
 * `Admin import`, etc.). Raw `did:plc:...` values are never returned as labels.
 */
export async function resolveAccountLabels(
  dids: Iterable<string>,
  options?: {
    known?: Record<string, string>;
    pdsUrl?: string;
    skipNetwork?: boolean;
    fetchFn?: typeof fetch;
  },
): Promise<Record<string, string>> {
  const labels: Record<string, string> = {};
  const toResolve: string[] = [];
  const seen = new Set<string>();

  for (const raw of dids) {
    const did = raw.trim();
    if (!did || seen.has(did)) continue;
    seen.add(did);

    const sys = formatSystemActorLabel(did);
    if (sys) {
      labels[did] = sys;
      continue;
    }
    const known = options?.known?.[did];
    if (known) {
      labels[did] = known.startsWith("@") ? known : formatHandleLabel(known);
      continue;
    }
    if (!did.startsWith("did:")) {
      labels[did] = did;
      continue;
    }
    toResolve.push(did);
  }

  if (!options?.skipNetwork && toResolve.length > 0) {
    await Promise.all(
      toResolve.slice(0, 25).map(async (did) => {
        const resolved = await fetchDidHandle(
          did,
          options?.pdsUrl,
          options?.fetchFn,
        );
        if (resolved) labels[did] = resolved;
      }),
    );
  }

  return labels;
}

/**
 * Format any actor/subject DID for display in manage UI tables.
 * Falls back to a truncated DID if no verified handle is available.
 */
export function displayAccountLabel(
  raw: string,
  labels?: Record<string, string>,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return "System";
  const resolved = labels?.[trimmed];
  if (resolved) return resolved;
  const sys = formatSystemActorLabel(trimmed);
  if (sys) return sys;
  if (trimmed.startsWith("did:web:")) {
    const domain = trimmed.slice("did:web:".length).split(":")[0];
    if (domain) return formatHandleLabel(domain);
  }
  if (trimmed.startsWith("did:")) {
    return truncateDid(trimmed);
  }
  return trimmed;
}

/**
 * Resolve a user-entered account handle (e.g. `jack.harrhy.xyz` or `@alex.example.com`)
 * or raw DID into a canonical DID for ReBAC grants.
 */
export async function resolveAccountInputToDid(
  input: string,
  options?: { pdsUrl?: string },
): Promise<string> {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("did:")) return trimmed;
  const handle = trimmed.replace(/^@+/, "").toLowerCase();
  if (!handle.includes(".")) return trimmed;

  const endpoints: string[] = [];
  if (options?.pdsUrl) {
    endpoints.push(
      new URL(
        `/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
        options.pdsUrl,
      ).toString(),
    );
  }
  endpoints.push(
    `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
  );

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = (await res.json()) as { did?: string };
        if (data.did && data.did.startsWith("did:")) {
          DID_LABEL_CACHE.set(data.did, {
            label: formatHandleLabel(handle),
            expiresAt: Date.now() + CACHE_TTL_MS,
          });
          return data.did;
        }
      }
    } catch {
      // Try next resolver
    }
  }

  throw new Error(`Could not resolve account handle "${handle}".`);
}
