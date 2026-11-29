import { watch, type Port } from "@harrhy/live-state/watch";
import { newHttpBatchRpcSession, newWebSocketRpcSession } from "capnweb";
import type { HostedProjectSummary } from "@harrhy/maps-protocol";
import type {
  HostedMapLiveState,
  HostedProjectLiveState,
  WorldviewApi,
  WorldviewLiveApi,
} from "../../server/rpc-api.ts";

export type {
  HostedMapLiveState,
  HostedProjectLiveState,
  WorldviewApi,
} from "../../server/rpc-api.ts";

export function createWorldviewRpc() {
  return newHttpBatchRpcSession<WorldviewApi>(
    new Request(new URL("/rpc", location.href), {
      credentials: "same-origin",
    }),
  );
}

function openLivePort<T>(
  grant: string,
  selectPort: (
    api: ReturnType<typeof newWebSocketRpcSession<WorldviewLiveApi>>,
  ) => Port<T>,
  onItems: (items: readonly T[] | null) => void,
  onError?: (error: unknown) => void,
) {
  const endpoint = new URL("/rpc/live", location.href);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(endpoint.toString());
  const api = newWebSocketRpcSession<WorldviewLiveApi>(ws);
  const view = watch<T>(onItems);
  let disposed = false;

  void view.reconnect(selectPort(api), grant).catch((error) => {
    if (!disposed) {
      onError?.(error);
      close();
    }
  });

  const close = () => {
    if (disposed) return;
    disposed = true;
    void view.dispose();
    try {
      ws.close();
    } catch {
      // Ignore already-closed WebSocket.
    }
    try {
      api[Symbol.dispose]();
    } catch {
      // Ignore disposed session.
    }
  };

  ws.addEventListener("close", close, { once: true });
  return { close };
}

export function watchProjects(
  onUpdate: (projects: readonly HostedProjectSummary[] | null) => void,
  onError?: (error: unknown) => void,
) {
  return openLivePort<HostedProjectSummary>(
    "projects",
    (api) => api.projects(),
    onUpdate,
    onError,
  );
}

export function watchProject(
  projectId: string,
  onUpdate: (state: HostedProjectLiveState | null) => void,
  onError?: (error: unknown) => void,
) {
  return openLivePort<HostedProjectLiveState>(
    `project:${projectId}`,
    (api) => api.project(projectId),
    (items) => onUpdate(items?.[0] ?? null),
    onError,
  );
}

export function watchMap(
  mapId: string,
  onUpdate: (state: HostedMapLiveState | null) => void,
  onError?: (error: unknown) => void,
) {
  return openLivePort<HostedMapLiveState>(
    `map:${mapId}`,
    (api) => api.mapState(mapId),
    (items) => onUpdate(items?.[0] ?? null),
    onError,
  );
}
