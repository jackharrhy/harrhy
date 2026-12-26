# `formal/` — Harrhy Monorepo Lean 4 Formal Verification & IR (`formal/ir.gen.json`)

Pure **Lean 4.36.0 Core** (zero Mathlib) single source of truth for every Drizzle SQLite schema, mini-Zanzibar ReBAC model, runtime topology, and domain state machine in `harrhy`.

## Architecture

- **`HarrhyFormal/Data/`** — Pure declarative specs ONLY (zero proofs, zero string codegen): domain table schemas & relations, `Orbs`, `Machines`, `Operations`, `Topology`, and `Drt`.
- **`HarrhyFormal/Semantics/`** — Pure formal semantics & executable checkers: `NormalForm` (Armstrong's axioms + `SqlType`-checked FKs), `Zanzibar` (inductive `Derives`), `StateMachine` (BFS reachability), `Topology` (transitive loop freedom + Orb→Table ownership), `Operations` (coverage, append-only audit logs, row-level scope isolation).
- **`HarrhyFormal/Proofs/`** — Universal `∀` meta-theorems & verified domain invariants (zero `sorry`s): `NormalForm`, `Zanzibar`, `StateMachines`, `System`, `Orbs`, `Operations`.
- **`HarrhyFormal/Codegen/Ir.lean`** — Single `Lean.ToJson` IR serializer emitting `formal/ir.gen.json`, consumed by `scripts/emit-formal.ts` to produce AOT TypeScript (`*.gen.ts`, `@harrhy/orbit/catalog`) and `formal/TOPOLOGY.md`.

## Usage

```bash
mise run formal
```
