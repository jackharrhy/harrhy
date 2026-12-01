import { applyDeltaOps, type JsonObject, type JsonValue } from "./delta.ts";
import { decodeBinaryFrame, encodeBinaryFrame } from "./binary.ts";
import type { SpaceMember, SpaceMeta, SpaceServerMessage } from "./space.ts";
import type { SchemaSpaceServerMessage } from "./schema-space.ts";
import { batch, signal, type ReadonlySignal, type Signal } from "./signal.ts";

export interface SpaceSnapshotView<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
> {
  meta: SpaceMeta;
  members: SpaceMember[];
  rev: number;
  state: TState;
  ephemeral: Record<
    string,
    { handle: string; payload: TEphemeral; at: number }
  >;
  connected: boolean;
}

export interface OrbitSpaceClient<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
> {
  watch(
    listener: (view: SpaceSnapshotView<TState, TEphemeral>) => void,
  ): () => void;
  call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult>;
  sendEphemeral(payload: TEphemeral): void;
  close(): void;
}

/**
 * Browser client for an Orbit Space. Applies Chord-style structural JSON deltas
 * immutably (preserving unchanged subtree references) and coalesces outbound
 * low-orbit ephemeral frames at up to ~30Hz.
 */
export function connectSpace<
  TState extends JsonObject,
  TEphemeral extends JsonValue = JsonValue,
>(wsUrl: string): OrbitSpaceClient<TState, TEphemeral> {
  const listeners = new Set<
    (view: SpaceSnapshotView<TState, TEphemeral>) => void
  >();
  const pendingRpc = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  let view: SpaceSnapshotView<TState, TEphemeral> | null = null;
  let socket: WebSocket | null = null;
  let closed = false;
  let reconnectTimer = 0;
  let lastEphemeralAt = 0;
  let queuedEphemeral: TEphemeral | undefined;
  let ephemeralTimer = 0;

  function emit() {
    if (!view) return;
    for (const fn of listeners) fn(view);
  }

  function flushEphemeral() {
    ephemeralTimer = 0;
    if (
      queuedEphemeral === undefined ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    const payload = queuedEphemeral;
    queuedEphemeral = undefined;
    lastEphemeralAt = performance.now();
    socket.send(JSON.stringify({ type: "ephemeral", payload }));
  }

  function open() {
    if (closed) return;
    const ws = new WebSocket(wsUrl);
    socket = ws;
    ws.addEventListener("open", () => {
      if (view) {
        view = { ...view, connected: true };
        emit();
      }
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      const msg = JSON.parse(event.data) as SpaceServerMessage;
      switch (msg.type) {
        case "snapshot":
          view = {
            meta: msg.meta,
            members: msg.members,
            rev: msg.rev,
            state: msg.state as TState,
            ephemeral: msg.ephemeral as Record<
              string,
              { handle: string; payload: TEphemeral; at: number }
            >,
            connected: true,
          };
          emit();
          break;
        case "delta":
          if (!view) break;
          if (msg.delta.fromRev !== view.rev) {
            // Out-of-sync revision: reconnect for a clean snapshot.
            ws.close();
            break;
          }
          view = {
            ...view,
            rev: msg.delta.toRev,
            state: applyDeltaOps(view.state, msg.delta.ops),
          };
          emit();
          break;
        case "members":
          if (!view) break;
          view = { ...view, members: msg.members };
          emit();
          break;
        case "ephemeral":
          if (!view) break;
          view = {
            ...view,
            ephemeral: {
              ...view.ephemeral,
              [msg.did]: {
                handle: msg.handle,
                payload: msg.payload as TEphemeral,
                at: msg.at,
              },
            },
          };
          emit();
          break;
        case "ephemeral-leave":
          if (!view) break;
          if (msg.did in view.ephemeral) {
            const nextEph = { ...view.ephemeral };
            delete nextEph[msg.did];
            view = { ...view, ephemeral: nextEph };
            emit();
          }
          break;
        case "rpc-result": {
          const entry = pendingRpc.get(msg.id);
          if (!entry) break;
          pendingRpc.delete(msg.id);
          if (msg.ok) entry.resolve(msg.result);
          else entry.reject(new Error(msg.error));
          break;
        }
      }
    });
    ws.addEventListener("close", () => {
      if (socket === ws) socket = null;
      if (view) {
        view = { ...view, connected: false };
        emit();
      }
      for (const [, p] of pendingRpc) {
        p.reject(new Error("Space connection closed"));
      }
      pendingRpc.clear();
      if (!closed) {
        reconnectTimer = window.setTimeout(open, 1200);
      }
    });
  }

  open();

  return {
    watch(listener) {
      listeners.add(listener);
      if (view) listener(view);
      return () => {
        listeners.delete(listener);
      };
    },
    call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult> {
      if (socket?.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error("Space is not connected"));
      }
      const id = crypto.randomUUID();
      return new Promise<TResult>((resolve, reject) => {
        pendingRpc.set(id, {
          resolve: resolve as (v: unknown) => void,
          reject,
        });
        socket!.send(JSON.stringify({ type: "rpc", id, method, arg }));
      });
    },
    sendEphemeral(payload: TEphemeral) {
      queuedEphemeral = payload;
      const elapsed = performance.now() - lastEphemeralAt;
      if (elapsed >= 33) {
        flushEphemeral();
      } else if (!ephemeralTimer) {
        ephemeralTimer = window.setTimeout(flushEphemeral, 33 - elapsed);
      }
    },
    close() {
      closed = true;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(ephemeralTimer);
      socket?.close();
      listeners.clear();
    },
  };
}

export interface SchemaSpaceSnapshot<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
> {
  meta: SpaceMeta;
  members: SpaceMember[];
  views: TViews;
  ephemeral: Record<
    string,
    { handle: string; payload: TEphemeral; at: number }
  >;
  connected: boolean;
}

export interface OrbitSchemaSpaceClient<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
> {
  watch(
    listener: (snap: SchemaSpaceSnapshot<TViews, TEphemeral>) => void,
  ): () => void;
  watchView<K extends keyof TViews>(
    name: K,
    listener: (data: TViews[K]) => void,
  ): () => void;
  call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult>;
  sendEphemeral(payload: TEphemeral): void;
  sendBinary(channel: string, payload: Uint8Array): void;
  onBinary(
    listener: (channel: string, payload: Uint8Array) => void,
  ): () => void;
  close(): void;
}

/**
 * Browser client for a schema-first `@harrhy/orbit` Space (`defineSpace`).
 */
export function connectSchemaSpace<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
>(wsUrl: string): OrbitSchemaSpaceClient<TViews, TEphemeral> {
  const listeners = new Set<
    (snap: SchemaSpaceSnapshot<TViews, TEphemeral>) => void
  >();
  const viewListeners = new Map<keyof TViews, Set<(data: unknown) => void>>();
  const binaryListeners = new Set<
    (channel: string, payload: Uint8Array) => void
  >();
  const pendingRpc = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  let snap: SchemaSpaceSnapshot<TViews, TEphemeral> | null = null;
  let socket: WebSocket | null = null;
  let closed = false;
  let reconnectTimer = 0;
  let lastEphemeralAt = 0;
  let queuedEphemeral: TEphemeral | undefined;
  let ephemeralTimer = 0;

  function emitAll() {
    if (!snap) return;
    for (const fn of listeners) fn(snap);
  }

  function emitView(name: keyof TViews) {
    if (!snap) return;
    const set = viewListeners.get(name);
    if (!set) return;
    for (const fn of set) fn(snap.views[name]);
  }

  function flushEphemeral() {
    ephemeralTimer = 0;
    if (
      queuedEphemeral === undefined ||
      socket?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    const payload = queuedEphemeral;
    queuedEphemeral = undefined;
    lastEphemeralAt = performance.now();
    socket.send(JSON.stringify({ type: "ephemeral", payload }));
  }

  function open() {
    if (closed) return;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    socket = ws;
    ws.addEventListener("open", () => {
      if (snap) {
        snap = { ...snap, connected: true };
        emitAll();
      }
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        const dispatchBinary = (raw: unknown) => {
          const frame = decodeBinaryFrame(raw);
          if (frame) {
            for (const fn of binaryListeners) fn(frame.channel, frame.payload);
          }
        };
        if (typeof Blob !== "undefined" && event.data instanceof Blob) {
          void event.data.arrayBuffer().then(dispatchBinary);
        } else {
          dispatchBinary(event.data);
        }
        return;
      }
      const msg = JSON.parse(event.data) as SchemaSpaceServerMessage;
      switch (msg.type) {
        case "snapshot":
          snap = {
            meta: msg.meta,
            members: msg.members,
            views: msg.views as TViews,
            ephemeral: msg.ephemeral as Record<
              string,
              { handle: string; payload: TEphemeral; at: number }
            >,
            connected: true,
          };
          emitAll();
          for (const key of Object.keys(snap.views) as Array<keyof TViews>) {
            emitView(key);
          }
          break;
        case "view":
          if (!snap) break;
          snap = {
            ...snap,
            views: { ...snap.views, [msg.name]: msg.data },
          };
          emitAll();
          emitView(msg.name as keyof TViews);
          break;
        case "members":
          if (!snap) break;
          snap = { ...snap, members: msg.members };
          emitAll();
          break;
        case "ephemeral":
          if (!snap) break;
          snap = {
            ...snap,
            ephemeral: {
              ...snap.ephemeral,
              [msg.did]: {
                handle: msg.handle,
                payload: msg.payload as TEphemeral,
                at: msg.at,
              },
            },
          };
          emitAll();
          break;
        case "ephemeral-leave": {
          if (!snap) break;
          const next = { ...snap.ephemeral };
          delete next[msg.did];
          snap = { ...snap, ephemeral: next };
          emitAll();
          break;
        }
        case "rpc-result": {
          const pending = pendingRpc.get(msg.id);
          if (!pending) break;
          pendingRpc.delete(msg.id);
          if (msg.ok) pending.resolve(msg.result);
          else pending.reject(new Error(msg.error));
          break;
        }
      }
    });
    ws.addEventListener("close", () => {
      if (snap) {
        snap = { ...snap, connected: false };
        emitAll();
      }
      for (const [, p] of pendingRpc) {
        p.reject(new Error("Disconnected"));
      }
      pendingRpc.clear();
      if (!closed) {
        reconnectTimer = window.setTimeout(open, 800);
      }
    });
  }

  open();

  return {
    watch(listener) {
      listeners.add(listener);
      if (snap) listener(snap);
      return () => {
        listeners.delete(listener);
      };
    },
    watchView(name, listener) {
      let set = viewListeners.get(name);
      if (!set) {
        set = new Set();
        viewListeners.set(name, set);
      }
      set.add(listener as (data: unknown) => void);
      if (snap && name in snap.views) listener(snap.views[name]);
      return () => {
        set!.delete(listener as (data: unknown) => void);
      };
    },
    call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult> {
      if (socket?.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error("Space is not connected"));
      }
      const id = crypto.randomUUID();
      return new Promise<TResult>((resolve, reject) => {
        pendingRpc.set(id, {
          resolve: resolve as (v: unknown) => void,
          reject,
        });
        socket!.send(JSON.stringify({ type: "rpc", id, method, arg }));
      });
    },
    sendEphemeral(payload: TEphemeral) {
      queuedEphemeral = payload;
      const elapsed = performance.now() - lastEphemeralAt;
      if (elapsed >= 33) flushEphemeral();
      else if (!ephemeralTimer) {
        ephemeralTimer = window.setTimeout(flushEphemeral, 33 - elapsed);
      }
    },
    sendBinary(channel: string, payload: Uint8Array) {
      if (socket?.readyState !== WebSocket.OPEN) return;
      socket.send(encodeBinaryFrame(channel, payload));
    },
    onBinary(listener: (channel: string, payload: Uint8Array) => void) {
      binaryListeners.add(listener);
      return () => {
        binaryListeners.delete(listener);
      };
    },
    close() {
      closed = true;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(ephemeralTimer);
      socket?.close();
      listeners.clear();
      viewListeners.clear();
      binaryListeners.clear();
    },
  };
}

export interface OrbitSchemaSpaceSignalsClient<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
> {
  readonly connected: ReadonlySignal<boolean>;
  readonly meta: ReadonlySignal<SpaceMeta | null>;
  readonly members: ReadonlySignal<SpaceMember[]>;
  readonly views: ReadonlySignal<Partial<TViews>>;
  readonly ephemeral: ReadonlySignal<
    Record<string, { handle: string; payload: TEphemeral; at: number }>
  >;
  view<K extends keyof TViews>(name: K): ReadonlySignal<TViews[K] | undefined>;
  call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult>;
  sendEphemeral(payload: TEphemeral): void;
  sendBinary(channel: string, payload: Uint8Array): void;
  onBinary(
    listener: (channel: string, payload: Uint8Array) => void,
  ): () => void;
  close(): void;
}

/**
 * Reactive `@harrhy/orbit/signal` bridge over `connectSchemaSpace`.
 * Keeps high-frequency `ephemeral` (~30Hz) updates isolated from per-view
 * durable `view(name)` signals so gesture sync never triggers unrelated work.
 */
export function connectSchemaSpaceSignals<
  TViews extends Record<string, unknown> = Record<string, unknown>,
  TEphemeral extends JsonValue = JsonValue,
>(wsUrl: string): OrbitSchemaSpaceSignalsClient<TViews, TEphemeral> {
  const client = connectSchemaSpace<TViews, TEphemeral>(wsUrl);
  const connected = signal<boolean>(false);
  const meta = signal<SpaceMeta | null>(null);
  const members = signal<SpaceMember[]>([]);
  const views = signal<Partial<TViews>>({});
  const ephemeral = signal<
    Record<string, { handle: string; payload: TEphemeral; at: number }>
  >({});
  const viewSignals = new Map<keyof TViews, Signal<unknown>>();
  const viewUnsubs: Array<() => void> = [];

  const unsubAll = client.watch((snap) => {
    batch(() => {
      connected.set(snap.connected);
      meta.set(snap.meta);
      members.set(snap.members);
      views.set(snap.views);
      ephemeral.set(snap.ephemeral);
    });
  });

  return {
    connected,
    meta,
    members,
    views,
    ephemeral,
    view<K extends keyof TViews>(
      name: K,
    ): ReadonlySignal<TViews[K] | undefined> {
      let sig = viewSignals.get(name) as
        | Signal<TViews[K] | undefined>
        | undefined;
      if (!sig) {
        const current = views.peek()[name];
        sig = signal<TViews[K] | undefined>(current);
        viewSignals.set(name, sig as Signal<unknown>);
        viewUnsubs.push(
          client.watchView(name, (data) => {
            sig!.set(data);
          }),
        );
      }
      return sig;
    },
    call<TResult = unknown>(method: string, arg?: unknown): Promise<TResult> {
      return client.call<TResult>(method, arg);
    },
    sendEphemeral(payload: TEphemeral) {
      client.sendEphemeral(payload);
    },
    sendBinary(channel: string, payload: Uint8Array) {
      client.sendBinary(channel, payload);
    },
    onBinary(listener: (channel: string, payload: Uint8Array) => void) {
      return client.onBinary(listener);
    },
    close() {
      unsubAll();
      for (const unsub of viewUnsubs) unsub();
      viewUnsubs.length = 0;
      viewSignals.clear();
      client.close();
    },
  };
}
