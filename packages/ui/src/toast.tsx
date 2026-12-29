import { space } from "./spacing.ts";
import { css, type Handle, type Props, type RemixNode } from "remix/component";
import * as toast from "@remix-run/ui/toast";
import { focusStyles } from "./recipes.ts";

export type ToastTone = "neutral" | "success" | "danger";
export interface ToastData {
  tone?: ToastTone;
}

export type ToastProviderProps<data = unknown> = toast.ToastContextProps<data>;
export type ToastViewportProps = Props<"section"> & toast.ToastRootOptions;
export type ToastItemProps = Props<"article"> &
  toast.ToastItemOptions & {
    /** Notification identity matching `ToastItem.id` from the manager. */
    value: string;
    tone?: ToastTone;
  };
export type ToastTitleProps = Props<"h2">;
export type ToastDescriptionProps = Props<"p">;
export type ToastCloseProps = Props<"button">;
export interface ToasterProps<data extends ToastData = ToastData> {
  manager: toast.ToastManager<data>;
  /** Accessible name for the notification region. Defaults to `"Notifications"`. */
  label?: string;
  /** Maximum visible notifications. Defaults to `5`. */
  limit?: number;
  /** Animate `--toast-countdown` on items with a timeout. */
  countdown?: boolean;
  /** Accessible label for the close button. Defaults to `"Dismiss notification"`. */
  closeLabel?: string;
  /** Optional custom item renderer overriding the default card layout. */
  renderItem?: (item: toast.ToastItem<data>) => RemixNode;
  mix?: Props<"section">["mix"];
}

export type {
  ToastAddOptions,
  ToastContextProps,
  ToastItem as ToastSnapshot,
  ToastItemContextProps,
  ToastItemOptions,
  ToastManager,
  ToastRootOptions,
} from "@remix-run/ui/toast";
export { createToastManager } from "@remix-run/ui/toast";

export function ToastProvider<data = unknown>(
  handle: Handle<ToastProviderProps<data>>,
) {
  return () => <toast.Context {...handle.props} />;
}

export function ToastViewport(handle: Handle<ToastViewportProps>) {
  return () => {
    const { label, mix, ...props } = handle.props;
    return (
      <section
        data-part="toast-viewport"
        {...props}
        mix={[toastViewportStyles, toast.root({ label }), mix]}
      />
    );
  };
}

export function ToastItem(handle: Handle<ToastItemProps>) {
  return () => {
    const {
      value,
      countdown,
      tone = "neutral",
      mix,
      children,
      ...props
    } = handle.props;
    return (
      <toast.ItemContext value={value}>
        <article
          data-part="toast-item"
          data-tone={tone}
          {...props}
          mix={[toastItemStyles, toast.item({ countdown }), mix]}
        >
          {children}
        </article>
      </toast.ItemContext>
    );
  };
}

export function ToastTitle(handle: Handle<ToastTitleProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return <h2 {...props} mix={[toastTitleStyles, toast.title(), mix]} />;
  };
}

export function ToastDescription(handle: Handle<ToastDescriptionProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return (
      <p {...props} mix={[toastDescriptionStyles, toast.description(), mix]} />
    );
  };
}

export function ToastClose(handle: Handle<ToastCloseProps>) {
  return () => {
    const { mix, children = "×", ...props } = handle.props;
    return (
      <button
        {...props}
        mix={[toastCloseStyles, focusStyles, toast.close(), mix]}
      >
        {children}
      </button>
    );
  };
}

export function Toaster<data extends ToastData = ToastData>(
  handle: Handle<ToasterProps<data>>,
) {
  return () => {
    const {
      manager,
      label = "Notifications",
      limit = 5,
      countdown,
      closeLabel = "Dismiss notification",
      renderItem,
      mix,
    } = handle.props;
    return (
      <ToastProvider manager={manager} limit={limit}>
        {(items) => (
          <ToastViewport label={label} mix={mix}>
            {items.map((item) =>
              renderItem ? (
                renderItem(item)
              ) : (
                <ToastItem
                  key={item.id}
                  value={item.id}
                  tone={item.data?.tone}
                  countdown={countdown}
                >
                  <div mix={toastBodyStyles}>
                    {item.title ? <ToastTitle>{item.title}</ToastTitle> : null}
                    {item.description ? (
                      <ToastDescription>{item.description}</ToastDescription>
                    ) : null}
                  </div>
                  <ToastClose aria-label={closeLabel} />
                </ToastItem>
              ),
            )}
          </ToastViewport>
        )}
      </ToastProvider>
    );
  };
}

const toastViewportStyles = css({
  position: "fixed",
  insetInlineEnd: space(2),
  bottom: space(2),
  zIndex: 1000,
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  width: "min(24rem, calc(100vw - 2rem))",
  pointerEvents: "none",
});

const toastItemStyles = css({
  boxSizing: "border-box",
  pointerEvents: "auto",
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: space(1.5),
  padding: `${space(1.25)} ${space(1.5)}`,
  border: "var(--hui-border-width, 1px) solid var(--hui-border)",
  borderRadius: "var(--hui-popup-radius)",
  backgroundColor: "var(--hui-elevated)",
  color: "var(--hui-ink)",
  boxShadow: "var(--hui-overlay-shadow)",
  fontFamily: "var(--hui-font-ui)",
  fontSize: "0.875rem",
  lineHeight: "1.4",
  "&[data-limited]": { display: "none" },
  '&[data-tone="danger"]': {
    color: "var(--hui-danger)",
    backgroundColor: "var(--hui-danger-surface)",
    borderColor: "currentColor",
  },
  '&[data-tone="success"]': {
    color: "var(--hui-success)",
    backgroundColor: "var(--hui-success-surface)",
    borderColor: "currentColor",
  },
});

const toastBodyStyles = css({
  display: "grid",
  gap: space(0.5),
  minWidth: 0,
  flex: "1 1 auto",
});

const toastTitleStyles = css({
  margin: 0,
  fontSize: "0.875rem",
  fontWeight: 600,
  lineHeight: "1.3",
});

const toastDescriptionStyles = css({
  margin: 0,
  fontSize: "0.8125rem",
  color: "var(--hui-muted)",
  lineHeight: "1.35",
});

const toastCloseStyles = css({
  appearance: "none",
  flexShrink: 0,
  border: 0,
  background: "transparent",
  color: "inherit",
  opacity: 0.75,
  fontSize: "1rem",
  lineHeight: 1,
  padding: space(0.25),
  borderRadius: "var(--hui-control-radius)",
  cursor: "pointer",
  "&:hover": { opacity: 1 },
});
