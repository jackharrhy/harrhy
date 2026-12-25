import {
  on,
  ref,
  type Handle,
  type Props,
  type RemixNode,
} from "remix/component";
import type { ButtonVariant } from "./components.tsx";
import { buttonStyles, focusStyles } from "./recipes.ts";

/** Writes plain text to the clipboard using the Async Clipboard API with a textarea fallback. */
export async function copyTextToClipboard(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to execCommand fallback when clipboard permissions reject.
    }
  }
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

export type CopyButtonProps = Omit<
  Props<"button">,
  "type" | "value" | "children"
> & {
  /** Text value written to the clipboard when clicked. */
  value: string;
  /** Idle text label. Defaults to `"Copy"`. */
  label?: string;
  /** Temporary confirmation label shown after copying. Defaults to `"Copied!"`. */
  copiedLabel?: string;
  /** Confirmation reset delay in milliseconds. Defaults to `2000`. */
  resetMs?: number;
  /** Visual button variant. Defaults to `"secondary"`. */
  variant?: ButtonVariant;
  /** Optional custom idle content (overrides `label` when not in copied state). */
  children?: RemixNode;
  /** Optional callback invoked after copying when hydrated via `clientEntry` + `run()`. */
  onCopy?: (value: string) => void;
};

/**
 * Reusable copy-to-clipboard button.
 * Works both with `bindCopyButtons` / `bindUiEnhancements` on SSR markup
 * and natively via Remix `on("click", ...)` when hydrated.
 */
export function CopyButton(handle: Handle<CopyButtonProps>) {
  let copied = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  handle.signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
    },
    { once: true },
  );

  async function activate(
    event: MouseEvent & { currentTarget: HTMLButtonElement },
  ) {
    if (event.defaultPrevented) return;
    if (
      handle.props.disabled ||
      handle.props["aria-disabled"] === true ||
      handle.props["aria-disabled"] === "true" ||
      event.currentTarget.matches(":disabled")
    ) {
      event.preventDefault();
      return;
    }
    const text = handle.props.value;
    if (!text) return;
    await copyTextToClipboard(text);
    if (handle.signal.aborted) return;
    copied = true;
    handle.props.onCopy?.(text);
    clearTimeout(timer);
    const delay =
      typeof handle.props.resetMs === "number" && handle.props.resetMs > 0
        ? handle.props.resetMs
        : 2000;
    timer = setTimeout(() => {
      if (handle.signal.aborted) return;
      copied = false;
      handle.update();
    }, delay);
    handle.update();
  }

  return () => {
    const {
      value,
      label = "Copy",
      copiedLabel = "Copied!",
      resetMs = 2000,
      variant = "secondary",
      children,
      onCopy: _onCopy,
      mix,
      ...props
    } = handle.props;

    const hasChildren =
      children != null &&
      children !== false &&
      (!Array.isArray(children) || children.length > 0);
    const idleContent = hasChildren ? children : label;

    return (
      <button
        {...props}
        type="button"
        data-variant={variant}
        data-hui-copy={value}
        data-hui-copy-label={label}
        data-hui-copy-copied-label={copiedLabel}
        data-hui-copy-reset-ms={resetMs !== 2000 ? String(resetMs) : undefined}
        data-copied={copied ? "true" : undefined}
        mix={[
          buttonStyles,
          focusStyles,
          mix,
          ref((node, signal) => {
            node.dataset.huiHydrated = "1";
            signal.addEventListener(
              "abort",
              () => {
                delete node.dataset.huiHydrated;
              },
              { once: true },
            );
          }),
          on("click", activate),
        ]}
      >
        <span data-hui-copy-text="" aria-live="polite">
          {copied ? copiedLabel : idleContent}
        </span>
      </button>
    );
  };
}
