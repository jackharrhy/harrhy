---
type: C4 Actor
title: Site Collaborator
description: Client or co-author editing a hosted site in TeaCMS.
status: stable
groma:
  id: site-collaborator
---

Signs in via ATProto OAuth on auth.harrhy.xyz to edit pages, upload R2 media, and manage plugins on their site.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [Site Collaborator](site-collaborator.md "site-collaborator") | [Hub Worker (apps/hub)](../systems/harrhy/containers/hub/container.md "hub") | Edits hosted site in TeaCMS | HTTPS, ATProto OAuth, Cap'n Web |
