import assert from "node:assert/strict";

// The world baker and the room authority must select the same socket graph.
export function selectProjection(source, key) {
  const field = new RegExp("(" + key + '\\s*=\\s*)"[^"]+"');
  assert.match(source, field);
  return source.replace(field, '$1"projection"');
}
