# `@harrhy/canvas`

Canonical, Remix 3-native infinite canvas package shared by TeaCMS Ref and Telemetry. Zero storage, auth, or Orb coupling.

## Exports

- `@harrhy/canvas/viewport` — camera controller (`attachViewport`) with macOS trackpad/pinch (`gesture*` + wheel), anchored zoom, and rAF-batched transforms.
- `@harrhy/canvas/geometry` — `fitCamera`, `nodeStyle`, and cubic SVG `connectorPath`.
- `@harrhy/canvas/json-canvas` — JSON Canvas 1.0 parser, serializer, and color helpers.
- `@harrhy/canvas/images` — smooth off-thread `Image.decode()` loader (`BoardImageLoader`).
- `@harrhy/canvas/canvas` — Remix 3 `BoardCanvas` component (`remix/component` + `css()` mixins) for read-only embeds or interactive editing.
- `@harrhy/canvas/interactive` — headless client controller (`mountInteractiveBoard`) wiring viewport, drag/resize/connect/drop/paste, and the item inspector to host callbacks.

## Checks

```sh
pnpm --filter @harrhy/canvas check
```
