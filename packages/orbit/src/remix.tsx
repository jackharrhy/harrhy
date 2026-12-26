import {
  createRoot,
  TypedEventTarget,
  unsafeHTML,
  type Handle,
  type RemixNode,
  type VirtualRoot,
} from "remix/component";
import type { ReadonlySignal } from "./signal.ts";
import { safeJsonForScript } from "./std.ts";

export { safeJsonForScript };

export type JsonScriptProps = {
  id?: string;
  data: unknown;
} & {
  [K in `data-${string}`]?: string;
};

/**
 * Renders an XSS-safe `<script type="application/json">` payload element.
 */
export function JsonScript(handle: Handle<JsonScriptProps>) {
  return () => {
    const { id, data, ...dataAttrs } = handle.props;
    return (
      <script
        {...dataAttrs}
        id={id}
        type="application/json"
        innerHTML={unsafeHTML(safeJsonForScript(data))}
      />
    );
  };
}

/**
 * Reads and parses a `<script type="application/json">` element by ID (`"foo"`
 * or `"#foo"`) or element reference. Returns `null` when missing or malformed.
 */
export function readJsonScript<T = unknown>(
  target: string | HTMLScriptElement | Element | null | undefined,
  doc:
    | { getElementById(id: string): Element | null }
    | null
    | undefined = typeof document !== "undefined" ? document : null,
): T | null {
  const el =
    typeof target === "string"
      ? (doc?.getElementById(
          target.startsWith("#") ? target.slice(1) : target,
        ) ?? null)
      : (target ?? null);
  if (!el || el.tagName.toUpperCase() !== "SCRIPT") return null;
  const type = el.getAttribute("type");
  if (type && type !== "application/json") return null;
  const raw = el.textContent?.trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export interface ClientLifecycleTargets {
  document?: Document | null;
  window?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
}

/**
 * Runs `boot` once the document is ready (`DOMContentLoaded` when still
 * `"loading"`, immediately otherwise) and tears down on `window` `"pagehide"`.
 */
export function runClientBoot(
  boot: (signal: AbortSignal) => void | (() => void),
  targets?: ClientLifecycleTargets,
): () => void {
  const doc =
    targets?.document !== undefined
      ? targets.document
      : typeof document !== "undefined"
        ? document
        : null;
  if (!doc) return () => {};

  const win =
    targets?.window !== undefined
      ? targets.window
      : typeof window !== "undefined"
        ? window
        : null;

  const controller = new AbortController();
  let cleanup: (() => void) | void;
  let disposed = false;

  const start = () => {
    if (disposed) return;
    cleanup = boot(controller.signal);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    doc.removeEventListener("DOMContentLoaded", start);
    win?.removeEventListener("pagehide", dispose);
    controller.abort();
    if (typeof cleanup === "function") {
      const fn = cleanup;
      cleanup = undefined;
      fn();
    }
  };

  win?.addEventListener("pagehide", dispose, { once: true });

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  return dispose;
}

export interface MountClientRootOptions extends ClientLifecycleTargets {
  /** Clear existing host children (`host.replaceChildren()`) before mounting. */
  clear?: boolean;
  /** Synchronously flush the initial render (`root.flush()`). */
  flush?: boolean;
}

function resolveMountHost(
  target: string | HTMLElement | null | undefined,
  doc: Document,
): HTMLElement | null {
  if (!target) return null;
  if (typeof target !== "string") return target;
  if (
    !target.startsWith("#") &&
    !target.startsWith(".") &&
    !target.startsWith("[")
  ) {
    const byId = doc.getElementById(target);
    if (byId) return byId;
  }
  return doc.querySelector<HTMLElement>(target);
}

/**
 * Mounts a Remix 3 `createRoot` onto `target` (element ID, CSS selector, or
 * `HTMLElement`), deferring until `DOMContentLoaded` when `"loading"` and
 * disposing automatically on `pagehide`. Returning `null` or `undefined` from
 * `render` leaves existing SSR markup untouched.
 */
export function mountClientRoot(
  target: string | HTMLElement | null | undefined,
  render: (
    host: HTMLElement,
    signal: AbortSignal,
  ) => RemixNode | null | undefined,
  options?: MountClientRootOptions,
): () => void {
  return runClientBoot((signal) => {
    const doc =
      options?.document ??
      (typeof target === "object" && target?.ownerDocument
        ? target.ownerDocument
        : document);
    const host = resolveMountHost(target, doc);
    if (!host) return;
    const element = render(host, signal);
    if (element === null || element === undefined) return;
    if (options?.clear) {
      host.replaceChildren();
    }
    const root = createRoot(host);
    root.render(element);
    if (options?.flush) {
      root.flush();
    }
    return () => {
      root.dispose();
    };
  }, options);
}

export interface MountDataIslandsOptions extends MountClientRootOptions {
  /** Parent container to query islands within (defaults to `document`). */
  root?: ParentNode;
}

const mountedIslandHosts = new WeakSet<HTMLElement>();

/**
 * Idempotently mounts Remix 3 roots on all elements matching `selector`,
 * skipping hosts that are already mounted or for which `render` returns `null`
 * or `undefined`, and disposing all created roots on `pagehide`.
 */
export function mountDataIslands(
  selector: string,
  render: (
    host: HTMLElement,
    signal: AbortSignal,
  ) => RemixNode | null | undefined,
  options?: MountDataIslandsOptions,
): () => void {
  return runClientBoot((signal) => {
    const doc = options?.document ?? document;
    const queryRoot = options?.root ?? doc;
    const hosts = Array.from(queryRoot.querySelectorAll<HTMLElement>(selector));
    const mounted: Array<{ host: HTMLElement; root: VirtualRoot }> = [];

    for (const host of hosts) {
      if (mountedIslandHosts.has(host)) continue;
      const element = render(host, signal);
      if (element === null || element === undefined) continue;
      mountedIslandHosts.add(host);
      if (options?.clear) {
        host.replaceChildren();
      }
      const root = createRoot(host);
      root.render(element);
      if (options?.flush) {
        root.flush();
      }
      mounted.push({ host, root });
    }

    return () => {
      for (const { host, root } of mounted) {
        mountedIslandHosts.delete(host);
        root.dispose();
      }
      mounted.length = 0;
    };
  }, options);
}

/**
 * `TypedEventTarget` base class for client UI stores with a standard `"change"`
 * notification channel.
 */
export class ReactiveStore<
  TEvents extends { change: Event } = { change: Event },
> extends TypedEventTarget<TEvents> {
  notify(): void {
    this.dispatchEvent(new Event("change"));
  }
}

export type SubscribableHandle = Pick<Handle, "signal" | "update"> & {
  queueTask?: Handle["queueTask"];
};

/**
 * Subscribes a Remix 3 component `Handle` to `"change"` events on `store`,
 * bound to `handle.signal`, after the component's initial commit (so SSR
 * `renderToString` never leaks listeners onto shared stores).
 */
export function useStore<
  TStore extends Pick<EventTarget, "addEventListener"> | null | undefined,
>(handle: SubscribableHandle, store: TStore, onChange?: () => void): TStore {
  if (!store || handle.signal.aborted) return store;
  const bind = () => {
    if (handle.signal.aborted) return;
    store.addEventListener(
      "change",
      () => {
        if (handle.signal.aborted) return;
        if (onChange) {
          onChange();
        } else {
          void handle.update();
        }
      },
      { signal: handle.signal },
    );
  };
  if (typeof handle.queueTask === "function") {
    handle.queueTask(bind);
  } else {
    bind();
  }
  return store;
}

/**
 * Subscribes a Remix 3 component `Handle` to an `@harrhy/orbit/signal`
 * `ReadonlySignal`, bound to `handle.signal`, after initial commit.
 */
export function useSignal<T>(
  handle: SubscribableHandle,
  sig: ReadonlySignal<T>,
  onChange?: (value: T) => void,
): ReadonlySignal<T> {
  if (!handle.signal.aborted) {
    const bind = () => {
      if (handle.signal.aborted) return;
      sig.subscribe(
        (value) => {
          if (handle.signal.aborted) return;
          if (onChange) {
            onChange(value);
          } else {
            void handle.update();
          }
        },
        { signal: handle.signal },
      );
    };
    if (typeof handle.queueTask === "function") {
      handle.queueTask(bind);
    } else {
      bind();
    }
  }
  return sig;
}

export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface StorageOptions {
  storage?: "local" | "session" | WebStorageLike | null;
}

function resolveStorage(options?: StorageOptions): WebStorageLike | null {
  try {
    const target = options?.storage;
    if (target === null) return null;
    if (target === "session") {
      return typeof sessionStorage !== "undefined" ? sessionStorage : null;
    }
    if (!target || target === "local") {
      return typeof localStorage !== "undefined" ? localStorage : null;
    }
    return target;
  } catch {
    return null;
  }
}

/**
 * Safely reads and JSON-parses a value from `localStorage` (or `sessionStorage`),
 * returning `fallback` when missing, malformed, or blocked by browser privacy settings.
 */
export function recallStorage<T>(
  key: string,
  fallback: T,
  options?: StorageOptions,
): T {
  try {
    const store = resolveStorage(options);
    const raw = store?.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Safely JSON-serializes and writes a value to `localStorage` (or `sessionStorage`),
 * swallowing `SecurityError` / `QuotaExceededError` in restricted environments.
 */
export function rememberStorage(
  key: string,
  value: unknown,
  options?: StorageOptions,
): void {
  try {
    const store = resolveStorage(options);
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode, disabled storage, or quota exceeded.
  }
}
