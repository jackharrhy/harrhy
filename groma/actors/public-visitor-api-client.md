---
type: C4 Actor
title: Public Visitor & API Client
description: Reads public sites, Silicon Harbour feeds, JSON API, or MCP.
status: stable
groma:
  id: public-visitor-api-client
---

Browses jackharrhy.com, client sites, siliconharbour.dev JSON/RSS feeds, or connects an MCP client to /mcp.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [Public Visitor & API Client](public-visitor-api-client.md "public-visitor-api-client") | [Hub Worker (apps/hub)](../systems/harrhy/containers/hub/container.md "hub") | Reads sites, JSON API, RSS, and MCP | HTTPS, RSS 2.0, MCP |
