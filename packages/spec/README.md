# `@harrhy/spec`

Harrhy-specific brand registry and Lean-generated catalogs emitted from `formal/` (`HarrhyFormal`) via `mise run formal`.

## Entry points

- `@harrhy/spec/brand` — canonical site/node brand metadata (`BASE_DOMAIN`, `SITE_BRAND_IDS`, `SITE_BRANDS`, `BRANDS`).
- `@harrhy/spec/catalog` — Lean-generated `ORB_CATALOG` and `OrbNodeId`.
- `@harrhy/spec/rebac` — Lean-generated mini-Zanzibar `*_REBAC_MODEL` definitions and Silicon Harbour entity-kind access policies.
- `@harrhy/spec/read-policies` — Lean-generated `*_VIEW_POLICIES` and `*_QUERY_POLICIES` maps.
- `@harrhy/spec/drt` — Lean-evaluated Differential Regression Testing (DRT) oracle vectors.

## Check

```sh
pnpm --filter @harrhy/spec run check
```
