import { space } from "./spacing.ts";
import { css, type Handle, type Props } from "remix/component";
import * as accordion from "@remix-run/ui/accordion";
import { focusStyles } from "./recipes.ts";

export type AccordionProps = accordion.AccordionContextProps & {
  mix?: Props<"div">["mix"];
  onAccordionChange?: (event: accordion.AccordionChangeEvent) => void;
};
export type AccordionItemProps = Props<"div"> & accordion.AccordionItemOptions;
export type AccordionTriggerProps = Props<"button">;
export type AccordionContentProps = Props<"div">;
export type {
  AccordionChangeEvent,
  AccordionMultipleValue,
  AccordionSingleValue,
  AccordionType,
  AccordionValue,
} from "@remix-run/ui/accordion";
export { onAccordionChange } from "@remix-run/ui/accordion";

export function Accordion(handle: Handle<AccordionProps>) {
  return () => {
    const {
      mix,
      onAccordionChange: handleChange,
      ...contextProps
    } = handle.props;
    return (
      <accordion.Context {...contextProps}>
        <div
          mix={[
            accordion.root(),
            handleChange ? accordion.onAccordionChange(handleChange) : null,
            mix,
          ]}
        >
          {contextProps.children}
        </div>
      </accordion.Context>
    );
  };
}

export function AccordionItem(handle: Handle<AccordionItemProps>) {
  return () => {
    const { value, disabled, mix, ...props } = handle.props;
    return (
      <accordion.ItemContext value={value} disabled={disabled}>
        <div {...props} mix={[accordionItemStyles, accordion.item(), mix]} />
      </accordion.ItemContext>
    );
  };
}
const accordionItemStyles = css({
  borderBottom: "var(--hui-border-width, 1px) solid var(--hui-border)",
});

export function AccordionTrigger(handle: Handle<AccordionTriggerProps>) {
  return () => {
    const { disabled, mix, children, ...props } = handle.props;
    return (
      <button
        {...props}
        type="button"
        disabled={disabled}
        mix={[
          accordionTriggerStyles,
          focusStyles,
          accordion.trigger({ disabled }),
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
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
    );
  };
}
const accordionTriggerStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  width: "100%",
  textAlign: "start",
  font: "inherit",
  fontWeight: 600,
  color: "var(--hui-ink)",
  background: "transparent",
  border: 0,
  padding: "var(--hui-space)",
  minHeight: "var(--hui-control-height)",
  cursor: "pointer",
  '&[aria-expanded="true"] svg': { transform: "rotate(180deg)" },
  '&:disabled, &[aria-disabled="true"]': {
    color: "var(--hui-muted)",
    cursor: "default",
  },
});

export function AccordionContent(handle: Handle<AccordionContentProps>) {
  return () => {
    const { mix, ...props } = handle.props;
    return (
      <div
        {...props}
        mix={[accordionContentStyles, accordion.content(), mix]}
      />
    );
  };
}
const accordionContentStyles = css({
  padding: "var(--hui-space)",
  '&[data-state="closed"]': { display: "none" },
});
