---
type: C4 Component
title: Lean 4 Formal Specs
description: Pure Lean 4 Core source of truth proving and generating schemas, ReBAC, machines, ops, and topology.
status: stable
groma:
  id: lean-4-formal-specs
  parent: packages
  technology: Lean 4.36 (zero Mathlib)
---

Defines and machine-checks all 31 BCNF SQLite tables, universal Zanzibar ReBAC theorems, domain state machines, distributed topology (formal/TOPOLOGY.md), and HarbourOrb mutations; emits *.gen.ts via mise run formal.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [Lean 4 Formal Specs](lean-4-formal-specs.md "lean-4-formal-specs") | [apps/hub/src/orbs/harbour-orb.ts](../../../../../../apps/hub/src/orbs/harbour-orb.ts) | Generates Drizzle schema, ops, and machine | mise run formal |
| [Lean 4 Formal Specs](lean-4-formal-specs.md "lean-4-formal-specs") | [packages/orbit/src/rebac.ts](../../../../../../packages/orbit/src/rebac.ts) | Generates proven Zanzibar ReBAC models | mise run formal |
| [Lean 4 Formal Specs](lean-4-formal-specs.md "lean-4-formal-specs") | [apps/telemetry/src/orb.ts](../../../../../../apps/telemetry/src/orb.ts) | Generates schema, gear machine, and topology | mise run formal |
