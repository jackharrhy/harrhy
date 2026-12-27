import { ReactiveStore, useStore } from "@harrhy/orbit/remix";
import {
  createRoot,
  on,
  ref,
  type Handle,
  type RemixNode,
  type VirtualRoot,
} from "remix/component";

const mountedNodeRoots = new WeakMap<
  HTMLElement,
  { host: HTMLElement; root: VirtualRoot }
>();

export function mountProseNodeComponent(
  dom: HTMLElement,
  element: RemixNode,
): () => void {
  let entry = mountedNodeRoots.get(dom);
  if (!entry) {
    for (const child of Array.from(dom.childNodes)) {
      if (child instanceof HTMLElement && child.dataset.dragHandle === "true") {
        continue;
      }
      child.remove();
    }
    const host = document.createElement("div");
    host.className = "prose-node-content";
    dom.appendChild(host);
    const root = createRoot(host);
    entry = { host, root };
    mountedNodeRoots.set(dom, entry);
  }
  entry.root.render(element);
  entry.root.flush();
  return () => {
    const active = mountedNodeRoots.get(dom);
    if (active) {
      mountedNodeRoots.delete(dom);
      active.root.dispose();
      active.host.remove();
    }
  };
}

interface ActiveFloatingPopoverEntry {
  id: string;
  anchor: HTMLElement;
  avoid: HTMLElement;
  className: string;
  renderContent: () => RemixNode;
  onClose?: () => void;
}

class FloatingPopoverStore extends ReactiveStore {
  active: ActiveFloatingPopoverEntry | null = null;
}

const popoverStore = new FloatingPopoverStore();
let floatingLayerEl: HTMLElement | null = null;
let floatingRoot: VirtualRoot | null = null;

function positionFloatingPopover(
  anchor: HTMLElement,
  popover: HTMLElement,
  avoid: HTMLElement,
) {
  const aRect = anchor.getBoundingClientRect();
  const sRect = avoid.getBoundingClientRect();
  const pRect = popover.getBoundingClientRect();
  const margin = 8;
  const gap = 10;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hostRect = document
    .getElementById("prose-editor-host")
    ?.getBoundingClientRect();
  const minY = Math.max(margin, hostRect ? hostRect.top + margin : margin);
  const popW = Math.min(pRect.width || 224, vw - margin * 2);
  const popH = pRect.height || 240;

  const clampX = (x: number) =>
    Math.max(margin, Math.min(x, vw - popW - margin));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, vh - popH - margin));

  const spaceRight = vw - sRect.right - margin;
  const spaceLeft = sRect.left - margin;
  const spaceAbove = sRect.top - minY;
  const belowOffset = 34;
  const spaceBelow = vh - (sRect.bottom + belowOffset) - margin;

  let left: number;
  let top: number;

  if (spaceRight >= popW + gap) {
    left = sRect.right + gap;
    top = clampY(Math.max(minY, sRect.top));
  } else if (spaceAbove >= popH + gap) {
    left = clampX(aRect.right - popW);
    top = sRect.top - popH - gap;
  } else if (spaceBelow >= popH + gap) {
    left = clampX(aRect.right - popW);
    top = sRect.bottom + belowOffset;
  } else if (spaceLeft >= popW + gap) {
    left = sRect.left - popW - gap;
    top = clampY(Math.max(minY, sRect.top));
  } else {
    left = clampX(aRect.right - popW);
    top =
      spaceAbove >= spaceBelow
        ? clampY(sRect.top - popH - gap)
        : clampY(sRect.bottom + belowOffset);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function FloatingPopoverLayer(handle: Handle) {
  let currentPopoverEl: HTMLElement | null = null;

  useStore(handle, popoverStore);

  return () => {
    const active = popoverStore.active;
    if (!active) return null;

    handle.queueTask(() => {
      const cur = popoverStore.active;
      if (!cur || !currentPopoverEl?.isConnected) return;
      if (!cur.anchor.isConnected) {
        closeAllGearPopovers();
        return;
      }
      positionFloatingPopover(cur.anchor, currentPopoverEl, cur.avoid);
    });

    return (
      <div
        key={active.id}
        class={active.className}
        mix={[
          on("click", (e) => e.stopPropagation()),
          ref((node, signal) => {
            const el = node as HTMLElement;
            currentPopoverEl = el;
            const syncPos = () => {
              const cur = popoverStore.active;
              if (!cur) return;
              if (!cur.anchor.isConnected) {
                closeAllGearPopovers();
                return;
              }
              positionFloatingPopover(cur.anchor, el, cur.avoid);
            };
            syncPos();
            window.addEventListener("resize", syncPos, { signal });
            document
              .getElementById("prose-editor-host")
              ?.addEventListener("scroll", syncPos, { passive: true, signal });
            window.addEventListener(
              "keydown",
              (e) => {
                if (e.key === "Escape" && popoverStore.active) {
                  closeAllGearPopovers();
                }
              },
              { signal },
            );
            signal.addEventListener("abort", () => {
              if (currentPopoverEl === el) currentPopoverEl = null;
            });
          }),
        ]}
      >
        {active.renderContent()}
      </div>
    );
  };
}

function ensureFloatingLayerRoot(): VirtualRoot {
  const host = document.getElementById("prose-editor-host") ?? document.body;
  if (
    floatingLayerEl &&
    floatingLayerEl.isConnected &&
    floatingLayerEl.parentElement === host &&
    floatingRoot
  ) {
    return floatingRoot;
  }

  floatingRoot?.dispose();
  floatingRoot = null;
  floatingLayerEl?.remove();
  floatingLayerEl = null;

  const existing = document.getElementById("prose-floating-layer");
  if (existing && existing.parentElement === host) {
    existing.replaceChildren();
    floatingLayerEl = existing;
  } else {
    existing?.remove();
    const layer = document.createElement("div");
    layer.id = "prose-floating-layer";
    host.appendChild(layer);
    floatingLayerEl = layer;
  }

  floatingRoot = createRoot(floatingLayerEl);
  floatingRoot.render(<FloatingPopoverLayer />);
  floatingRoot.flush();
  return floatingRoot;
}

export function isFloatingPopoverOpenForId(id: string): boolean {
  return popoverStore.active?.id === id;
}

export function closeAllGearPopovers(): void {
  if (popoverStore.active) {
    const prev = popoverStore.active;
    popoverStore.active = null;
    popoverStore.notify();
    floatingRoot?.flush();
    prev.onClose?.();
  }
  for (const openComp of document.querySelectorAll<HTMLElement>(
    ".prose-component-risoimage[data-options-open='true']",
  )) {
    delete openComp.dataset.optionsOpen;
    openComp
      .querySelector(".riso-gear-btn")
      ?.setAttribute("aria-expanded", "false");
  }
}

export function openFloatingPopoverComponent(opts: {
  id: string;
  anchor: HTMLElement;
  avoid: HTMLElement;
  className?: string;
  renderContent: () => RemixNode;
  onClose?: () => void;
}): void {
  closeAllGearPopovers();
  const root = ensureFloatingLayerRoot();
  popoverStore.active = {
    id: opts.id,
    anchor: opts.anchor,
    avoid: opts.avoid,
    className: opts.className ?? "riso-gear-popover",
    renderContent: opts.renderContent,
    onClose: opts.onClose,
  };
  popoverStore.notify();
  root.flush();
}

export function syncFloatingPopoverComponent(
  id: string,
  opts: {
    anchor?: HTMLElement | null;
    avoid?: HTMLElement | null;
    renderContent: () => RemixNode;
  },
): void {
  const cur = popoverStore.active;
  if (!cur || cur.id !== id) return;
  if (opts.anchor) cur.anchor = opts.anchor;
  if (opts.avoid) cur.avoid = opts.avoid;
  cur.renderContent = opts.renderContent;
  popoverStore.notify();
  floatingRoot?.flush();
}

export function ProsePluginInput(
  handle: Handle<{
    placeholder: string;
    value: string;
    className?: string;
    autoFocus?: boolean;
    onChange: (next: string) => void;
  }>,
) {
  let inputEl: HTMLInputElement | null = null;

  return () => {
    const { placeholder, value, className, autoFocus, onChange } = handle.props;
    handle.queueTask(() => {
      if (
        inputEl &&
        document.activeElement !== inputEl &&
        inputEl.value !== value
      ) {
        inputEl.value = value;
      }
    });

    return (
      <input
        type="text"
        placeholder={placeholder}
        defaultValue={value}
        class={className ?? "prose-plugin-input"}
        mix={[
          ref((node) => {
            const el = node as HTMLInputElement;
            inputEl = el;
            if (autoFocus) {
              el.focus({ preventScroll: true });
            }
          }),
          on("input", (e) => {
            onChange((e.currentTarget as HTMLInputElement).value);
          }),
          on("change", (e) => {
            onChange((e.currentTarget as HTMLInputElement).value);
          }),
        ]}
      />
    );
  };
}

export function ProsePluginHeader(
  handle: Handle<{
    pillText: string;
    subtitle: string;
    onDelete: () => void;
  }>,
) {
  return () => {
    const { pillText, subtitle, onDelete } = handle.props;
    return (
      <div class="prose-plugin-head">
        <div class="prose-plugin-head-left">
          <span class="prose-pill">{pillText}</span>
          <span class="prose-plugin-sub">{subtitle}</span>
        </div>
        <button
          type="button"
          class="prose-mini-btn prose-mini-btn-danger"
          mix={on("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          })}
        >
          Remove
        </button>
      </div>
    );
  };
}

export interface PluginCardFieldSpec {
  readonly label: string;
  readonly prop: string;
  readonly fallback: string;
  readonly normalize?: (val: string) => string;
}

function PluginCardNode(
  handle: Handle<{
    title: string;
    subtitle: string;
    fields: readonly PluginCardFieldSpec[];
    props: Record<string, string>;
    updateProps: (next: Record<string, string>) => void;
    deleteNode: () => void;
  }>,
) {
  return () => {
    const { title, subtitle, fields, props, updateProps, deleteNode } =
      handle.props;
    return (
      <>
        <ProsePluginHeader
          pillText={title}
          subtitle={subtitle}
          onDelete={deleteNode}
        />
        <div class="prose-plugin-controls">
          <div class="prose-plugin-row">
            {fields.map((field) => (
              <ProsePluginInput
                key={field.prop}
                placeholder={field.label}
                value={props[field.prop] ?? field.fallback}
                onChange={(val) => {
                  const nextVal = field.normalize ? field.normalize(val) : val;
                  updateProps({ ...props, [field.prop]: nextVal });
                }}
              />
            ))}
          </div>
        </div>
      </>
    );
  };
}

export function createPluginCardNodeRenderer(spec: {
  readonly title: string;
  readonly subtitle: string;
  readonly fields: readonly PluginCardFieldSpec[];
}): (
  dom: HTMLElement,
  ctx: {
    props: Record<string, string>;
    updateProps: (next: Record<string, string>) => void;
    deleteNode: () => void;
  },
) => () => void {
  return (dom, ctx) =>
    mountProseNodeComponent(
      dom,
      <PluginCardNode
        title={spec.title}
        subtitle={spec.subtitle}
        fields={spec.fields}
        props={{ ...ctx.props }}
        updateProps={ctx.updateProps}
        deleteNode={ctx.deleteNode}
      />,
    );
}
