import {
  css,
  on,
  ref,
  type Handle,
  type Props,
  type RemixNode,
} from "remix/component";
import { Field, mergeIds } from "./components.tsx";
import { focusStyles } from "./recipes.ts";
import { space } from "./spacing.ts";
import { tokens } from "./theme.ts";

export interface SearchableSelectOption {
  value: string;
  label: string;
  /** Optional logo/avatar image src. */
  iconSrc?: string | null;
  /** Optional short monogram fallback (e.g. `"S"`). */
  monogram?: string | null;
  /** Optional pill badge shown on the option row (e.g. `"Company"`, `"Group"`) and included in search matching. */
  badge?: string | null;
  /** Optional extra keywords included in live search filtering. */
  keywords?: string;
  /** Optional navigation href when rendering link-based filter pickers instead of form value options. */
  href?: string;
  disabled?: boolean;
}

export interface SearchableSelectProps {
  id?: string;
  name?: string;
  options: readonly SearchableSelectOption[];
  /** Initial selected value (uncontrolled). */
  defaultValue?: string | null;
  /** Selected value (useful for server-rendered views or controlled updates). */
  value?: string | null;
  /** When true, omits the blank `emptyLabel` clear option and falls back to the first enabled option when blank. */
  required?: boolean;
  disabled?: boolean;
  /** Label for the blank (`""`) clear/none option when `required` is not set. */
  emptyLabel?: string;
  /** Placeholder shown in the trigger when no option is selected. Defaults to `emptyLabel ?? "Select an option"`. */
  placeholder?: string;
  /** Placeholder for the live search input. Defaults to `"Search..."`. */
  searchPlaceholder?: string;
  /** Message displayed when the search query matches zero options. Defaults to `"No matches found."`. */
  emptySearchHint?: string;
  /** When true, options without `iconSrc` or `monogram` automatically display a 1-letter initial monogram. */
  fallbackMonogram?: boolean;
  /** Accessible label for the trigger summary (alias for `"aria-label"`). */
  ariaLabel?: string;
  /** Accessible labelledby ID for the trigger summary (alias for `"aria-labelledby"`). */
  ariaLabelledBy?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: Props<"summary">["aria-invalid"];
  /** Opts the enclosing `<form>` into auto-submission on change when paired with `bindAutoSubmitSelects`. */
  autoSubmit?: boolean;
  /** Fired when an option is selected inside a hydrated Remix `clientEntry` + `run()` subtree. */
  onValueChange?: (value: string) => void;
  class?: string;
  style?: Props<"details">["style"];
  mix?: Props<"details">["mix"];
}

export type ComboboxOption = SearchableSelectOption;
export type ComboboxProps = SearchableSelectProps;

export const searchableSelectStyles = css({
  position: "relative",
  boxSizing: "border-box",
  width: "100%",
  minWidth: 0,
  fontFamily: tokens.font.ui,
  '&[data-disabled="true"]': {
    pointerEvents: "none",
  },
});

export const searchableSelectTriggerStyles = css({
  boxSizing: "border-box",
  listStyle: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
  width: "100%",
  minHeight: tokens.control.height,
  padding: tokens.control.padding,
  fontSize: tokens.control.textSize,
  lineHeight: "1.4",
  border: `${tokens.borderWidth} solid ${tokens.control.border}`,
  borderRadius: tokens.control.radius,
  background: tokens.surface,
  color: tokens.ink,
  boxShadow: tokens.control.shadow,
  cursor: "pointer",
  userSelect: "none",
  "&::-webkit-details-marker": {
    display: "none",
  },
  "&:hover:not([aria-disabled='true'])": {
    borderColor: tokens.accent,
  },
  '&[aria-invalid="true"]': {
    borderColor: tokens.danger,
  },
  '&[aria-disabled="true"]': {
    color: tokens.muted,
    backgroundColor: tokens.disabledSurface,
    cursor: "not-allowed",
  },
});

const triggerDisplayStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(1),
  minWidth: 0,
  flex: 1,
  overflow: "hidden",
});

const placeholderTextStyles = css({
  color: tokens.muted,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const chevronStyles = css({
  flexShrink: 0,
  color: tokens.muted,
  transition: `transform ${tokens.motion}`,
  "details[open] > summary &": {
    transform: "rotate(180deg)",
  },
});

export const searchableSelectPanelStyles = css({
  position: "absolute",
  top: `calc(100% + ${tokens.popup.offset})`,
  left: 0,
  boxSizing: "border-box",
  minWidth: "100%",
  width: "max-content",
  maxWidth: "min(26rem, calc(100vw - 2rem))",
  maxHeight: "20rem",
  display: "flex",
  flexDirection: "column",
  background: tokens.elevated,
  color: tokens.ink,
  border: `${tokens.borderWidth} solid ${tokens.control.border}`,
  borderRadius: tokens.popup.radius,
  boxShadow: tokens.overlayShadow,
  overflow: "hidden",
  zIndex: 60,
});

export const searchableSelectSearchWrapStyles = css({
  padding: space(1),
  borderBottom: `${tokens.borderWidth} solid ${tokens.border}`,
  background: tokens.canvas,
});

export const searchableSelectSearchInputStyles = css({
  boxSizing: "border-box",
  width: "100%",
  padding: `${space(0.75)} ${space(1.1)}`,
  fontSize: "0.8125rem",
  lineHeight: "1.35",
  fontFamily: "inherit",
  border: `${tokens.borderWidth} solid ${tokens.control.border}`,
  borderRadius: tokens.control.radius,
  background: tokens.surface,
  color: tokens.ink,
  "&::placeholder": {
    color: tokens.muted,
    opacity: 1,
  },
});

export const searchableSelectListStyles = css({
  overflowY: "auto",
  padding: tokens.popup.padding,
  display: "flex",
  flexDirection: "column",
  gap: tokens.option.gap,
});

export const searchableSelectOptionStyles = css({
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  gap: space(1),
  width: "100%",
  padding: `${space(0.9)} ${space(1.2)}`,
  border: "none",
  borderRadius: tokens.option.radius,
  background: "transparent",
  fontFamily: "inherit",
  fontSize: "0.875rem",
  lineHeight: "1.35",
  textAlign: "left",
  textDecoration: "none",
  color: tokens.ink,
  cursor: "pointer",
  transition: `background-color ${tokens.motion}`,
  "&:hover:not(:disabled):not([aria-disabled='true'])": {
    background: tokens.hoverSurface,
  },
  "&[data-active='1'], &[aria-selected='true']": {
    background: tokens.selectedSurface,
    color: tokens.selectedInk,
    fontWeight: 600,
  },
  "&:disabled, &[aria-disabled='true']": {
    color: tokens.muted,
    cursor: "not-allowed",
  },
  "&[hidden]": {
    display: "none",
  },
});

export const searchableSelectIconStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  flexShrink: 0,
  padding: "1px",
  objectFit: "contain",
  background: tokens.surface,
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: "2px",
});

export const searchableSelectMonogramStyles = css({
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
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: "2px",
});

export const searchableSelectBadgeStyles = css({
  flexShrink: 0,
  padding: `${space(0.2)} ${space(0.8)}`,
  fontFamily: tokens.font.detail,
  fontSize: "0.7rem",
  fontWeight: 500,
  color: tokens.muted,
  background: tokens.elevated,
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: tokens.option.radius,
});

const truncateTextStyles = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const optionLabelWrapStyles = css({
  flex: 1,
  minWidth: 0,
});

const mutedOptionLabelStyles = css({
  flex: 1,
  minWidth: 0,
  color: tokens.muted,
  fontWeight: 400,
});

const checkWrapStyles = css({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  color: tokens.accent,
  "&[hidden]": {
    display: "none",
  },
});

const emptySearchStyles = css({
  padding: `${space(1.1)} ${space(1.3)}`,
  fontSize: "0.8125rem",
  color: tokens.muted,
  "&[hidden]": {
    display: "none",
  },
});

function resolveOptionMonogram(
  option: SearchableSelectOption,
  fallbackMonogram: boolean | undefined,
): string | null {
  if (option.monogram) return option.monogram;
  if (fallbackMonogram) {
    const first = option.label.trim().charAt(0).toUpperCase();
    return first || null;
  }
  return null;
}

function buildOptionSearchLabel(option: SearchableSelectOption): string {
  return [option.label, option.badge, option.keywords]
    .filter(Boolean)
    .join(" ");
}

function renderOptionLeading(
  option: SearchableSelectOption,
  fallbackMonogram: boolean | undefined,
  eager = false,
): RemixNode {
  if (option.iconSrc) {
    return (
      <img
        src={option.iconSrc}
        alt=""
        loading={eager ? undefined : "lazy"}
        data-hui-combobox-icon=""
        mix={searchableSelectIconStyles}
      />
    );
  }
  const monogram = resolveOptionMonogram(option, fallbackMonogram);
  if (monogram) {
    return (
      <span data-hui-combobox-icon="" mix={searchableSelectMonogramStyles}>
        {monogram}
      </span>
    );
  }
  return null;
}

function renderCheckIcon(): RemixNode {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
    >
      <path d="m3 8 3 3 7-7" stroke="currentColor" stroke-width="1.75" />
    </svg>
  );
}

/**
 * Searchable single-select picker (`<details>` + `<summary>` + hidden `<input>` + listbox).
 * Works cleanly in SSR + `bindSearchableSelects()` progressive enhancement,
 * and natively via Remix `on(...)` event handlers when hydrated via `clientEntry` + `run()`.
 */
export function SearchableSelect(handle: Handle<SearchableSelectProps>) {
  let internalValue: string | undefined;
  let lastControlledProp = handle.props.value;
  let query = "";
  let detailsEl: HTMLDetailsElement | undefined;
  let summaryEl: HTMLElement | undefined;
  let searchInputEl: HTMLInputElement | undefined;
  let hiddenInputEl: HTMLInputElement | undefined;

  function closePanel(restoreFocus: boolean) {
    const wasOpen = Boolean(detailsEl?.open);
    if (detailsEl?.open) {
      detailsEl.open = false;
    }
    if (query !== "") {
      query = "";
      handle.update();
    }
    if (wasOpen && restoreFocus) {
      summaryEl?.focus();
    }
  }

  function pickValue(nextValue: string) {
    internalValue = nextValue;
    query = "";
    if (detailsEl) {
      detailsEl.open = false;
    }
    if (hiddenInputEl) {
      hiddenInputEl.value = nextValue;
      hiddenInputEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
    handle.props.onValueChange?.(nextValue);
    handle.update();
    summaryEl?.focus();
  }

  return (): RemixNode => {
    const props = handle.props;
    if (props.value !== lastControlledProp) {
      lastControlledProp = props.value;
      internalValue = props.value ?? "";
    }

    const field = handle.context.get(Field);
    const controlId = field?.controlId ?? props.id ?? `${handle.id}-trigger`;
    const listboxId = `${controlId}-listbox`;

    const rawSelected =
      internalValue !== undefined
        ? internalValue
        : (props.value ?? props.defaultValue ?? "");
    const matched = rawSelected
      ? (props.options.find((opt) => opt.value === rawSelected) ?? null)
      : null;
    const fallbackRequired = props.required
      ? (props.options.find((opt) => !opt.disabled) ?? null)
      : null;
    const selected = matched ?? fallbackRequired;
    const selectedValue = selected?.value ?? "";

    const placeholder =
      props.placeholder ??
      (!props.required ? props.emptyLabel : undefined) ??
      "Select an option";
    const searchPlaceholder = props.searchPlaceholder ?? "Search...";
    const emptySearchHint = props.emptySearchHint ?? "No matches found.";
    const normalizedQuery = query.trim().toLowerCase();

    const visibleOptions = props.options.filter((opt) => {
      if (!normalizedQuery) return true;
      return buildOptionSearchLabel(opt)
        .toLowerCase()
        .includes(normalizedQuery);
    });
    const visibleSet = new Set(visibleOptions);
    const showEmptyHint =
      normalizedQuery.length > 0 && visibleOptions.length === 0;

    return (
      <details
        class={props.class}
        style={props.style}
        data-hui-combobox=""
        data-placeholder={placeholder}
        data-disabled={props.disabled ? "true" : undefined}
        data-hui-autosubmit={props.autoSubmit ? "" : undefined}
        mix={[
          searchableSelectStyles,
          props.mix,
          ref((node, signal) => {
            detailsEl = node;
            node.dataset.huiHydrated = "1";
            const doc = node.ownerDocument;

            const onDocClick = (event: MouseEvent) => {
              if (!node.open) return;
              const target = event.target;
              if (!(target instanceof Node) || !node.contains(target)) {
                closePanel(false);
              }
            };
            const onDocKeyDown = (event: KeyboardEvent) => {
              if (event.key === "Escape" && node.open) {
                const restore =
                  doc.activeElement instanceof Node &&
                  node.contains(doc.activeElement);
                closePanel(restore);
              }
            };

            doc.addEventListener("click", onDocClick, { signal });
            doc.addEventListener("keydown", onDocKeyDown, { signal });
            signal.addEventListener(
              "abort",
              () => {
                delete node.dataset.huiHydrated;
                detailsEl = undefined;
              },
              { once: true },
            );
          }),
          on("toggle", (event) => {
            if (props.disabled && event.currentTarget.open) {
              event.currentTarget.open = false;
              return;
            }
            if (event.currentTarget.open) {
              if (query !== "") {
                query = "";
                handle.update();
              }
              requestAnimationFrame(() => {
                searchInputEl?.focus();
              });
            }
          }),
        ]}
      >
        <summary
          id={controlId}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          aria-label={props["aria-label"] ?? props.ariaLabel}
          aria-labelledby={props["aria-labelledby"] ?? props.ariaLabelledBy}
          aria-describedby={mergeIds(
            props["aria-describedby"],
            field?.descriptionId,
            field?.errorId,
          )}
          aria-invalid={field?.errorId ? true : props["aria-invalid"]}
          aria-disabled={props.disabled ? "true" : undefined}
          tabIndex={props.disabled ? -1 : undefined}
          mix={[
            searchableSelectTriggerStyles,
            focusStyles,
            ref((node, signal) => {
              summaryEl = node;
              signal.addEventListener(
                "abort",
                () => {
                  summaryEl = undefined;
                },
                { once: true },
              );
            }),
            on("click", (event) => {
              if (props.disabled) {
                event.preventDefault();
              }
            }),
          ]}
        >
          <span data-hui-combobox-display="" mix={triggerDisplayStyles}>
            {selected ? (
              <>
                {renderOptionLeading(selected, props.fallbackMonogram, true)}
                <span mix={truncateTextStyles}>{selected.label}</span>
              </>
            ) : (
              <span
                data-hui-combobox-placeholder=""
                mix={placeholderTextStyles}
              >
                {placeholder}
              </span>
            )}
          </span>
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            mix={chevronStyles}
          >
            <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.5" />
          </svg>
        </summary>

        <input
          type="hidden"
          name={props.name}
          value={selectedValue}
          disabled={props.disabled}
          data-hui-combobox-input=""
          mix={ref((node, signal) => {
            hiddenInputEl = node;
            signal.addEventListener(
              "abort",
              () => {
                hiddenInputEl = undefined;
              },
              { once: true },
            );
          })}
        />

        <div mix={searchableSelectPanelStyles}>
          <div mix={searchableSelectSearchWrapStyles}>
            <input
              type="search"
              value={query}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autocomplete="off"
              data-hui-combobox-search=""
              mix={[
                searchableSelectSearchInputStyles,
                focusStyles,
                ref((node, signal) => {
                  searchInputEl = node;
                  signal.addEventListener(
                    "abort",
                    () => {
                      searchInputEl = undefined;
                    },
                    { once: true },
                  );
                }),
                on("input", (event) => {
                  query = event.currentTarget.value;
                  handle.update();
                }),
                on("keydown", (event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const enabledVisible = visibleOptions.filter(
                      (opt) => !opt.disabled,
                    );
                    const candidate = enabledVisible[0];
                    if (candidate) {
                      if (candidate.href && typeof window !== "undefined") {
                        window.location.assign(candidate.href);
                      } else {
                        pickValue(candidate.value);
                      }
                    } else if (
                      !normalizedQuery &&
                      !props.required &&
                      props.emptyLabel
                    ) {
                      pickValue("");
                    }
                  }
                }),
              ]}
            />
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label={props["aria-label"] ?? props.ariaLabel ?? placeholder}
            mix={searchableSelectListStyles}
          >
            {!props.required && props.emptyLabel ? (
              <button
                type="button"
                role="option"
                hidden={normalizedQuery.length > 0}
                aria-selected={!selected ? "true" : "false"}
                data-active={!selected ? "1" : "0"}
                data-hui-combobox-option=""
                data-value=""
                data-label={props.emptyLabel}
                mix={[
                  searchableSelectOptionStyles,
                  focusStyles,
                  on("click", () => pickValue("")),
                ]}
              >
                <span mix={[mutedOptionLabelStyles, truncateTextStyles]}>
                  {props.emptyLabel}
                </span>
                <span
                  aria-hidden="true"
                  data-hui-combobox-check=""
                  hidden={Boolean(selected)}
                  mix={checkWrapStyles}
                >
                  {renderCheckIcon()}
                </span>
              </button>
            ) : null}

            {props.options.map((option) => {
              const isSelected = selected?.value === option.value;
              const isVisible = visibleSet.has(option);
              const searchLabel = buildOptionSearchLabel(option);

              const inner = (
                <>
                  {renderOptionLeading(option, props.fallbackMonogram)}
                  <span
                    data-hui-combobox-name=""
                    mix={[optionLabelWrapStyles, truncateTextStyles]}
                  >
                    {option.label}
                  </span>
                  {option.badge ? (
                    <span
                      data-hui-combobox-badge=""
                      mix={searchableSelectBadgeStyles}
                    >
                      {option.badge}
                    </span>
                  ) : null}
                  <span
                    aria-hidden="true"
                    data-hui-combobox-check=""
                    hidden={!isSelected}
                    mix={checkWrapStyles}
                  >
                    {renderCheckIcon()}
                  </span>
                </>
              );

              if (option.href) {
                return (
                  <a
                    key={`${option.value}:${option.href}`}
                    href={option.href}
                    role="option"
                    hidden={!isVisible}
                    aria-selected={isSelected ? "true" : "false"}
                    data-active={isSelected ? "1" : "0"}
                    data-hui-combobox-option=""
                    data-value={option.value}
                    data-label={searchLabel}
                    mix={[searchableSelectOptionStyles, focusStyles]}
                  >
                    {inner}
                  </a>
                );
              }

              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  hidden={!isVisible}
                  disabled={option.disabled}
                  aria-disabled={option.disabled ? "true" : undefined}
                  aria-selected={isSelected ? "true" : "false"}
                  data-active={isSelected ? "1" : "0"}
                  data-hui-combobox-option=""
                  data-value={option.value}
                  data-label={searchLabel}
                  mix={[
                    searchableSelectOptionStyles,
                    focusStyles,
                    on("click", () => {
                      if (!option.disabled) pickValue(option.value);
                    }),
                  ]}
                >
                  {inner}
                </button>
              );
            })}

            <div
              data-hui-combobox-empty=""
              hidden={!showEmptyHint}
              mix={emptySearchStyles}
            >
              {emptySearchHint}
            </div>
          </div>
        </div>
      </details>
    );
  };
}

/** Older name for SearchableSelect, kept for callers of the public API.
 * @alias */
export const Combobox = SearchableSelect;

export interface TagComboboxSuggestion {
  slug: string;
  count?: number;
}

export interface TagComboboxProps {
  /** ID applied to the text entry `<input>` (matches enclosing `<Field id="...">`). */
  id?: string;
  /** Form field name submitted as a comma-separated tag list on the hidden `<input>`. */
  name: string;
  /** Initial selected tag slugs. */
  defaultTags?: readonly string[];
  /** Flat tag suggestions pool. */
  suggestions?: readonly (string | TagComboboxSuggestion)[];
  /** Kind-scoped tag suggestions pool (keyed by kind value, e.g. `"company"`, `"group"`). */
  suggestionsByKind?: Readonly<
    Record<string, readonly (string | TagComboboxSuggestion)[]>
  >;
  /** Initial active kind key when using `suggestionsByKind`. */
  initialKind?: string;
  /** Optional CSS selector within the enclosing `<form>` for the kind `<select>`. */
  kindSelectSelector?: string;
  placeholder?: string;
  disabled?: boolean;
  class?: string;
  style?: Props<"div">["style"];
  mix?: Props<"div">["mix"];
}

const tagComboboxWrapStyles = css({
  boxSizing: "border-box",
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(0.75),
  minHeight: tokens.control.height,
  padding: `${space(0.5)} ${space(1)}`,
  border: `${tokens.borderWidth} solid ${tokens.control.border}`,
  borderRadius: tokens.control.radius,
  background: tokens.surface,
  fontFamily: tokens.font.ui,
  cursor: "text",
  "&:focus-within": {
    borderColor: tokens.accent,
    outline: `1px solid ${tokens.focus}`,
    outlineOffset: "2px",
  },
});

const tagChipsContainerStyles = css({
  display: "contents",
});

const tagChipStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: space(0.6),
  padding: `${space(0.25)} ${space(0.9)}`,
  background: tokens.selectedSurface,
  color: tokens.selectedInk,
  borderRadius: tokens.option.radius,
  fontSize: "0.78rem",
  fontWeight: 500,
  lineHeight: "1.3",
});

const tagChipRemoveStyles = css({
  appearance: "none",
  border: "none",
  background: "transparent",
  color: "inherit",
  fontSize: "0.85rem",
  lineHeight: 1,
  padding: 0,
  cursor: "pointer",
  opacity: 0.72,
  "&:hover": {
    opacity: 1,
  },
});

const tagEntryInputStyles = css({
  flex: "1 1 8rem",
  minWidth: "6rem",
  border: "none",
  outline: "none",
  boxShadow: "none",
  background: "transparent",
  padding: `${space(0.25)} ${space(0.4)}`,
  fontSize: "0.875rem",
  fontFamily: "inherit",
  color: tokens.ink,
  "&::placeholder": {
    color: tokens.muted,
    opacity: 1,
  },
});

const tagPopoverStyles = css({
  position: "fixed",
  zIndex: 9999,
  width: "17rem",
  maxWidth: "calc(100vw - 1.5rem)",
  background: tokens.elevated,
  color: tokens.ink,
  border: `${tokens.borderWidth} solid ${tokens.border}`,
  borderRadius: tokens.popup.radius,
  boxShadow: tokens.overlayShadow,
  display: "none",
  flexDirection: "column",
  overflow: "hidden",
});

const tagResultsStyles = css({
  maxHeight: "11.5rem",
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
});

function normalizeSuggestionList(
  list: readonly (string | TagComboboxSuggestion)[],
): TagComboboxSuggestion[] {
  return list.map((item) => (typeof item === "string" ? { slug: item } : item));
}

/**
 * Multi-tag chip input + suggestion combobox that pairs with `bindTagComboboxes` / `bindUiEnhancements`.
 * Submits selected tag slugs as a comma-separated value on a hidden `<input name={name}>`.
 */
export function TagCombobox(handle: Handle<TagComboboxProps>) {
  return (): RemixNode => {
    const props = handle.props;
    const field = handle.context.get(Field);
    const entryId = field?.controlId ?? props.id ?? `${handle.id}-tags`;
    const tags = (props.defaultTags ?? [])
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    const flatSuggestionsJson = props.suggestions
      ? JSON.stringify(normalizeSuggestionList(props.suggestions))
      : undefined;
    const byKindJson = props.suggestionsByKind
      ? JSON.stringify(
          Object.fromEntries(
            Object.entries(props.suggestionsByKind).map(([k, list]) => [
              k,
              normalizeSuggestionList(list),
            ]),
          ),
        )
      : undefined;

    return (
      <div
        class={props.class}
        style={props.style}
        data-hui-tags=""
        data-tags={flatSuggestionsJson}
        data-tags-by-kind={byKindJson}
        data-initial-kind={props.initialKind}
        data-kind-selector={props.kindSelectSelector}
        mix={[tagComboboxWrapStyles, props.mix]}
      >
        <div data-hui-tag-chips="" mix={tagChipsContainerStyles}>
          {tags.map((tag) => (
            <span
              key={tag}
              data-hui-tag-chip=""
              data-tag-val={tag}
              mix={tagChipStyles}
            >
              <span>{tag}</span>
              <button
                type="button"
                data-hui-tag-remove={tag}
                aria-label={`Remove ${tag}`}
                disabled={props.disabled}
                mix={tagChipRemoveStyles}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <input
          id={entryId}
          type="text"
          data-hui-tag-entry=""
          placeholder={props.placeholder ?? "Select or type a tag..."}
          autocomplete="off"
          disabled={props.disabled}
          aria-describedby={mergeIds(field?.descriptionId, field?.errorId)}
          aria-invalid={field?.errorId ? true : undefined}
          mix={tagEntryInputStyles}
        />
        <input
          type="hidden"
          name={props.name}
          value={tags.join(", ")}
          disabled={props.disabled}
          data-hui-tag-hidden=""
        />
        <div data-hui-tag-popover="" mix={tagPopoverStyles}>
          <div data-hui-tag-results="" mix={tagResultsStyles} />
        </div>
      </div>
    );
  };
}
