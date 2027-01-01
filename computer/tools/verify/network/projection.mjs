import assert from "node:assert/strict";

// The visible mask counts panes. An empty wall still ticks and produces an image.
export function assertEmptyWorkshop(log) {
  assert.match(
    log,
    /^display [1-9]\d* visible 0 faults 0 links 0 processors 0$/m,
  );
  assert.match(
    log,
    /^projection [1-9]\d* [1-9]\d* layout [1-9]\d* [1-9]\d* density [1-9]\d*$/m,
  );
}

// The world baker and the room authority must select the same socket graph.
export function selectProjection(source, key) {
  const field = new RegExp("(" + key + '\\s*=\\s*)"[^"]+"');
  assert.match(source, field);
  return source.replace(field, '$1"projection"');
}
