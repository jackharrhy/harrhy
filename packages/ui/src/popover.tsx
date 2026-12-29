import { css, type Handle, type Props } from "remix/component";
import * as popover from "@remix-run/ui/popover";
import type { AnchorOptions } from "@remix-run/ui/anchor";
import type { ButtonVariant } from "./components.tsx";
import { buttonStyles, focusStyles, popupOffset } from "./recipes.ts";

export type PopoverProps = popover.PopoverProps;
export type PopoverTriggerProps = Props<"button"> &
  AnchorOptions & {
    variant?: ButtonVariant;
    /** Register this trigger as the focus return target on close. Defaults to `true`. */
    restoreFocus?: boolean;
  };
export type PopoverContentProps = Props<"div"> &
  popover.PopoverSurfaceOptions & {
    /** Portal the popover surface to `document.body` (when `true`) or a custom container. Defaults to inline rendering. */
    portal?: boolean | HTMLElement | null;
  };
export type {
  PopoverContext,
  PopoverHideRequest,
  PopoverPortalProps,
  PopoverSurfaceContextProps,
  PopoverSurfaceOptions,
} from "@remix-run/ui/popover";

export const popoverAnchor = popover.anchor;
export const popoverFocusOnShow = popover.focusOnShow;
export const popoverFocusOnHide = popover.focusOnHide;

export function Popover(handle: Handle<PopoverProps>) {
  return () => <popover.Context {...handle.props} />;
}

export function PopoverTrigger(handle: Handle<PopoverTriggerProps>) {
  return () => {
    const {
      variant = "secondary",
      restoreFocus = true,
      placement = "bottom-start",
      preferStablePlacement,
      inset,
      relativeTo,
      offset,
      offsetX,
      offsetY,
      mix,
      ...props
    } = handle.props;
    return (
      <button
        {...props}
        type="button"
        data-variant={variant}
        mix={[
          buttonStyles,
          focusStyles,
          popover.anchor({
            placement,
            preferStablePlacement,
            inset,
            relativeTo,
            offset: offset ?? popupOffset,
            offsetX,
            offsetY,
          }),
          restoreFocus ? popover.focusOnHide() : null,
          mix,
        ]}
      />
    );
  };
}

export function PopoverContent(handle: Handle<PopoverContentProps>) {
  return () => {
    const {
      open,
      onHide,
      closeOnAnchorClick,
      ignoreOutsideClick,
      restoreFocusOnHide,
      stopOutsideClickPropagation,
      portal,
      mix,
      ...props
    } = handle.props;
    const surface = (
      <popover.SurfaceContext>
        <div
          data-part="popover-surface"
          {...props}
          mix={[
            popoverSurfaceStyles,
            popover.surface({
              open,
              onHide,
              closeOnAnchorClick,
              ignoreOutsideClick,
              restoreFocusOnHide,
              stopOutsideClickPropagation,
            }),
            mix,
          ]}
        />
      </popover.SurfaceContext>
    );
    if (portal) {
      return (
        <popover.Portal container={portal === true ? undefined : portal}>
          {surface}
        </popover.Portal>
      );
    }
    return surface;
  };
}

const popoverSurfaceStyles = css({
  boxSizing: "border-box",
  margin: 0,
  padding: "var(--hui-popup-padding)",
  backgroundColor: "var(--hui-elevated)",
  backgroundImage: "var(--hui-panel-image)",
  color: "var(--hui-ink)",
  border: "var(--hui-border-width, 1px) solid var(--hui-border)",
  borderRadius: "var(--hui-popup-radius)",
  boxShadow: "var(--hui-overlay-shadow)",
  fontFamily: "var(--hui-font-ui)",
  maxWidth: "calc(100vw - 1rem)",
  maxHeight: "min(28rem, 80dvh)",
  overflow: "auto",
  "&:not([data-open])": { display: "none" },
});
