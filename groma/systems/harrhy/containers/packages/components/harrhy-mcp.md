---
type: C4 Component
title: '@harrhy/mcp & Schema'
status: stable
groma:
  id: harrhy-mcp
  parent: packages
  code:
    - scanner: typescript
      file: packages/mcp/src/index.ts
    - scanner: typescript
      file: packages/json-schema/src/checks.ts
    - scanner: typescript
      file: packages/json-schema/src/coerce.ts
    - scanner: typescript
      file: packages/json-schema/src/convert.ts
    - scanner: typescript
      file: packages/json-schema/src/error.ts
    - scanner: typescript
      file: packages/json-schema/src/index.ts
    - scanner: typescript
      file: packages/json-schema/src/types.ts
    - scanner: typescript
      file: packages/json-schema/src/node.ts
    - scanner: typescript
      file: packages/json-schema/src/schema.ts
    - scanner: typescript
      file: packages/request-body/read.ts
    - scanner: typescript
      file: packages/result/src/index.ts
  technology: '@modelcontextprotocol/server, remix/data-schema'
description: Canonical Streamable HTTP MCP boundary, bounded body reader, and JSON Schema helpers.
---

Exports createNativeHandler, Server, defineTool, and Standard Schema JSON Schema converters.
