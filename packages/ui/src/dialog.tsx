import { space } from "./spacing.ts";
import {
  css,
  on,
  ref,
  type Handle,
  type Props,
  type RemixNode,
} from "remix/component";
import * as dialog from "@remix-run/ui/dialog";

import { mergeIds, type ButtonVariant } from "./components.tsx";
import { buttonStyles, focusStyles } from "./recipes.ts";

export interface DialogProps extends Omit<
  Props<"dialog">,
  "open" | "children"
> {
  open: boolean;
  title: string;
  description?: RemixNode;
  /** Visually omit the built-in heading and body margin while keeping `aria-label={title}`. */
  hideTitle?: boolean;
  children: RemixNode;
  onClose: (details: { reason: "cancel" | "native"; value: string }) => void;
  /** A selector within this dialog. Otherwise native autofocus rules apply. */
  initialFocus?: string;
}

/** Controlled native modal. The owner supplies trigger, close/save actions and open state. */
export function Dialog(handle: Handle<DialogProps>) {
  let element: HTMLDialogElement | undefined;
  let reconcileCancel = false;
  const titleId = `${handle.id}-title`;
  const descriptionId = `${handle.id}-description`;

  function sync() {
    if (!element?.isConnected) return;
    if (handle.props.open && !element.open) {
      element.returnValue = "";
      element.showModal();
      if (handle.props.initialFocus)
        element.querySelector<HTMLElement>(handle.props.initialFocus)?.focus();
    } else if (!handle.props.open && element.open) element.close();
  }

  return () => {
    const {
      open: _open,
      title,
      description,
      hideTitle = false,
      children,
      closedby,
      closedBy,
      onClose: _onClose,
      initialFocus: _initialFocus,
      mix,
      ...props
    } = handle.props;
    handle.queueTask(sync);
    return (
      <dialog
        {...props}
        closedby={closedby ?? closedBy ?? "any"}
        aria-label={hideTitle ? title : props["aria-label"]}
        aria-labelledby={hideTitle ? undefined : titleId}
        aria-describedby={mergeIds(
          props["aria-describedby"],
          description ? descriptionId : undefined,
        )}
        mix={[
          dialogStyles,
          mix,
          ref((node, signal) => {
            element = node;
            if (!("closedBy" in HTMLDialogElement.prototype))
              installBackdropFallback(node, signal);
            signal.addEventListener(
              "abort",
              () => {
                if (node.open) node.close();
                element = undefined;
              },
              { once: true },
            );
          }),
          on("cancel", (event) => {
            // The platform can force a close, e.g. on repeated Escape.
            reconcileCancel = !event.cancelable;
            event.preventDefault();
            if (event.currentTarget.getAttribute("closedby") !== "none")
              handle.props.onClose({ reason: "cancel", value: "" });
          }),
          on("close", () => {
            if (reconcileCancel) {
              reconcileCancel = false;
              sync();
              return;
            }
            if (element && !element.open && handle.props.open)
              handle.props.onClose({
                reason: "native",
                value: element.returnValue,
              });
          }),
        ]}
      >
        {hideTitle ? (
          children
        ) : (
          <>
            <h2 id={titleId} mix={titleStyles}>
              {title}
            </h2>
            {description && (
              <p
                id={descriptionId}
                mix={css({
                  margin: `${space(1)} 0 0`,
                  color: "var(--hui-muted)",
                })}
              >
                {description}
              </p>
            )}
            <div mix={css({ marginTop: space(2), "& > form": { margin: 0 } })}>
              {children}
            </div>
          </>
        )}
      </dialog>
    );
  };
}
// The browser retargets a modal's backdrop events to the dialog. Padding
// and descendants (including top-layer descendants) are still inside.
function installBackdropFallback(
  element: HTMLDialogElement,
  signal: AbortSignal,
) {
  let pointer: number | undefined;
  function onBackdrop(event: PointerEvent) {
    if (event.target !== element || element.getAttribute("closedby") !== "any")
      return false;
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return (
      event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom
    );
  }
  element.addEventListener(
    "pointerdown",
    (event) => {
      pointer =
        event.isPrimary && event.button === 0 && onBackdrop(event)
          ? event.pointerId
          : undefined;
    },
    { signal },
  );
  element.addEventListener(
    "pointercancel",
    () => {
      pointer = undefined;
    },
    { signal },
  );
  element.addEventListener(
    "pointerup",
    (event) => {
      const dismiss = pointer === event.pointerId && onBackdrop(event);
      pointer = undefined;
      if (dismiss)
        element.dispatchEvent(new Event("cancel", { cancelable: true }));
    },
    { signal },
  );
}

const titleStyles = css({ margin: 0, fontSize: "1.25rem" });
const dialogStyles = css({
  boxSizing: "border-box",
  width: "min(32rem, calc(100vw - 2rem))",
  maxHeight: "calc(100dvh - 2rem)",
  overflow: "auto",
  padding: space(2.5),
  border: "var(--hui-border-width) solid var(--hui-border)",
  borderRadius: "var(--hui-panel-radius)",
  backgroundColor: "var(--hui-elevated)",
  backgroundImage: "var(--hui-panel-image)",
  color: "var(--hui-ink)",
  boxShadow: "var(--hui-overlay-shadow)",
  font: "inherit",
  "&::backdrop": { background: "rgb(0 0 0 / 0.4)" },
});

export type DialogRootProps = dialog.DialogContextProps;
export type DialogTriggerProps = Props<"button"> & {
  variant?: ButtonVariant;
};
export type DialogBackdropProps = Props<"div">;
export type DialogSurfaceProps = Props<"section"> &
  dialog.DialogSurfaceOptions & {
    /** Portal the dialog surface (and optional backdrop) to `document.body` or a custom container. Defaults to inline rendering. */
    portal?: boolean | HTMLElement | null;
    /** Include a themed backdrop element beneath the surface. Defaults to `false`. */
    backdrop?: boolean;
  };
export type DialogTitleProps = Props<"h2">;
export type DialogDescriptionProps = Props<"p">;
export type DialogCloseProps = Props<"button"> & {
  variant?: ButtonVariant;
};
export type {
  DialogChangeEvent,
  DialogChangeReason,
  DialogContextProps,
  DialogFocusTarget,
  DialogModal,
  DialogPortalProps,
  DialogRef,
  DialogSurfaceContextProps,
  DialogSurfaceOptions,
} from "@remix-run/ui/dialog";
export { onDialogChange } from "@remix-run/ui/dialog";

export const dialogFocusOnShow = dialog.focusOnShow;
export const dialogFocusOnHide = dialog.focusOnHide;

/** Composable dialog context backed by `@remix-run/ui/dialog` with managed focus trapping and stacking. */
export function DialogRoot(handle: Handle<DialogRootProps>) {
  return () => <dialog.Context {...handle.props} />;
}

export function DialogTrigger(handle: Handle<DialogTriggerProps>) {
  return () => {
    const { variant = "secondary", mix, ...props } = handle.props;
    return (
      <button
        {...props}
        type="button"
        data-variant={variant}
        mix={[buttonStyles, focusStyles, dialog.trigger(), mix]}
      />
    );
  };
}

export function DialogBackdrop(handle: Handle<DialogBackdropProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return (
      <div
        data-part="dialog-backdrop"
        {...props}
        mix={[dialogBackdropStyles, dialog.backdrop(), mix]}
      />
    );
  };
}

export function DialogSurface(handle: Handle<DialogSurfaceProps>) {
  return () => {
    const {
      initialFocus,
      finalFocus,
      portal,
      backdrop = false,
      mix,
      ...props
    } = handle.props;
    const content = (
      <>
        {backdrop ? <DialogBackdrop /> : null}
        <dialog.SurfaceContext>
          <section
            data-part="dialog-surface"
            {...props}
            mix={[
              dialogSurfaceStyles,
              dialog.surface({ initialFocus, finalFocus }),
              mix,
            ]}
          />
        </dialog.SurfaceContext>
      </>
    );
    if (portal) {
      return (
        <dialog.Portal container={portal === true ? undefined : portal}>
          {content}
        </dialog.Portal>
      );
    }
    return content;
  };
}

export function DialogTitle(handle: Handle<DialogTitleProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return <h2 {...props} mix={[titleStyles, dialog.title(), mix]} />;
  };
}

export function DialogDescription(handle: Handle<DialogDescriptionProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return (
      <p
        {...props}
        mix={[dialogDescriptionStyles, dialog.description(), mix]}
      />
    );
  };
}

export function DialogClose(handle: Handle<DialogCloseProps>) {
  return () => {
    const { variant = "secondary", mix, ...props } = handle.props;
    return (
      <button
        {...props}
        type="button"
        data-variant={variant}
        mix={[buttonStyles, focusStyles, dialog.close(), mix]}
      />
    );
  };
}

const dialogBackdropStyles = css({
  position: "fixed",
  inset: 0,
  background: "rgb(0 0 0 / 0.4)",
  "&:not([data-open])": { display: "none" },
  "&[data-nested]": { opacity: 0 },
});

const dialogSurfaceStyles = css({
  boxSizing: "border-box",
  position: "fixed",
  inset: 0,
  margin: "auto",
  width: "min(32rem, calc(100vw - 2rem))",
  height: "max-content",
  maxHeight: "calc(100dvh - 2rem)",
  overflow: "auto",
  padding: space(2.5),
  border: "var(--hui-border-width, 1px) solid var(--hui-border)",
  borderRadius: "var(--hui-panel-radius)",
  backgroundColor: "var(--hui-elevated)",
  backgroundImage: "var(--hui-panel-image)",
  color: "var(--hui-ink)",
  boxShadow: "var(--hui-overlay-shadow)",
  font: "inherit",
  fontFamily: "var(--hui-font-ui)",
  "&:not([data-open])": { display: "none" },
});

const dialogDescriptionStyles = css({
  margin: `${space(1)} 0 0`,
  color: "var(--hui-muted)",
});
