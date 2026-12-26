import {
  CopyButton,
  SearchableSelect,
  TagCombobox,
  type ButtonVariant,
  type TagComboboxSuggestion,
} from "@harrhy/ui/native";
import { clientEntry, type Handle } from "remix/component";
import { chipActiveStyles, chipLinkStyles } from "../views/harbour/styles.ts";

const HARBOUR_ISLANDS_MODULE_URL = "/assets/harbour-islands.js";

export type HarbourCopyButtonProps = {
  value: string;
  label?: string;
  copiedLabel?: string;
  resetMs?: number;
  variant?: ButtonVariant;
  /** Render with Silicon Harbour's active chip styling (used in FeedUrlCard). */
  appearance?: "default" | "chip";
  id?: string;
  class?: string;
  style?: string;
  disabled?: boolean;
  "aria-label"?: string;
};

export const HarbourCopyButton = clientEntry(
  `${HARBOUR_ISLANDS_MODULE_URL}#HarbourCopyButton`,
  function HarbourCopyButton(handle: Handle<HarbourCopyButtonProps>) {
    return () => {
      const { appearance = "default", ...copyProps } = handle.props;
      return (
        <CopyButton
          {...copyProps}
          mix={
            appearance === "chip"
              ? [chipLinkStyles, chipActiveStyles]
              : undefined
          }
        />
      );
    };
  },
);

export type HarbourSelectOption = {
  value: string;
  label: string;
  iconSrc?: string | null;
  monogram?: string | null;
  badge?: string | null;
  keywords?: string;
  href?: string;
  disabled?: boolean;
};

export type HarbourSearchableSelectProps = {
  id?: string;
  name?: string;
  options: readonly HarbourSelectOption[];
  defaultValue?: string | null;
  value?: string | null;
  required?: boolean;
  disabled?: boolean;
  emptyLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptySearchHint?: string;
  fallbackMonogram?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
  autoSubmit?: boolean;
  class?: string;
  style?: string;
};

export const HarbourSearchableSelect = clientEntry(
  `${HARBOUR_ISLANDS_MODULE_URL}#HarbourSearchableSelect`,
  function HarbourSearchableSelect(
    handle: Handle<HarbourSearchableSelectProps>,
  ) {
    return () => {
      const props = handle.props;
      const controlId =
        props.id ??
        (props.name ? `harbour-select-${props.name}` : "harbour-select");
      return <SearchableSelect {...props} id={controlId} />;
    };
  },
);

export type HarbourTagComboboxProps = {
  id?: string;
  name: string;
  defaultTags?: readonly string[];
  tags?: readonly string[];
  suggestions?: readonly (string | TagComboboxSuggestion)[];
  suggestionsByKind?: Readonly<
    Record<string, readonly (string | TagComboboxSuggestion)[]>
  >;
  initialKind?: string;
  kind?: string;
  kindSelectSelector?: string;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
  class?: string;
  style?: string;
};

export const HarbourTagCombobox = clientEntry(
  `${HARBOUR_ISLANDS_MODULE_URL}#HarbourTagCombobox`,
  function HarbourTagCombobox(handle: Handle<HarbourTagComboboxProps>) {
    return () => <TagCombobox {...handle.props} />;
  },
);
