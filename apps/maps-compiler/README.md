# @harrhy/maps-compiler

Native map compiler service for `@harrhy/maps-service` hosted builds. Runs an external `ericw-tools` (`qbsp → vis → light`) or `q2tool` pipeline; native executables are not bundled.

- **Entry points:** `src/routes.ts` and `src/app.ts` (Remix 3 HTTP routes: `GET /health`, `GET /capabilities`, `POST /compile`), `src/compiler.ts` (temp workspaces, process limits, native pipeline), `src/server.ts` (Node listener, default `127.0.0.1:8788`).
- **Config:** Set `ERICW_QBSP`, `ERICW_VIS`, `ERICW_LIGHT` (or `HARRHY_MAPS_GAME_PROFILE=quake2` + `HARRHY_MAPS_Q2TOOL`). Override listener and limits with `HARRHY_MAPS_COMPILER_*`.
- **Check:** `pnpm run tooling:build && pnpm --filter @harrhy/maps-compiler run check`
- **Container:** `docker compose --profile native-compiler up --build maps-compiler` (private network only; see [container policy](../../docs/node-images.md)).

Licensed under [MIT](LICENSE).
