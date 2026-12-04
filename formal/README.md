# `formal/` — Harrhy Monorepo Lean 4 + Mathlib Formal Verification & Drizzle Codegen

Single canonical source of truth for **every Drizzle SQLite schema** and **mini-Zanzibar ReBAC model** across the `harrhy` monorepo.

## Layout

- **`HarrhyFormal/Core/`**
  - `NormalForm.lean` — Functional dependencies, Armstrong's axioms, closure soundness, superkeys, candidate keys, 3NF, BCNF, `bcnf_implies_3nf`, Heath's lossless-join check, and FK superkey integrity over Mathlib `Finset`.
  - `Zanzibar.lean` — Generic cycle-safe, total mini-Zanzibar ReBAC evaluator (`direct`, `computed`, `tupleToUserset`, `union`).
  - `DrizzleCodegen.lean` — Generic Lean → `drizzle-orm/sqlite-core` TypeScript code generator.
- **`HarrhyFormal/Schemas/`**
  - `Orbit.lean` → `packages/orbit/src/rebac-schema.gen.ts` (2 tables)
  - `TeaCMS.lean` → `apps/teacms/src/site-schema.gen.ts`, `apps/hub/src/plugins/{contact-form,guestbook}/schema.gen.ts` (6 tables + TeaCMS Zanzibar proofs)
  - `Telemetry.lean` → `apps/telemetry/src/schema.gen.ts` (7 tables)
  - `Harbour.lean` → `apps/hub/src/orbs/harbour-schema.gen.ts` (16 tables, 19 FKs + Harbour Zanzibar proofs + legacy BCNF counterexample)

## Usage

```bash
# On a fresh checkout, fetch prebuilt Mathlib .olean cache once:
cd formal && mise exec -- lake exe cache get

# Prove all theorems & regenerate every Drizzle *.gen.ts across the monorepo:
mise run formal
```
