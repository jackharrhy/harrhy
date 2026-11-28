# Shared Workspace (Cap’n Web Prototype)

Disposable Cap’n Web multiplayer prototype exploring principal-bound room capabilities, ACL revocation epochs, idempotent receipts, citations, and lease enforcement.

## Setup and Checks

Requires Node 26 and the repository's pinned pnpm:

```sh
pnpm --filter @harrhy/shared-workspace... install --frozen-lockfile
pnpm --filter @harrhy/shared-workspace check
```

From this directory, run the full suite inside a loopback-only Bubblewrap sandbox:

```sh
NODE_BIN=/path/to/real/node ./sandbox-test.sh
```

## Module Layout

- `access.ts`: fixture identities and ACL checks.
- `room.ts`: principal-bound room capabilities, receipts, citations, and observers.
- `storage.ts`: single-writer SQLite commit ordering.
- `toy.ts`: local and Cap’n Web loopback WebSocket adapters (`home` and `away` endpoints, each with `Familiar` and `scoped` rooms).

## Behavior and Test Suites

- **Capabilities & revocation:** `open()` and opaque `RoomRef` resolve live ACLs into epoch-bound handles. Revoking read or send advances the principal's room epoch, invalidating prior handles and canceling `observe(sink)` callbacks before acknowledging revoke (bytes already handed to the socket cannot be recalled).
- **Receipts & citations:** Sends commit transcript + receipt atomically; retry key is `(host/room, principal, clientId)` (identical input returns the original receipt, changed input conflicts). `chooseCitation()` copies an exact UTF-16 slice without granting source authority.
- **`__tests__/wire.test.ts`:** loopback Cap’n Web conformance and a deterministic lost-ack retry check (`node --test --test-name-pattern='lost acknowledgment' __tests__/wire.test.ts`).
- **`__tests__/lease.test.ts`:** three-process fixture (one SQLite ACL authority, two worker processes) testing 750 ms read leases, dropped revocation notices, and reconnect enforcement.
- **`__tests__/suggestion.test.ts`:** local immutable proposal/approval state fixture.

## Optional Harnesses

- **CPU-pinned relay bench:** `NODE_BIN=/path/to/node ./room-ref-bench.sh <cpuA> <cpuB>` compares in-process, cross-process, and 20 ms loopback-relay resolve+read latency and disconnect/revoke handling.
- **Toxiproxy matrix:** `TOXIPROXY_BIN=/path/to/toxiproxy-server NODE_BIN=/path/to/node ./sandbox-test.sh` adds injected TCP latency, disconnect, and blackhole checks (Shopify `toxiproxy` v2.12.0).
- **KVM lab:** `pnpm --filter @harrhy/shared-workspace lab:kvm` (Linux x86_64 with `/dev/kvm`, QEMU, Python 3, bsdtar, e2fsprogs, curl, tar, xz) runs two Playwright contexts and ephemeral guest-loopback SSH across a cold VM boot (inputs pinned in `__tests__/kvm/apks.sha256`; override via `HARRHY_SHARED_WORKSPACE_APKS`).

## Scope Limits

Prototype only: synthetic credentials, single-writer store (rewritten per mutation), in-memory subscription cursors, and no federation, browser UI, or production hardening.
