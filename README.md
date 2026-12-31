# Harrhy

Personal platform monorepo: `workerd` / Cloudflare Worker Hub, Infra observability studio, `hostd` host stats daemon, `harrhy` CLI, Lean 4 formal specifications (`formal/`), and shared Remix 3 packages.

[Contributor guidance](AGENTS.md) · [System topology (Lean-generated)](formal/TOPOLOGY.md) · [Legacy cold storage](legacy/README.md)

### Apps

<!-- prettier-ignore -->
| Workspace | What it runs |
| --- | --- |
| [`@harrhy/hub`](apps/hub/) | Unified `workerd` Worker (`harrhy.xyz`, TeaCMS, Silicon Harbour, Where the Plow, Mailing Lists, 4orm, Auth, UI Showcase, and Site Plugins) |
| [`@harrhy/infra`](apps/infra/) | Standalone OTLP collector, trace waterfall, analytics, live edge globe, system canvas, and live Orb/RPC docs (`infra.harrhy.xyz`) |
| [`@harrhy/hostd`](apps/hostd/) | Host-metrics collector daemon (`bowring` / `newport`) feeding `apps/infra` |
| [`@harrhy/cli`](apps/cli/) | Operator CLI (`harrhy`) with schema-driven Orb RPC & inspection derived from Lean `ORB_CATALOG` |

### Packages

<!-- prettier-ignore -->
| Workspace | What it provides |
| --- | --- |
| [`@harrhy/atproto`](packages/atproto/) | ATProto OAuth, PDS client, ATProto Spaces (`@atproto/lex-space`), and Lexicons |
| [`@harrhy/canvas`](packages/canvas/) | JSON Canvas 1.0 viewport, geometry, and interactive Remix 3 board component |
| [`@harrhy/harbour-importers`](packages/harbour-importers/) | ATS, career-page, event, news, and TechNL RSS importers for Silicon Harbour |
| [`@harrhy/host`](packages/host/) | Shared host-metrics types and wire format between `hostd` and `infra` |
| [`@harrhy/logger`](packages/logger/) | Structured OTLP wide-event logging and span primitives |
| [`@harrhy/orbit`](packages/orbit/) | Generic Durable Object Orbs over Drizzle SQLite, Cap'n Web RPC, Zanzibar ReBAC, MCP, `OrbitFormal` Lean 4 kernel (`packages/orbit/formal/`), and `@harrhy/orbit/codegen` |
| [`@harrhy/prose`](packages/prose/) | TipTap 3 Obsidian-flavored Markdown editor and SSR renderer |
| [`@harrhy/spec`](packages/spec/) | Harrhy brand metadata (`@harrhy/spec/brand`) and Lean-generated Orb catalog, ReBAC models, read policies, and DRT vectors |
| [`@harrhy/teacms`](packages/teacms/) | Multi-site Remix 3 CMS router and `SiteOrb` data model |
| [`@harrhy/ui`](packages/ui/) | Shared Remix 3 design system, themes, and `@harrhy/ui/studio` workbench primitives |

### Checks

```sh
mise run formal        # Lean 4 proofs & *.gen.ts codegen
pnpm run ci:preflight  # formatting, type-aware Vite+ lint, dependency checks and Knip
pnpm run typecheck:tsrs
```
