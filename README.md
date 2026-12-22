# Harrhy

A monorepo for Jack Harrhy’s personal platform: `workerd` / Cloudflare Worker Hub, TeaCMS, Telemetry Studio, `@harrhy/ui`, local status board HUD, and shared Remix 3 packages.

[Development guide](docs/development.md) · [Project docs](docs/) · [Contributor guidance](AGENTS.md) · [Legacy cold storage](legacy/README.md)

### Apps

<!-- prettier-ignore -->
| Workspace | What it runs | Guide |
| --- | --- | --- |
| [`@harrhy/hub`](apps/hub/) | Unified `workerd` / Cloudflare Worker public hub (Garden, TeaCMS, Silicon Harbour, Where the Plow, Orbit Orbs, ATProto Auth/Spaces, and Site Plugins including 8mb) | [README](apps/hub/README.md) |
| [`@harrhy/teacms`](apps/teacms/) | Composable Remix 3 multi-site CMS and `SiteOrb` data model | [README](apps/teacms/README.md) |
| [`@harrhy/telemetry`](apps/telemetry/) | Standalone OTLP wide-event collector, trace waterfall, privacy analytics, edge globe, and `@harrhy/board` topology over DO SQLite and R2 | [README](apps/telemetry/README.md) |
| [`@harrhy/ui-app`](apps/ui/) | Internal `@harrhy/ui` component showcase and theme workbench | [README](apps/ui/README.md) |
| [`@harrhy/board-app`](apps/board/) | Native Rust CLI and macOS SwiftUI always-on-top agent status board | [README](apps/board/README.md) |

### Packages

<!-- prettier-ignore -->
| Workspace | What it provides | Guide |
| --- | --- | --- |
| [`@harrhy/atproto`](packages/atproto/) | Standalone ATProto OAuth, PDS client, ATProto Spaces (`@atproto/lex-space`), and Lexicons | [README](packages/atproto/README.md) |
| [`@harrhy/board`](packages/board/) | Local board camera, input, and geometry | [README](packages/board/README.md) |
| [`@harrhy/harbour-importers`](packages/harbour-importers/) | Pure ATS, custom career-page, event, news, and TechNL RSS importers for `workerd` and Node | [README](packages/harbour-importers/README.md) |
| [`@harrhy/json-schema`](packages/json-schema/) | Remix data schemas with JSON Schema descriptions | [README](packages/json-schema/README.md) |
| [`@harrhy/logger`](packages/logger/) | Request and job wide-event logging and span primitives | [README](packages/logger/README.md) |
| [`@harrhy/mcp`](packages/mcp/) | Official SDK HTTP MCP transport and typed tool bindings | [README](packages/mcp/README.md) |
| [`@harrhy/orbit`](packages/orbit/) | Unified schema-first Durable Object Orbs on `remix/data-table`, `remix/data-schema`, and Cap’n Web | [README](packages/orbit/README.md) |
| [`@harrhy/prose`](packages/prose/) | TipTap 3 Obsidian-flavored Markdown editor and zero-flash SSR renderer | [README](packages/prose/README.md) |
| [`@harrhy/request-body`](packages/request-body/) | Bounded Web request-body reading | [README](packages/request-body/README.md) |
| [`@harrhy/result`](packages/result/) | Success and failure values and helpers | [README](packages/result/README.md) |
| [`@harrhy/ui`](packages/ui/) | Native Remix components and semantic themes | [README](packages/ui/README.md) |

### Legacy

Archived apps, packages, experiments, and Rust crates live in [`legacy/`](legacy/README.md) and are excluded from `pnpm-workspace.yaml` and CI.
