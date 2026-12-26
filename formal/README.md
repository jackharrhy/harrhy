# `formal/` — Harrhy App Lean 4 Specs & Domain Proofs (`HarrhyFormal`)

Pure **Lean 4.36.0 Core** (zero Mathlib) Harrhy-specific formal data definitions and domain proofs built on the generic [`OrbitFormal`](../packages/orbit/formal/) kernel library.

## Architecture

- **`packages/orbit/formal/` (`OrbitFormal`)** — Generic, zero-app-coupled Lean 4 kernel: spec types (`Types`), `orbit_tuples` & `orbit_audit_log` (`Orbit`), formal semantics (`NormalForm`, `Zanzibar`, `StateMachine`, `Topology`, `Operations`), universal `∀` library theorems (`closure_sound`, `derives_monotone`, `evalRebac_sound`, `check_sound`, `upsert_preserves_foreign_scope`, `upsert_reparent_requires_both_scopes`, `delete_preserves_foreign_scope`, `reparent_revokes_old_owner_tuple`, `delete_revokes_owner_tuple`, `read_policy_fail_closed`, `no_unilateral_parent_escalation`), and generic `OrbitIrBundle` JSON serializer (`Codegen/Ir`).
- **`formal/HarrhyFormal/Data/`** — Harrhy's 19 declarative domain modules (table schemas & relations, `Orbs`, `Machines`, `Operations`, `Topology`, and `Drt`).
- **`formal/HarrhyFormal/Proofs/`** — Harrhy's domain-specific invariants (zero `sorry`s): `NormalForm`, `Zanzibar`, `StateMachines`, `System`, `Orbs`, `Operations`.
- **`formal/Main.lean`** — Assembles Harrhy's `OrbitIrBundle` and emits `formal/ir.gen.json`, consumed by `scripts/emit-formal.ts` (via `@harrhy/orbit/codegen`) to generate `@harrhy/spec/*`, Drizzle schemas, state machines, operation catalogs, and `formal/TOPOLOGY.md`.

## Usage

```bash
mise run formal
```
