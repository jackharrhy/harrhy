# `formal/` — Harrhy Monorepo Lean 4 Formal Verification & Codegen (Zero Dependencies)

Pure **Lean 4.36.0 Core** (zero Mathlib, ~2s cold builds) single source of truth for every Drizzle SQLite schema, mini-Zanzibar ReBAC model, runtime topology, and high-value domain state machine in `harrhy`.

## 4-Layer Architecture

- **`HarrhyFormal/Data/`** — Pure declarative specs ONLY (zero proofs, zero emitters): `Types`, `Orbit`, `TeaCMS`, `Telemetry`, `Harbour`, `Machines`, `Topology`.
- **`HarrhyFormal/Semantics/`** — Pure formal semantics & executable checkers: `NormalForm` (List-based Armstrong's axioms + `SqlType`-checked FKs), `Zanzibar` (inductive `Derives`), `StateMachine` (deduplicated BFS reachability), `Topology` (transitive loop check + Orb→Table ownership).
- **`HarrhyFormal/Proofs/`** — Universal `∀` meta-theorems & verified domain invariants (zero `sorry`s): `NormalForm`, `Zanzibar` (`∀ tuples` monotonicity, non-escalation, delegation boundary, plugin-viewer isolation), `StateMachines` (universal `prune_never_deletes_unarchived`), `System`.
- **`HarrhyFormal/Codegen/`** — Pure emitters consuming verified `Data/`:
  - `Drizzle.lean` → all 6 Drizzle `*.gen.ts` modules (31 tables)
  - `Zanzibar.lean` → `packages/orbit/src/rebac-models.gen.ts`
  - `StateMachine.lean` → `harbour-job`, `page-visibility`, `gear` `*.machine.gen.ts`
  - `Topology.lean` → `formal/TOPOLOGY.md` (100% derived ER diagrams) + `apps/telemetry/src/topology-spec.gen.ts`

## Usage

```bash
mise run formal
```
