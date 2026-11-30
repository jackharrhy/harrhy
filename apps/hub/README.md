# `@harrhy/hub`

Thin `Host`-dispatching Cloudflare Worker / `workerd` entrypoint composing Remix 3 sub-routers over Durable Objects and R2.

## Subdomains & domains

- `jack.localhost:4200` / `jackharrhy.com` — Garden public site (`src/routers/garden.ts`)
- `teacms.localhost:4200` / `teacms.harrhy.xyz` — TeaCMS editor (`@harrhy/teacms`)
- `andrew.localhost:4200` / `andrewgossecomposer.com` — Andrew Gosse standalone site
- `luke.localhost:4200` / `luke.jackharrhy.dev` — Luke Blackmore standalone site
- `clank.localhost:4200` / `clank.harrhy.xyz` — Private Spaces & docs/tasks workbench (`src/routers/clank.ts`)
- `auth.localhost:4200` / `auth.harrhy.xyz` — PDS login, claim, and `/bounce` handoff (`src/routers/auth.ts`)

## Development & checks

```sh
pnpm run hub:dev
pnpm run hub:check
```
