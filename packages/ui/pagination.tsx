import { css, type Handle, type Props } from "remix/component";
import { focusStyles } from "./recipes.ts";
import { space } from "./spacing.ts";
import { tokens } from "./theme.ts";

export type PaginationPlacement = "top" | "bottom";

export interface PaginationProps {
  /** Total number of matching items across all pages. */
  total: number;
  /** Maximum number of items per page (must be > 0). */
  limit: number;
  /** Zero-based offset of the current page. */
  offset: number;
  /** Returns the href for a 1-based page number. */
  buildHref: (page: number) => string;
  /**
   * Layout variant:
   * - `"bottom"` (default): centered pagination controls with top spacing.
   * - `"top"`: compact bar showing page/range summary alongside inline controls.
   */
  placement?: PaginationPlacement;
  /** Optional plural noun appended to the top range summary (e.g. `"jobs"`, `"results"`). */
  itemLabel?: string;
  /** Accessible label for the `<nav>` landmark. Defaults to `"Pagination"`. */
  "aria-label"?: string;
  id?: string;
  class?: string;
  style?: Props<"nav">["style"];
  mix?: Props<"nav">["mix"];
}

export interface OffsetPageHrefOptions {
  basePath: string;
  limit: number;
  query?: Record<
    string,
    string | number | boolean | readonly string[] | null | undefined
  >;
  /** Query parameter name for the zero-based offset. Defaults to `"offset"`. */
  offsetParam?: string;
}

/** Pure helper that builds `(page: number) => string` URLs preserving existing query params. */
export function createOffsetPageHrefBuilder(
  options: OffsetPageHrefOptions,
): (page: number) => string {
  const { basePath, limit, query, offsetParam = "offset" } = options;
  return (page: number) => {
    const params = new URLSearchParams();
    if (query) {
      for (const [key, raw] of Object.entries(query)) {
        if (key === offsetParam || raw == null || raw === "" || raw === false) {
          continue;
        }
        if (Array.isArray(raw)) {
          for (const item of raw) {
            if (item) params.append(key, item);
          }
        } else {
          params.set(key, raw === true ? "true" : String(raw));
        }
      }
    }
    const nextOffset = Math.max(0, (page - 1) * limit);
    if (nextOffset > 0) {
      params.set(offsetParam, String(nextOffset));
    }
    const qs = params.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
}

export const paginationTopBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1.5),
  padding: `${space(0.75)} 0`,
  fontFamily: tokens.font.ui,
});

export const paginationSummaryStyles = css({
  fontSize: "0.8125rem",
  color: tokens.muted,
  fontVariantNumeric: "tabular-nums",
});

export const paginationNavStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "center",
  gap: space(0.5),
  marginTop: space(3),
  paddingTop: space(2),
  fontFamily: tokens.font.ui,
  fontVariantNumeric: "tabular-nums",
});

export const paginationNavInlineStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: space(0.4),
  fontFamily: tokens.font.ui,
  fontVariantNumeric: "tabular-nums",
});

export const paginationLinkStyles = css({
  boxSizing: "border-box",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "2.15rem",
  height: "2.15rem",
  padding: `0 ${space(1.25)}`,
  fontSize: "0.875rem",
  fontWeight: 500,
  color: tokens.ink,
  textDecoration: "none",
  border: `${tokens.borderWidth} solid transparent`,
  borderRadius: tokens.control.radius,
  transition: `background-color ${tokens.motion}, color ${tokens.motion}`,
  "&:hover": {
    backgroundColor: tokens.selectedSurface,
    color: tokens.selectedInk,
  },
});

export const paginationActiveStyles = css({
  backgroundColor: tokens.accent,
  color: tokens.onAccent,
  fontWeight: 600,
  "&:hover": {
    backgroundColor: tokens.accent,
    color: tokens.onAccent,
  },
});

export const paginationDisabledStyles = css({
  boxSizing: "border-box",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  height: "2.15rem",
  padding: `0 ${space(1.25)}`,
  fontSize: "0.875rem",
  color: tokens.muted,
  opacity: 0.6,
  cursor: "not-allowed",
  userSelect: "none",
});

const paginationEllipsisStyles = css({
  padding: `0 ${space(0.75)}`,
  fontSize: "0.875rem",
  color: tokens.muted,
  userSelect: "none",
});

function computeVisiblePages(currentPage: number, totalPages: number): number[] {
  let start = Math.max(1, currentPage - 2);
  let end = Math.min(totalPages, currentPage + 2);
  if (currentPage <= 3) end = Math.min(5, totalPages);
  if (currentPage >= totalPages - 2) start = Math.max(1, totalPages - 4);
  const pages: number[] = [];
  for (let p = start; p <= end; p++) pages.push(p);
  return pages;
}

/** Pure SSR-safe pagination bar using standard links and semantic landmarks. */
export function Pagination(handle: Handle<PaginationProps>) {
  return () => {
    const {
      total,
      limit,
      offset,
      buildHref,
      placement = "bottom",
      itemLabel,
      "aria-label": ariaLabel = "Pagination",
      id,
      class: className,
      style,
      mix,
    } = handle.props;

    if (
      !Number.isFinite(total) ||
      !Number.isFinite(limit) ||
      limit <= 0 ||
      total <= limit
    ) {
      return null;
    }

    const totalPages = Math.ceil(total / limit);
    const rawOffset = Number.isFinite(offset) ? Math.floor(offset) : 0;
    const clampedOffset = Math.max(0, Math.min(rawOffset, total - 1));
    const currentPage = Math.min(
      totalPages,
      Math.floor(clampedOffset / limit) + 1,
    );
    const rangeStart = (currentPage - 1) * limit + 1;
    const rangeEnd = Math.min(rangeStart + limit - 1, total);

    const pages = computeVisiblePages(currentPage, totalPages);
    const firstVisible = pages[0] ?? 1;
    const lastVisible = pages[pages.length - 1] ?? totalPages;
    const hasPrev = currentPage > 1;
    const hasNext = currentPage < totalPages;

    const navContent = (
      <>
        {hasPrev ? (
          <a
            href={buildHref(currentPage - 1)}
            rel="prev"
            aria-label="Previous page"
            mix={[paginationLinkStyles, focusStyles]}
          >
            ← Prev
          </a>
        ) : (
          <span aria-disabled="true" mix={paginationDisabledStyles}>
            ← Prev
          </span>
        )}

        {firstVisible > 1 ? (
          <>
            <a
              href={buildHref(1)}
              mix={[paginationLinkStyles, focusStyles]}
            >
              1
            </a>
            {firstVisible > 2 ? (
              <span aria-hidden="true" mix={paginationEllipsisStyles}>
                …
              </span>
            ) : null}
          </>
        ) : null}

        {pages.map((page) => (
          <a
            key={page}
            href={buildHref(page)}
            aria-current={page === currentPage ? "page" : undefined}
            mix={[
              paginationLinkStyles,
              focusStyles,
              page === currentPage ? paginationActiveStyles : undefined,
            ]}
          >
            {page}
          </a>
        ))}

        {lastVisible < totalPages ? (
          <>
            {lastVisible < totalPages - 1 ? (
              <span aria-hidden="true" mix={paginationEllipsisStyles}>
                …
              </span>
            ) : null}
            <a
              href={buildHref(totalPages)}
              mix={[paginationLinkStyles, focusStyles]}
            >
              {totalPages}
            </a>
          </>
        ) : null}

        {hasNext ? (
          <a
            href={buildHref(currentPage + 1)}
            rel="next"
            aria-label="Next page"
            mix={[paginationLinkStyles, focusStyles]}
          >
            Next →
          </a>
        ) : (
          <span aria-disabled="true" mix={paginationDisabledStyles}>
            Next →
          </span>
        )}
      </>
    );

    if (placement === "top") {
      const noun = itemLabel ? ` ${itemLabel}` : "";
      return (
        <div
          id={id}
          class={className}
          style={style}
          data-part="pagination"
          data-placement="top"
          mix={[paginationTopBarStyles, mix]}
        >
          <span
            data-part="pagination-summary"
            mix={paginationSummaryStyles}
          >
            Page {currentPage} of {totalPages} · Showing {rangeStart}–{rangeEnd}{" "}
            of {total}
            {noun}
          </span>
          <nav aria-label={ariaLabel} mix={paginationNavInlineStyles}>
            {navContent}
          </nav>
        </div>
      );
    }

    return (
      <nav
        id={id}
        class={className}
        style={style}
        aria-label={ariaLabel}
        data-part="pagination"
        data-placement="bottom"
        mix={[paginationNavStyles, mix]}
      >
        {navContent}
      </nav>
    );
  };
}
