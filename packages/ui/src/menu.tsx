import { space } from "./spacing.ts";
import { css, type Handle, type Props } from "remix/component";
import * as menu from "@remix-run/ui/menu";
import type { ButtonVariant } from "./components.tsx";
import { buttonStyles, focusStyles, popupOffset } from "./recipes.ts";

export type MenuProps = menu.MenuProviderProps;
export type MenuSelectItem = menu.MenuSelectItem;
export type MenuTriggerProps = Props<"button"> &
  menu.MenuTriggerOptions & {
    variant?: ButtonVariant;
  };
export type MenuContextTriggerProps = Props<"div"> &
  menu.MenuContextTriggerOptions;
export type MenuContentProps = Props<"div"> & {
  onSelect?: (item: MenuSelectItem) => void;
  /** Portal the menu popup to `document.body` (when `true`) or a custom container. Defaults to inline rendering. */
  portal?: boolean | HTMLElement | null;
};
export type MenuItemProps = Props<"div"> & menu.MenuItemOptions;
export type MenuSubmenuTriggerProps = Props<"div"> & menu.SubmenuTriggerOptions;
export { onMenuSelect, MenuSelectEvent } from "@remix-run/ui/menu";

export function Menu(handle: Handle<MenuProps>) {
  return () => <menu.Context {...handle.props} />;
}

export function MenuTrigger(handle: Handle<MenuTriggerProps>) {
  return () => {
    const {
      variant = "secondary",
      placement,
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
          menuTriggerStyles,
          focusStyles,
          menu.trigger({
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
      />
    );
  };
}
const menuTriggerStyles = css({ alignSelf: "flex-start" });

export function MenuContextTrigger(handle: Handle<MenuContextTriggerProps>) {
  return () => {
    const {
      placement,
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
      <div
        {...props}
        mix={[
          menu.contextTrigger({
            placement,
            preferStablePlacement,
            inset,
            relativeTo,
            offset,
            offsetX,
            offsetY,
          }),
          mix,
        ]}
      />
    );
  };
}

export function MenuContent(handle: Handle<MenuContentProps>) {
  return () => {
    const { mix, onSelect, portal, children, ...props } = handle.props;
    const content = (
      <menu.PopoverContext>
        <div
          data-part="menu-popover"
          {...props}
          mix={[menuSurfaceStyles, menu.popover(), mix]}
        >
          <div
            mix={[
              menuListStyles,
              menu.list(),
              menu.onMenuSelect((event) => onSelect?.(event.item)),
            ]}
          >
            {children}
          </div>
        </div>
      </menu.PopoverContext>
    );
    if (portal) {
      return (
        <menu.Portal container={portal === true ? undefined : portal}>
          {content}
        </menu.Portal>
      );
    }
    return content;
  };
}
const menuSurfaceStyles = css({
  boxSizing: "border-box",
  margin: 0,
  padding: "var(--hui-popup-padding)",
  background: "var(--hui-elevated)",
  color: "var(--hui-ink)",
  border: "var(--hui-border-width, 1px) solid var(--hui-border)",
  borderRadius: "var(--hui-popup-radius)",
  boxShadow: "var(--hui-overlay-shadow)",
  fontFamily: "var(--hui-font-ui)",
  maxWidth: "calc(100vw - 1rem)",
  maxHeight: "min(24rem, 80dvh)",
  overflowY: "auto",
  "&:not([data-open])": { display: "none" },
});
const menuListStyles = css({
  minWidth: "min(12rem, calc(100vw - 2rem))",
  outlineOffset: "2px",
  "&:focus-visible": { outline: "2px solid var(--hui-focus)" },
});

export function MenuItem(handle: Handle<MenuItemProps>) {
  return () => {
    const {
      name,
      value,
      checked,
      disabled,
      label,
      searchValue,
      type,
      mix,
      children,
      ...props
    } = handle.props;
    return (
      <div
        {...props}
        mix={[
          menuItemStyles,
          menu.item({
            name,
            value,
            checked,
            disabled,
            label,
            searchValue,
            type,
          }),
          mix,
        ]}
      >
        <span>{children}</span>
        {checked ? (
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          >
            <path d="m3 8 3 3 7-7" />
          </svg>
        ) : null}
      </div>
    );
  };
}

export function MenuSubmenuTrigger(handle: Handle<MenuSubmenuTriggerProps>) {
  return () => {
    const { disabled, label, searchValue, value, mix, children, ...props } =
      handle.props;
    return (
      <div
        {...props}
        mix={[
          menuItemStyles,
          menu.submenuTrigger({ disabled, label, searchValue, value }),
          mix,
        ]}
      >
        <span>{children}</span>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
        >
          <path d="m6 4 4 4-4 4" />
        </svg>
      </div>
    );
  };
}

const menuItemStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  padding: `${space(1)} ${space(1.5)}`,
  minHeight: "2.5rem",
  cursor: "default",
  borderRadius: "var(--hui-option-radius)",
  '&[data-highlighted="true"]': {
    background: "var(--hui-selected-surface)",
    color: "var(--hui-selected-ink)",
  },
  '&:disabled, &[aria-disabled="true"]': { color: "var(--hui-muted)" },
});
