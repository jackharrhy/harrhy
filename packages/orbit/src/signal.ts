/**
 * @harrhy/orbit/signal — tiny, zero-dependency reactive signals for local UI
 * gestures and Orb ephemeral/durable state.
 *
 * Designed to stay out of static public SSR pages (0 bytes shipped to prod
 * sites) while powering 60fps interactive surfaces across TeaCMS, Telemetry,
 * World, and Slides.
 */

export interface SignalOptions {
  signal?: AbortSignal;
}

export interface ReadonlySignal<T> {
  get(): T;
  peek(): T;
  subscribe(listener: (value: T) => void, options?: SignalOptions): () => void;
}

export interface Signal<T> extends ReadonlySignal<T> {
  set(value: T): void;
  update(fn: (prev: T) => T): void;
}

interface Subscriber {
  notify(): void;
  deps: Set<Set<Subscriber>>;
}

let activeSubscriber: Subscriber | null = null;
let batchDepth = 0;
const pendingSubscribers = new Set<Subscriber>();
const pendingDirect = new Set<() => void>();

function cleanupDeps(sub: Subscriber) {
  for (const depSet of sub.deps) {
    depSet.delete(sub);
  }
  sub.deps.clear();
}

function track(subscribers: Set<Subscriber>) {
  if (!activeSubscriber) return;
  subscribers.add(activeSubscriber);
  activeSubscriber.deps.add(subscribers);
}

function flushPending() {
  if (
    batchDepth > 0 ||
    (pendingSubscribers.size === 0 && pendingDirect.size === 0)
  ) {
    return;
  }
  // Snapshot and clear before running so re-entrant writes queue cleanly.
  const queue = [...pendingSubscribers];
  pendingSubscribers.clear();
  for (const sub of queue) {
    sub.notify();
  }
  const directQueue = [...pendingDirect];
  pendingDirect.clear();
  for (const notify of directQueue) {
    notify();
  }
  if (pendingSubscribers.size > 0 || pendingDirect.size > 0) {
    flushPending();
  }
}

export function batch<T>(fn: () => T): T {
  batchDepth++;
  try {
    return fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0) {
      flushPending();
    }
  }
}

export function signal<T>(initialValue: T): Signal<T> {
  let value = initialValue;
  const subscribers = new Set<Subscriber>();
  const directListeners = new Set<(value: T) => void>();

  const fireDirect = () => {
    for (const listener of Array.from(directListeners)) {
      listener(value);
    }
  };

  const sig: Signal<T> = {
    get() {
      track(subscribers);
      return value;
    },
    peek() {
      return value;
    },
    set(next: T) {
      if (Object.is(value, next)) return;
      value = next;
      if (directListeners.size > 0) {
        pendingDirect.add(fireDirect);
      }
      if (subscribers.size > 0) {
        for (const sub of subscribers) {
          pendingSubscribers.add(sub);
        }
      }
      flushPending();
    },
    update(fn: (prev: T) => T) {
      sig.set(fn(value));
    },
    subscribe(listener: (v: T) => void, options?: SignalOptions) {
      const abortSignal = options?.signal;
      if (abortSignal?.aborted) return () => {};
      directListeners.add(listener);
      const unsub = () => {
        abortSignal?.removeEventListener("abort", unsub);
        directListeners.delete(listener);
      };
      abortSignal?.addEventListener("abort", unsub, { once: true });
      return unsub;
    },
  };

  return sig;
}

export function computed<T>(fn: () => T): ReadonlySignal<T> {
  let value!: T;
  let initialized = false;
  let dirty = true;
  const subscribers = new Set<Subscriber>();
  const directListeners = new Set<(value: T) => void>();

  const selfSub: Subscriber = {
    deps: new Set(),
    notify() {
      if (dirty) return;
      dirty = true;
      if (directListeners.size > 0) {
        recompute(true);
        return;
      }
      if (subscribers.size > 0) {
        for (const sub of subscribers) {
          pendingSubscribers.add(sub);
        }
        flushPending();
      }
    },
  };

  function recompute(notifyDownstream = false): T {
    cleanupDeps(selfSub);
    const prev = activeSubscriber;
    activeSubscriber = selfSub;
    let next: T;
    try {
      next = fn();
    } finally {
      activeSubscriber = prev;
    }
    const changed = !initialized || !Object.is(value, next);
    value = next;
    initialized = true;
    dirty = false;
    if (changed) {
      for (const listener of Array.from(directListeners)) {
        listener(value);
      }
      if (notifyDownstream && subscribers.size > 0) {
        for (const sub of subscribers) {
          pendingSubscribers.add(sub);
        }
        flushPending();
      }
    }
    return value;
  }

  return {
    get() {
      track(subscribers);
      if (dirty) return recompute();
      return value;
    },
    peek() {
      if (dirty) return recompute();
      return value;
    },
    subscribe(listener: (v: T) => void, options?: SignalOptions) {
      const abortSignal = options?.signal;
      if (abortSignal?.aborted) return () => {};
      if (dirty) recompute();
      directListeners.add(listener);
      const unsub = () => {
        abortSignal?.removeEventListener("abort", unsub);
        directListeners.delete(listener);
      };
      abortSignal?.addEventListener("abort", unsub, { once: true });
      return unsub;
    },
  };
}

export function effect(
  fn: () => void | (() => void),
  options?: SignalOptions,
): () => void {
  const abortSignal = options?.signal;
  if (abortSignal?.aborted) {
    return () => {};
  }

  let disposed = false;
  let cleanup: (() => void) | void;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abortSignal?.removeEventListener("abort", dispose);
    cleanupDeps(sub);
    pendingSubscribers.delete(sub);
    if (typeof cleanup === "function") {
      cleanup();
      cleanup = undefined;
    }
  };

  const run = () => {
    if (disposed) return;
    if (typeof cleanup === "function") {
      cleanup();
      cleanup = undefined;
    }
    cleanupDeps(sub);
    const prev = activeSubscriber;
    activeSubscriber = sub;
    try {
      cleanup = fn();
    } finally {
      activeSubscriber = prev;
    }
  };

  const sub: Subscriber = {
    deps: new Set(),
    notify: run,
  };

  abortSignal?.addEventListener("abort", dispose, { once: true });
  run();
  if (abortSignal?.aborted) {
    dispose();
  }

  return dispose;
}
