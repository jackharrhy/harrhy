import { space } from "./spacing.ts";
import { css, Portal, type Handle, type Props } from "remix/component";
import * as tooltip from "@remix-run/ui/tooltip";
import type { ButtonVariant } from "./components.tsx";
import { buttonStyles, focusStyles, popupOffset } from "./recipes.ts";

export type TooltipGroupProps = tooltip.TooltipGroupContextProps;
export type TooltipProps = tooltip.TooltipContextProps;
export type TooltipTriggerProps = Props<"button"> & {
  variant?: ButtonVariant;
};
export type TooltipContentProps = Props<"div"> &
  tooltip.TooltipPopupOptions & {
    /** Render a positioned pointer arrow attached to the tooltip edge. Defaults to `false`. */
    arrow?: boolean;
    /** Minimum distance in pixels between the arrow and popup edges. */
    arrowPadding?: number;
    /** Portal the tooltip popup to `document.body` (when `true`) or a custom container. Defaults to inline rendering. */
    portal?: boolean | HTMLElement | null;
  };
export type {
  TooltipArrowOptions,
  TooltipContextValue,
  TooltipGroupContextValue,
  TooltipOpenChangeReason,
  TooltipPopupOptions,
} from "@remix-run/ui/tooltip";
export {
  onTooltipOpenChange,
  TooltipOpenChangeEvent,
} from "@remix-run/ui/tooltip";

export const tooltipTrigger = tooltip.trigger;

export function TooltipGroup(handle: Handle<TooltipGroupProps>) {
  return () => <tooltip.GroupContext {...handle.props} />;
}

export function Tooltip(handle: Handle<TooltipProps>) {
  return () => <tooltip.Context {...handle.props} />;
}

export function TooltipTrigger(handle: Handle<TooltipTriggerProps>) {
  return () => {
    const { variant = "secondary", mix, ...props } = handle.props;
    return (
      <button
        {...props}
        type="button"
        data-variant={variant}
        mix={[buttonStyles, focusStyles, tooltip.trigger(), mix]}
      />
    );
  };
}

export function TooltipContent(handle: Handle<TooltipContentProps>) {
  return () => {
    const {
      placement = "top",
      preferStablePlacement,
      inset,
      relativeTo,
      offset,
      offsetX,
      offsetY,
      arrow = false,
      arrowPadding,
      portal,
      mix,
      children,
      ...props
    } = handle.props;
    const popup = (
      <div
        data-part="tooltip-popup"
        {...props}
        mix={[
          tooltipPopupStyles,
          tooltip.popup({
            placement,
            preferStablePlacement,
            inset,
            relativeTo,
            offset: offset ?? popupOffset,
            offsetX,
            offsetY,
          }),
          mix,
        ]}
      >
        {children}
        {arrow ? (
          <span
            aria-hidden="true"
            mix={[tooltipArrowStyles, tooltip.arrow({ padding: arrowPadding })]}
          />
        ) : null}
      </div>
    );
    if (portal) {
      return (
        <Portal container={portal === true ? undefined : portal}>
          {popup}
        </Portal>
      );
    }
    return popup;
  };
}

const tooltipPopupStyles = css({
  boxSizing: "border-box",
  padding: `${space(0.75)} ${space(1.25)}`,
  backgroundColor: "var(--hui-ink)",
  color: "var(--hui-surface)",
  border: "var(--hui-border-width, 1px) solid var(--hui-border)",
  borderRadius: "var(--hui-control-radius)",
  boxShadow: "var(--hui-overlay-shadow)",
  fontFamily: "var(--hui-font-ui)",
  fontSize: "0.8125rem",
  lineHeight: "1.3",
  maxWidth: "min(20rem, calc(100vw - 1rem))",
  pointerEvents: "auto",
  "&:not([data-open])": { display: "none" },
});

const tooltipArrowStyles = css({
  position: "absolute",
  width: "10px",
  height: "5px",
  backgroundColor: "var(--hui-ink)",
  clipPath: "polygon(0 0, 100% 0, 50% 100%)",
  '&[data-side="top"]': { top: "calc(100% - 1px)" },
  '&[data-side="bottom"]': { bottom: "calc(100% - 1px)", rotate: "180deg" },
  '&[data-side="left"]': { left: "calc(100% - 3px)", rotate: "-90deg" },
  '&[data-side="right"]': { right: "calc(100% - 3px)", rotate: "90deg" },
});
