---
type: C4 Actor
title: Jack (Operator)
description: Platform owner, Garden author, and Silicon Harbour superadmin.
status: stable
groma:
  id: jack-operator
---

Owns harrhy.xyz, writes in TeaCMS, monitors Telemetry ingestion gears, and delegates partner admin roles in Silicon Harbour.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [Jack (Operator)](jack-operator.md "jack-operator") | [Hub Worker (apps/hub)](../systems/harrhy/containers/hub/container.md "hub") | Authors content and administers platform | HTTPS, Cap'n Web |
| [Jack (Operator)](jack-operator.md "jack-operator") | [Telemetry Worker (apps/telemetry)](../systems/harrhy/containers/telemetry/container.md "telemetry") | Inspects traces, analytics, and gears | HTTPS, Cap'n Web |
