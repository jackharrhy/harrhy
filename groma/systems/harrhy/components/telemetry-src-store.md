---
type: C4 Component
title: Store
status: stable
groma:
  id: telemetry-src-store
  parent: harrhy
  code:
    - scanner: typescript
      file: apps/telemetry/src/store.ts
---

## Derived relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [apps/telemetry/src/store.ts](../../../../apps/telemetry/src/store.ts) | [apps/telemetry/src/orb.ts](../../../../apps/telemetry/src/orb.ts) | Invokes supplied callbacks: getDatabaseSize, onPulses, scheduleAlarm | typescript |
