# Harrhy Typechecked Guides (`.guides/`)

Canonical, compiler-verified code examples for Harrhy's core patterns. Every `.ts`/`.tsx` file here is typechecked in CI by `pnpm run typecheck:tsrs` (`scripts/tooling/tsrs-check.mjs`) so examples cannot drift from workspace types.

> **For agents:** Use as **targeted reference**, not ambient context. Only read the guide matching the subsystem you are editing.

| Guide                                  | When to read                                                                                                                    |
| :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| [remix3-traps.tsx](./remix3-traps.tsx) | Writing Remix 3.4 components, `css()` mixins, routes, or `unsafeHTML` scripts (prevents Remix 2 / React hallucinations).        |
| [hub-context.ts](./hub-context.ts)     | Wiring Hub routes, reading secrets with `Redacted`, or deciding between `createHubContext` vs `AsyncLocalStorage`.              |
| [orbit-orb.ts](./orbit-orb.ts)         | Writing or testing `@harrhy/orbit` SQLite Durable Objects (`defineOrb`, `OrbRuntime.callMethod`, `readView`) without Miniflare. |
