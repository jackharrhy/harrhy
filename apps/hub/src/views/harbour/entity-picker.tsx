import {
  searchableSelectBadgeStyles,
  searchableSelectIconStyles,
  searchableSelectListStyles,
  searchableSelectMonogramStyles,
  searchableSelectOptionStyles,
  searchableSelectPanelStyles,
  searchableSelectSearchInputStyles,
  searchableSelectSearchWrapStyles,
  searchableSelectStyles,
  searchableSelectTriggerStyles,
} from "@harrhy/ui/combobox";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@harrhy/ui/native";
import type { Handle, RemixNode } from "remix/component";

export {
  searchableSelectBadgeStyles,
  searchableSelectIconStyles,
  searchableSelectListStyles,
  searchableSelectMonogramStyles,
  searchableSelectOptionStyles,
  searchableSelectPanelStyles,
  searchableSelectSearchInputStyles,
  searchableSelectSearchWrapStyles,
  searchableSelectStyles,
  searchableSelectTriggerStyles,
};

export interface HarbourPickerEntity {
  entity_id: string;
  entity_name: string;
  entity_kind?: string;
  entity_logo_r2_key?: string | null;
}

export interface HarbourEntityPickerProps {
  id?: string;
  name: string;
  entities: readonly HarbourPickerEntity[];
  selectedId?: string | null;
  required?: boolean;
  /** Label for the blank ("") option when not required (e.g. "None (enter a new company below)"). */
  emptyLabel?: string;
  /** Placeholder shown in the trigger when value is blank. Defaults to emptyLabel or "Select a company". */
  placeholder?: string;
  /** Search input placeholder. Defaults to "Search companies...". */
  searchPlaceholder?: string;
  /** Shown when search matches no entities. */
  emptySearchHint?: string;
  /** Show entity kind pill on each option (useful when mixing companies, groups, people, etc.). */
  showKind?: boolean;
  /** Accessible label or labelledby id for the trigger summary. */
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /** Resolve an entity's logo key/URL to an img src. */
  resolveLogoSrc: (raw: string | null | undefined) => string | null;
}

const KIND_LABELS: Record<string, string> = {
  company: "Company",
  group: "Group",
  education: "School",
  person: "Person",
  project: "Project",
  product: "Product",
  technology: "Technology",
};

function formatKindLabel(kind: string | undefined): string {
  if (!kind) return "";
  return KIND_LABELS[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
}

export function HarbourEntityPicker(handle: Handle<HarbourEntityPickerProps>) {
  return (): RemixNode => {
    const props = handle.props;
    const sorted = [...props.entities].toSorted((a, b) =>
      a.entity_name.localeCompare(b.entity_name),
    );
    const options: SearchableSelectOption[] = sorted.map((entity) => ({
      value: entity.entity_id,
      label: entity.entity_name,
      iconSrc: props.resolveLogoSrc(entity.entity_logo_r2_key),
      badge: props.showKind
        ? formatKindLabel(entity.entity_kind) || null
        : null,
    }));

    return (
      <SearchableSelect
        id={props.id}
        name={props.name}
        options={options}
        value={props.selectedId ?? null}
        required={props.required}
        emptyLabel={props.emptyLabel}
        placeholder={
          props.placeholder ?? props.emptyLabel ?? "Select a company"
        }
        searchPlaceholder={props.searchPlaceholder ?? "Search..."}
        emptySearchHint={props.emptySearchHint ?? "No matching listings."}
        fallbackMonogram
        ariaLabel={props.ariaLabel}
        ariaLabelledBy={props.ariaLabelledBy}
      />
    );
  };
}
