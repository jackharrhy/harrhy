import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";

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

export const companyPickerStyles = css({
  position: "relative",
  minWidth: "14rem",
  flex: "0 1 16rem",
});

export const companyPickerSummaryStyles = css({
  listStyle: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  height: "var(--hui-control-height)",
  padding: "0 0.75rem",
  fontSize: "0.875rem",
  border: "1px solid var(--hui-control-border)",
  background: tokens.surface,
  color: tokens.ink,
  cursor: "pointer",
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&:hover": {
    borderColor: tokens.accent,
  },
});

export const companyPickerPanelStyles = css({
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  minWidth: "100%",
  width: "18rem",
  maxWidth: "90vw",
  maxHeight: "20rem",
  display: "flex",
  flexDirection: "column",
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  boxShadow: "0 10px 28px -8px rgba(0, 0, 0, 0.18)",
  zIndex: 60,
});

export const companyPickerSearchWrapStyles = css({
  padding: space(1),
  borderBottom: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
  background: tokens.canvas,
});

export const companyPickerSearchInputStyles = css({
  width: "100%",
  boxSizing: "border-box",
  padding: "0.35rem 0.55rem",
  fontSize: "0.8125rem",
  border: "1px solid var(--hui-control-border)",
  background: tokens.surface,
  color: tokens.ink,
  fontFamily: "inherit",
});

export const companyPickerListStyles = css({
  overflowY: "auto",
  padding: space(0.5),
  display: "flex",
  flexDirection: "column",
  gap: "2px",
});

export const companyPickerOptionStyles = css({
  display: "flex",
  alignItems: "center",
  gap: space(1),
  width: "100%",
  padding: "0.45rem 0.6rem",
  border: "none",
  background: "transparent",
  fontFamily: "inherit",
  fontSize: "0.85rem",
  textAlign: "left",
  textDecoration: "none",
  color: tokens.ink,
  cursor: "pointer",
  transition: "background 100ms ease",
  "&:hover": {
    background: tokens.hoverSurface,
  },
  "&[data-active='1']": {
    background: tokens.elevated,
    fontWeight: 600,
  },
  "&[hidden]": {
    display: "none",
  },
});

export const companyPickerLogoStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  flexShrink: 0,
  padding: "1px",
  objectFit: "contain",
  background: tokens.surface,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
});

export const companyPickerMonogramStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.elevated,
  color: tokens.muted,
  fontSize: "0.7rem",
  fontWeight: 600,
  border: `1px solid color-mix(in oklab, ${tokens.border} 55%, transparent)`,
});

export const companyPickerKindPillStyles = css({
  flexShrink: 0,
  padding: "0.1rem 0.4rem",
  fontSize: "0.7rem",
  fontWeight: 500,
  color: tokens.muted,
  background: tokens.elevated,
  border: `1px solid color-mix(in oklab, ${tokens.border} 65%, transparent)`,
});

const truncateStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export function HarbourEntityPicker(handle: Handle<HarbourEntityPickerProps>) {
  return (): RemixNode => {
    const props = handle.props;
    const sorted = [...props.entities].toSorted((a, b) =>
      a.entity_name.localeCompare(b.entity_name),
    );
    const matched = props.selectedId
      ? sorted.find((e) => e.entity_id === props.selectedId) ?? null
      : null;
    const selected =
      matched ?? (props.required ? (sorted[0] ?? null) : null);
    const selectedLogo = selected
      ? props.resolveLogoSrc(selected.entity_logo_r2_key)
      : null;
    const placeholder =
      props.placeholder ?? props.emptyLabel ?? "Select a company";
    const searchPlaceholder = props.searchPlaceholder ?? "Search...";
    const emptySearchHint = props.emptySearchHint ?? "No matching listings.";

    return (
      <details
        data-harbour-company-picker=""
        data-placeholder={placeholder}
        mix={[companyPickerStyles]}
        style="width:100%;flex:none;min-width:0"
      >
        <summary
          aria-label={props.ariaLabel}
          aria-labelledby={props.ariaLabelledBy}
          mix={[companyPickerSummaryStyles]}
          style="font-size:0.9rem"
        >
          <span
            data-harbour-picker-display=""
            style="display:inline-flex;align-items:center;gap:0.45rem;min-width:0;flex:1;overflow:hidden"
          >
            {selected ? (
              <>
                {selectedLogo ? (
                  <img
                    src={selectedLogo}
                    alt=""
                    mix={[companyPickerLogoStyles]}
                  />
                ) : (
                  <span mix={[companyPickerMonogramStyles]}>
                    {selected.entity_name.charAt(0).toUpperCase()}
                  </span>
                )}
                <span mix={[truncateStyles]}>{selected.entity_name}</span>
              </>
            ) : (
              <span style="color:var(--hui-muted)">{placeholder}</span>
            )}
          </span>
          <span
            aria-hidden="true"
            style="flex-shrink:0;font-size:0.85rem;line-height:1;color:var(--hui-muted)"
          >
            ▾
          </span>
        </summary>
        <input
          type="hidden"
          id={props.id}
          name={props.name}
          value={selected?.entity_id ?? ""}
          data-harbour-picker-input=""
        />
        <div mix={[companyPickerPanelStyles]} style="width:100%;max-width:100%">
          <div mix={[companyPickerSearchWrapStyles]}>
            <input
              type="search"
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              data-harbour-picker-search=""
              mix={[companyPickerSearchInputStyles]}
            />
          </div>
          <div role="listbox" mix={[companyPickerListStyles]}>
            {!props.required && props.emptyLabel ? (
              <button
                type="button"
                role="option"
                aria-selected={!selected ? "true" : "false"}
                data-active={!selected ? "1" : "0"}
                data-harbour-picker-option=""
                data-value=""
                data-label={props.emptyLabel}
                mix={[companyPickerOptionStyles]}
              >
                <span style="flex:1;min-width:0;color:var(--hui-muted)">
                  {props.emptyLabel}
                </span>
                <span
                  aria-hidden="true"
                  data-harbour-picker-check=""
                  hidden={Boolean(selected)}
                  style="color:var(--hui-accent);font-size:0.8rem;flex-shrink:0"
                >
                  ✓
                </span>
              </button>
            ) : null}
            {sorted.map((entity) => {
              const isSelected = selected?.entity_id === entity.entity_id;
              const logoSrc = props.resolveLogoSrc(entity.entity_logo_r2_key);
              const kindLabel = props.showKind
                ? formatKindLabel(entity.entity_kind)
                : "";
              const searchLabel = kindLabel
                ? `${entity.entity_name} ${kindLabel}`
                : entity.entity_name;
              return (
                <button
                  key={entity.entity_id}
                  type="button"
                  role="option"
                  aria-selected={isSelected ? "true" : "false"}
                  data-active={isSelected ? "1" : "0"}
                  data-harbour-picker-option=""
                  data-value={entity.entity_id}
                  data-label={searchLabel}
                  mix={[companyPickerOptionStyles]}
                >
                  {logoSrc ? (
                    <img
                      src={logoSrc}
                      alt=""
                      loading="lazy"
                      data-harbour-picker-icon=""
                      mix={[companyPickerLogoStyles]}
                    />
                  ) : (
                    <span
                      data-harbour-picker-icon=""
                      mix={[companyPickerMonogramStyles]}
                    >
                      {entity.entity_name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span
                    data-harbour-picker-name=""
                    mix={[truncateStyles]}
                    style="flex:1;min-width:0"
                  >
                    {entity.entity_name}
                  </span>
                  {kindLabel ? (
                    <span mix={[companyPickerKindPillStyles]}>{kindLabel}</span>
                  ) : null}
                  <span
                    aria-hidden="true"
                    data-harbour-picker-check=""
                    hidden={!isSelected}
                    style="color:var(--hui-accent);font-size:0.8rem;flex-shrink:0"
                  >
                    ✓
                  </span>
                </button>
              );
            })}
            <div
              data-harbour-picker-empty=""
              hidden
              style="padding:0.55rem 0.65rem;font-size:0.82rem;color:var(--hui-muted)"
            >
              {emptySearchHint}
            </div>
          </div>
        </div>
      </details>
    );
  };
}
