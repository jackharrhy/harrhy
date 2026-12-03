# World

Multi-room 3D multiplayer space on Celld serving the Remix 3 shell, static assets, and room-scoped `WorldRoomCell` Durable Objects.

- **Rooms**: `/rooms/hall` (Pool Hall BSP30 with surf/bhop, pool, chess, and 3D `4orm`/`ref`/`slides` surfaces), `/rooms/systems-garden` (Systems Garden Box3D physics, `func_door`/`func_button`/`trigger_*`, prop grab, and ambient audio), and `/rooms/street` (Burger Street 2D plaza with bidirectional building doors and `4orm` noticeboard).
- **In-world Radio & Surfaces**: Synchronized `/radio/*` stations (`RadioRoomCell`, `RoomDirectoryCell`, `TRACKS` R2) and read-only `/surfaces/*` proxies (`HARRHY_WORLD_4ORM_ORIGIN`, `HARRHY_WORLD_REF_ORIGIN`, `HARRHY_WORLD_SLIDES_ORIGIN`).
- **Entry points**: `celld/worker.ts` (HTTP/WebSocket + `WorldRoomCell` + `RadioRoomCell` + `RoomDirectoryCell`), `celld/bundle-room.ts` (`world-bundle` physics runtime), `celld/surfaces.ts` (surface proxies), `shared/rooms.ts` (room registry), `app/router.tsx` & `app/client.ts` (Remix 3 SSR & WebGPU client).

## Local checks & run

```sh
pnpm --filter @harrhy/world run check
```

Run against Celld with `CELLD_BIN` ([runtime guide](../../docs/celld-runtime.md)) on a loopback port:

```sh
node scripts/celld-runtime.mjs verify "$CELLD_BIN"
pnpm --filter @harrhy/world run build
export CELLD_ESBUILD="$PWD/apps/world/node_modules/.bin/esbuild"
export CELLD_VAR_HARRHY_WORLD_ORIGIN=http://127.0.0.1:3189
"$CELLD_BIN" deploy apps/world --bucket "sqlite:///path/to/objects.sqlite3"
"$CELLD_BIN" --bucket "sqlite:///path/to/objects.sqlite3" --listen 127.0.0.1:3189 --no-control-plane
```

Verify surface, live tables, and browser smoke against a running listener:

```sh
export HARRHY_WORLD_TEST_URL=http://127.0.0.1:3189
pnpm --filter @harrhy/world run test:surface
pnpm --filter @harrhy/world run test:pool-live
HARRHY_WORLD_TEST_BSP=1 pnpm --filter @harrhy/world run test:browser
```
