---
type: C4 Actor
title: Harbour Partner Moderator
description: Delegated partner admin or moderator (e.g. TechNL, Genesis).
status: stable
groma:
  id: harbour-partner-moderator
---

Moderates affiliated job listings, sets flood_mode policies, and reviews scoped audit logs in Silicon Harbour via Zanzibar ReBAC.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [Harbour Partner Moderator](harbour-partner-moderator.md "harbour-partner-moderator") | [Hub Worker (apps/hub)](../systems/harrhy/containers/hub/container.md "hub") | Moderates affiliated jobs and policies | HTTPS, Zanzibar ReBAC |
