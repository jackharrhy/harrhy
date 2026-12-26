import {
  newWebSocketRpcSession,
  type RpcSessionOptions,
  type RpcStub,
} from "capnweb";
import { batch, signal, type ReadonlySignal, type Signal } from "./signal.ts";
import type { JsonValue, OrbEphemeralEntry, OrbSessionApi } from "./types.ts";
import { watch, type Port, type Sink } from "./watch.ts";

export type OrbMethodsShape = Record<
  string,
  { arg?: unknown; result: unknown }
>;

export type OrbMethodCallFn<TMethods extends OrbMethodsShape> =
  string extends keyof TMethods
    ? <TResult = unknown>(method: string, arg?: unknown) => Promise<TResult>
    : <K extends Extract<keyof TMethods, string>>(
        method: K,
        arg: TMethods[K]["arg"],
      ) => Promise<TMethods[K]["result"]>;

export interface OrbClient<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
  TMethods extends OrbMethodsShape = OrbMethodsShape,
> {
  readonly connected: boolean;
  onConnection(listener: (connected: boolean) => void): () => void;
  watchView<K extends Extract<keyof TViews, string>>(
    name: K,
    listener: (data: TViews[K]) => void,
  ): () => void;
  watchEphemeral(
    listener: (peers: Record<string, OrbEphemeralEntry<TEphemeral>>) => void,
  ): () => void;
  call: OrbMethodCallFn<TMethods>;
  sendEphemeral(payload: TEphemeral): void;
  sendBinary(channel: string, payload: Uint8Array): void;
  onBinary(
    listener: (channel: string, payload: Uint8Array) => void,
  ): () => void;
  close(): void;
}

export interface ConnectOrbOptions {
  scope?: string;
  rpcOptions?: RpcSessionOptions;
  signal?: AbortSignal;
}

/**
 * Resolves a same-origin `ws:` / `wss:` WebSocket URL for an Orb endpoint with
 * optional query parameters (`null` and `undefined` parameter values are omitted).
 */
export function buildOrbWsUrl(
  path: string,
  params?: Readonly<
    Record<string, string | number | boolean | null | undefined>
  >,
  baseLocation?: string | URL | Pick<Location, "protocol" | "host">,
): string {
  const loc =
    baseLocation ??
    (typeof window !== "undefined" ? window.location : undefined);
  let base: string;
  if (typeof loc === "string" || loc instanceof URL) {
    base = loc.toString();
  } else if (loc) {
    base = `${loc.protocol}//${loc.host}`;
  } else {
    throw new Error(
      "buildOrbWsUrl requires a base location outside browser environments",
    );
  }
  const url = new URL(path, base);
  url.protocol =
    url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:";
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function makeViewPort(
  viewName: string,
  session: RpcStub<OrbSessionApi>,
): Port<unknown> {
  return {
    start: (id: string, after: number | null, sink: Sink<unknown>) =>
      session.watchView(viewName, id, after, sink),
    stop: (id: string) => session.unwatchView(viewName, id),
  };
}

function makeEphemeralPort(
  session: RpcStub<OrbSessionApi>,
): Port<OrbEphemeralEntry> {
  return {
    start: (id: string, after: number | null, sink: Sink<OrbEphemeralEntry>) =>
      session.watchEphemeral(id, after, sink),
    stop: (id: string) => session.unwatchEphemeral(id),
  };
}

/**
 * Browser client for an `@harrhy/orbit` Orb over Cap'n Web + acknowledged
 * `watch` view and presence subscriptions.
 */
export function connectOrb<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
  TMethods extends OrbMethodsShape = OrbMethodsShape,
>(
  wsUrl: string,
  options?: ConnectOrbOptions,
): OrbClient<TViews, TEphemeral, TMethods> {
  const scope = options?.scope ?? wsUrl;
  const connectionListeners = new Set<(connected: boolean) => void>();
  const binaryListeners = new Set<
    (channel: string, payload: Uint8Array) => void
  >();
  const ephemeralListeners = new Set<
    (peers: Record<string, OrbEphemeralEntry<TEphemeral>>) => void
  >();

  interface ViewSub {
    listeners: Set<(data: unknown) => void>;
    watcher: ReturnType<typeof watch<unknown>>;
    hasValue: boolean;
    lastValue: unknown;
  }

  const viewSubs = new Map<string, ViewSub>();
  let latestEphemeral: Record<string, OrbEphemeralEntry<TEphemeral>> = {};
  let ephemeralWatcher: ReturnType<typeof watch<OrbEphemeralEntry>> | null =
    null;

  let socket: WebSocket | null = null;
  let api: RpcStub<OrbSessionApi> | null = null;
  let isConnected = false;
  let closed = Boolean(options?.signal?.aborted);
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;

  let lastEphemeralAt = 0;
  let queuedEphemeral: TEphemeral | undefined;
  let ephemeralTimer: ReturnType<typeof setTimeout> | undefined;

  function setConnected(next: boolean) {
    if (isConnected === next) return;
    isConnected = next;
    for (const fn of connectionListeners) fn(next);
  }

  function ensureEphemeralWatcher() {
    if (ephemeralWatcher) return ephemeralWatcher;
    ephemeralWatcher = watch<OrbEphemeralEntry>((items) => {
      const next: Record<string, OrbEphemeralEntry<TEphemeral>> = {};
      if (items) {
        for (const item of items) {
          next[item.id] = item as OrbEphemeralEntry<TEphemeral>;
        }
      }
      latestEphemeral = next;
      for (const fn of ephemeralListeners) fn(next);
    });
    return ephemeralWatcher;
  }

  function attachAllOnSession(session: RpcStub<OrbSessionApi>) {
    if (binaryListeners.size > 0) {
      session.attachBinary((channel: string, payload: Uint8Array) => {
        const bytes =
          payload instanceof Uint8Array ? payload : new Uint8Array(payload);
        for (const fn of binaryListeners) fn(channel, bytes);
      });
    }
    for (const [viewName, sub] of viewSubs) {
      void sub.watcher
        .reconnect(makeViewPort(viewName, session), `${scope}:view:${viewName}`)
        .catch(() => {
          socket?.close();
        });
    }
    if (ephemeralListeners.size > 0) {
      const ew = ensureEphemeralWatcher();
      void ew
        .reconnect(makeEphemeralPort(session), `${scope}:ephemeral`)
        .catch(() => {
          socket?.close();
        });
    }
  }

  function flushEphemeral() {
    ephemeralTimer = undefined;
    if (
      queuedEphemeral === undefined ||
      !api ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    const payload = queuedEphemeral;
    queuedEphemeral = undefined;
    lastEphemeralAt = performance.now();
    void api.setEphemeral(payload).catch(() => {
      // Transport closed; reconnect handles recovery
    });
  }

  function open() {
    if (closed) return;
    const ws = new WebSocket(wsUrl);
    socket = ws;
    const session = newWebSocketRpcSession<OrbSessionApi>(
      ws,
      undefined,
      options?.rpcOptions,
    );
    api = session;

    ws.addEventListener("open", () => {
      if (socket !== ws || closed) return;
      retries = 0;
      attachAllOnSession(session);
      setConnected(true);
      if (queuedEphemeral !== undefined) {
        flushEphemeral();
      }
    });

    ws.addEventListener("close", () => {
      session[Symbol.dispose]();
      if (socket !== ws) return;
      socket = null;
      api = null;
      setConnected(false);
      for (const sub of viewSubs.values()) {
        void sub.watcher.disconnect();
      }
      if (ephemeralWatcher) {
        void ephemeralWatcher.disconnect();
      }
      if (!closed) {
        const delay = Math.min(8000, 600 * 2 ** retries++);
        reconnectTimer = setTimeout(open, delay);
      }
    });
  }

  function waitUntilConnected(timeoutMs = 5000): Promise<void> {
    if (api && socket?.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (closed) {
      return Promise.reject(new Error("Orb is not connected"));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsub();
        reject(new Error("Orb is not connected"));
      }, timeoutMs);
      const unsub = (() => {
        const listener = (next: boolean) => {
          if (!next) return;
          clearTimeout(timer);
          connectionListeners.delete(listener);
          resolve();
        };
        connectionListeners.add(listener);
        return () => {
          clearTimeout(timer);
          connectionListeners.delete(listener);
        };
      })();
    });
  }

  const closeClient = () => {
    if (closed && !socket && !api) {
      options?.signal?.removeEventListener("abort", closeClient);
      return;
    }
    closed = true;
    options?.signal?.removeEventListener("abort", closeClient);
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    if (ephemeralTimer !== undefined) clearTimeout(ephemeralTimer);
    for (const sub of viewSubs.values()) {
      void sub.watcher.dispose();
    }
    viewSubs.clear();
    if (ephemeralWatcher) {
      void ephemeralWatcher.dispose();
      ephemeralWatcher = null;
    }
    socket?.close();
    api?.[Symbol.dispose]();
    api = null;
    socket = null;
    setConnected(false);
    connectionListeners.clear();
    binaryListeners.clear();
    ephemeralListeners.clear();
  };

  if (!closed) {
    options?.signal?.addEventListener("abort", closeClient, { once: true });
    open();
  }

  const callImpl = (async (method: string, arg?: unknown): Promise<unknown> => {
    await waitUntilConnected();
    if (!api || socket?.readyState !== WebSocket.OPEN) {
      throw new Error("Orb is not connected");
    }
    return await api.call(method, arg);
  }) as OrbMethodCallFn<TMethods>;

  return {
    get connected() {
      return isConnected;
    },
    onConnection(listener) {
      connectionListeners.add(listener);
      listener(isConnected);
      return () => {
        connectionListeners.delete(listener);
      };
    },
    watchView(name, listener) {
      let sub = viewSubs.get(name);
      if (!sub) {
        const listeners = new Set<(data: unknown) => void>();
        const entry: ViewSub = {
          listeners,
          hasValue: false,
          lastValue: undefined,
          watcher: watch<unknown>((items) => {
            if (!items || items.length === 0) return;
            entry.hasValue = true;
            entry.lastValue = items[0];
            for (const fn of entry.listeners) fn(items[0]);
          }),
        };
        sub = entry;
        viewSubs.set(name, entry);
        if (api && isConnected) {
          void entry.watcher
            .reconnect(makeViewPort(name, api), `${scope}:view:${name}`)
            .catch(() => socket?.close());
        }
      }
      sub.listeners.add(listener as (data: unknown) => void);
      if (sub.hasValue) {
        listener(sub.lastValue as TViews[typeof name]);
      }
      return () => {
        sub!.listeners.delete(listener as (data: unknown) => void);
        if (sub!.listeners.size === 0) {
          viewSubs.delete(name);
          void sub!.watcher.dispose();
        }
      };
    },
    watchEphemeral(listener) {
      const hadAny = ephemeralListeners.size > 0;
      ephemeralListeners.add(listener);
      listener(latestEphemeral);
      if (!hadAny) {
        const ew = ensureEphemeralWatcher();
        if (api && isConnected) {
          void ew
            .reconnect(makeEphemeralPort(api), `${scope}:ephemeral`)
            .catch(() => socket?.close());
        }
      }
      return () => {
        ephemeralListeners.delete(listener);
        if (ephemeralListeners.size === 0 && ephemeralWatcher) {
          const ew = ephemeralWatcher;
          ephemeralWatcher = null;
          void ew.dispose();
        }
      };
    },
    call: callImpl,
    sendEphemeral(payload: TEphemeral) {
      queuedEphemeral = payload;
      const elapsed = performance.now() - lastEphemeralAt;
      if (elapsed >= 33) {
        flushEphemeral();
      } else if (ephemeralTimer === undefined) {
        ephemeralTimer = setTimeout(flushEphemeral, 33 - elapsed);
      }
    },
    sendBinary(channel: string, payload: Uint8Array) {
      if (!api || socket?.readyState !== WebSocket.OPEN) return;
      void api.sendBinary(channel, payload).catch(() => {
        // Ignore send errors on closing socket
      });
    },
    onBinary(listener) {
      const hadAny = binaryListeners.size > 0;
      binaryListeners.add(listener);
      if (!hadAny && api && isConnected) {
        api.attachBinary((channel: string, payload: Uint8Array) => {
          const bytes =
            payload instanceof Uint8Array ? payload : new Uint8Array(payload);
          for (const fn of binaryListeners) fn(channel, bytes);
        });
      }
      return () => {
        binaryListeners.delete(listener);
      };
    },
    close: closeClient,
  };
}

export interface OrbSignalsClient<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
  TMethods extends OrbMethodsShape = OrbMethodsShape,
> {
  readonly connected: ReadonlySignal<boolean>;
  readonly ephemeral: ReadonlySignal<
    Record<string, OrbEphemeralEntry<TEphemeral>>
  >;
  view<K extends Extract<keyof TViews, string>>(
    name: K,
  ): ReadonlySignal<TViews[K] | undefined>;
  call: OrbMethodCallFn<TMethods>;
  sendEphemeral(payload: TEphemeral): void;
  sendBinary(channel: string, payload: Uint8Array): void;
  onBinary(
    listener: (channel: string, payload: Uint8Array) => void,
  ): () => void;
  close(): void;
}

/**
 * Reactive `@harrhy/orbit/signal` bridge over `connectOrb`.
 * Keeps high-frequency ephemeral presence isolated from durable per-view signals.
 */
export function connectOrbSignals<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
  TMethods extends OrbMethodsShape = OrbMethodsShape,
>(
  wsUrl: string,
  options?: ConnectOrbOptions,
): OrbSignalsClient<TViews, TEphemeral, TMethods> {
  const client = connectOrb<TViews, TEphemeral, TMethods>(wsUrl, options);
  const connected = signal<boolean>(false);
  const ephemeral = signal<Record<string, OrbEphemeralEntry<TEphemeral>>>({});
  const viewSignals = new Map<string, Signal<unknown>>();
  const unsubs: Array<() => void> = [];

  unsubs.push(
    client.onConnection((c) => {
      connected.set(c);
    }),
  );
  unsubs.push(
    client.watchEphemeral((peers) => {
      batch(() => {
        ephemeral.set(peers);
      });
    }),
  );

  const closeSignals = () => {
    options?.signal?.removeEventListener("abort", closeSignals);
    for (const unsub of unsubs) unsub();
    unsubs.length = 0;
    viewSignals.clear();
    client.close();
  };

  if (options?.signal?.aborted) {
    closeSignals();
  } else {
    options?.signal?.addEventListener("abort", closeSignals, { once: true });
  }

  return {
    connected,
    ephemeral,
    view<K extends Extract<keyof TViews, string>>(
      name: K,
    ): ReadonlySignal<TViews[K] | undefined> {
      let sig = viewSignals.get(name) as
        | Signal<TViews[K] | undefined>
        | undefined;
      if (!sig) {
        sig = signal<TViews[K] | undefined>(undefined);
        viewSignals.set(name, sig as Signal<unknown>);
        if (!options?.signal?.aborted) {
          unsubs.push(
            client.watchView(name, (data) => {
              sig!.set(data);
            }),
          );
        }
      }
      return sig;
    },
    call: client.call,
    sendEphemeral(payload: TEphemeral) {
      client.sendEphemeral(payload);
    },
    sendBinary(channel: string, payload: Uint8Array) {
      client.sendBinary(channel, payload);
    },
    onBinary(listener: (channel: string, payload: Uint8Array) => void) {
      return client.onBinary(listener);
    },
    close: closeSignals,
  };
}
