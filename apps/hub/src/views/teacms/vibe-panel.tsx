import {
  SITE_THEME_ACCENT_SWATCHES,
  SITE_THEME_FONT_PAIRS,
  SITE_THEME_PAGE_WIDTHS,
  SITE_THEME_PRESETS,
  tokens,
  type SiteThemeTokens,
} from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";

export type SiteVibeViewport = "desktop" | "tablet" | "mobile";

const vibePanelStyles = css({
  position: "sticky",
  bottom: "3.25rem",
  marginLeft: "auto",
  marginRight: "0.75rem",
  width: "min(20rem, calc(100% - 1.5rem))",
  padding: "0.75rem",
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.ui,
  fontSize: "0.78rem",
  zIndex: 30,
  display: "grid",
  gap: "0.65rem",
  "&[hidden]": {
    display: "none",
  },
});

const vibeOptionBtnStyles = css({
  padding: "0.2rem 0.5rem",
  border: `1px solid ${tokens.border}`,
  background: "transparent",
  color: tokens.ink,
  fontSize: "0.74rem",
  cursor: "pointer",
  "&[aria-pressed='true']": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const vibeCompactBtnStyles = css({
  padding: "0.18rem 0.38rem",
  border: `1px solid ${tokens.border}`,
  background: "transparent",
  color: tokens.ink,
  fontSize: "0.7rem",
  cursor: "pointer",
  "&[aria-pressed='true']": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const vibeSwatchBtnStyles = css({
  width: "1.35rem",
  height: "1.35rem",
  border: `1px solid ${tokens.border}`,
  cursor: "pointer",
  "&[aria-pressed='true']": {
    outline: `2px solid ${tokens.ink}`,
    outlineOffset: "1px",
  },
});

const vibeBarStyles = css({
  position: "sticky",
  bottom: "0.75rem",
  marginInline: "auto",
  width: "fit-content",
  display: "flex",
  alignItems: "center",
  gap: "0.35rem",
  padding: "0.3rem 0.45rem",
  background: tokens.surface,
  color: tokens.ink,
  border: `1px solid ${tokens.border}`,
  fontFamily: tokens.font.ui,
  fontSize: "0.74rem",
  zIndex: 31,
});

const vibeToggleBtnStyles = css({
  padding: "0.2rem 0.55rem",
  border: `1px solid ${tokens.border}`,
  background: "transparent",
  color: tokens.ink,
  fontWeight: 600,
  fontSize: "0.74rem",
  cursor: "pointer",
  "&[aria-expanded='true']": {
    background: tokens.accent,
    color: tokens.onAccent,
    borderColor: tokens.accent,
  },
});

const vibeViewportBtnStyles = css({
  padding: "0.2rem 0.45rem",
  border: "1px solid transparent",
  background: "transparent",
  color: tokens.muted,
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  cursor: "pointer",
  "&[aria-pressed='true']": {
    borderColor: tokens.border,
    color: tokens.ink,
  },
});

export interface TeaCmsVibeControlsProps {
  themeTokens?: SiteThemeTokens;
  open?: boolean;
  statusText?: string;
  viewport?: SiteVibeViewport;
  onToggleOpen?: () => void;
  onUpdateToken?: (key: keyof SiteThemeTokens, value: string) => void;
  onReset?: () => void;
  onSelectViewport?: (viewport: SiteVibeViewport) => void;
}

export function TeaCmsVibeControls(handle: Handle<TeaCmsVibeControlsProps>) {
  return () => {
    const {
      themeTokens,
      open = false,
      statusText = "",
      viewport = "desktop",
      onToggleOpen,
      onUpdateToken,
      onReset,
      onSelectViewport,
    } = handle.props;

    return (
      <>
        <div data-vibe-panel="true" hidden={!open} mix={vibePanelStyles}>
          <div
            mix={css({
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem",
            })}
          >
            <strong mix={css({ fontSize: "0.8rem" })}>Site Vibe</strong>
            <div
              mix={css({
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              })}
            >
              <span
                data-vibe-status="true"
                mix={css({ color: tokens.muted, fontSize: "0.72rem" })}
              >
                {statusText}
              </span>
              <button
                type="button"
                data-vibe-reset="true"
                mix={[
                  css({
                    background: "transparent",
                    color: tokens.muted,
                    border: `1px solid ${tokens.border}`,
                    padding: "0.15rem 0.45rem",
                    fontSize: "0.72rem",
                    cursor: "pointer",
                  }),
                  on("click", () => onReset?.()),
                ]}
              >
                Reset
              </button>
            </div>
          </div>

          <div mix={css({ display: "grid", gap: "0.25rem" })}>
            <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
              Preset
            </span>
            <div
              mix={css({ display: "flex", flexWrap: "wrap", gap: "0.25rem" })}
            >
              {(
                [
                  ["", "Default"],
                  ...Object.entries(SITE_THEME_PRESETS).map(([k, v]) => [
                    k,
                    v.label,
                  ]),
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "default"}
                  type="button"
                  data-vibe-key="preset"
                  data-vibe-val={val}
                  aria-pressed={(themeTokens?.preset ?? "") === val}
                  mix={[
                    vibeOptionBtnStyles,
                    on("click", () => onUpdateToken?.("preset", val)),
                  ]}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div mix={css({ display: "grid", gap: "0.25rem" })}>
            <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
              Accent
            </span>
            <div
              mix={css({ display: "flex", flexWrap: "wrap", gap: "0.35rem" })}
            >
              {SITE_THEME_ACCENT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  title={swatch.label}
                  aria-label={swatch.label}
                  data-vibe-key="accent"
                  data-vibe-val={swatch.value}
                  aria-pressed={themeTokens?.accent === swatch.value}
                  style={{ background: swatch.value }}
                  mix={[
                    vibeSwatchBtnStyles,
                    on("click", () => onUpdateToken?.("accent", swatch.value)),
                  ]}
                />
              ))}
            </div>
          </div>

          <div mix={css({ display: "grid", gap: "0.25rem" })}>
            <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
              Typography
            </span>
            <div
              mix={css({ display: "flex", flexWrap: "wrap", gap: "0.25rem" })}
            >
              {(
                [
                  ["", "Default"],
                  ...Object.entries(SITE_THEME_FONT_PAIRS).map(([k, v]) => [
                    k,
                    v.label,
                  ]),
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "default"}
                  type="button"
                  data-vibe-key="fontPair"
                  data-vibe-val={val}
                  aria-pressed={(themeTokens?.fontPair ?? "") === val}
                  mix={[
                    vibeOptionBtnStyles,
                    css({ fontSize: "0.72rem", padding: "0.2rem 0.45rem" }),
                    on("click", () => onUpdateToken?.("fontPair", val)),
                  ]}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div mix={css({ display: "grid", gap: "0.25rem" })}>
            <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
              Page Width
            </span>
            <div mix={css({ display: "flex", gap: "0.2rem" })}>
              {(
                [
                  ["", "Auto"],
                  ...Object.entries(SITE_THEME_PAGE_WIDTHS).map(([k, v]) => [
                    k,
                    v.label,
                  ]),
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "auto"}
                  type="button"
                  data-vibe-key="pageWidth"
                  data-vibe-val={val}
                  aria-pressed={(themeTokens?.pageWidth ?? "") === val}
                  mix={[
                    vibeCompactBtnStyles,
                    on("click", () => onUpdateToken?.("pageWidth", val)),
                  ]}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            mix={css({
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "0.5rem",
            })}
          >
            <div mix={css({ display: "grid", gap: "0.25rem" })}>
              <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
                Radius
              </span>
              <div mix={css({ display: "flex", gap: "0.2rem" })}>
                {(["0", "4px", "8px", "12px"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    data-vibe-key="radius"
                    data-vibe-val={r}
                    aria-pressed={themeTokens?.radius === r}
                    mix={[
                      vibeCompactBtnStyles,
                      on("click", () => onUpdateToken?.("radius", r)),
                    ]}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div mix={css({ display: "grid", gap: "0.25rem" })}>
              <span mix={css({ color: tokens.muted, fontSize: "0.72rem" })}>
                Density
              </span>
              <div mix={css({ display: "flex", gap: "0.2rem" })}>
                {(
                  [
                    ["compact", "S"],
                    ["standard", "M"],
                    ["airy", "L"],
                  ] as const
                ).map(([d, label]) => (
                  <button
                    key={d}
                    type="button"
                    data-vibe-key="density"
                    data-vibe-val={d}
                    aria-pressed={themeTokens?.density === d}
                    mix={[
                      vibeCompactBtnStyles,
                      on("click", () => onUpdateToken?.("density", d)),
                    ]}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div data-vibe-bar="true" mix={vibeBarStyles}>
          <button
            type="button"
            data-vibe-toggle="true"
            aria-expanded={open}
            mix={[vibeToggleBtnStyles, on("click", () => onToggleOpen?.())]}
          >
            Site Vibe
          </button>
          <span
            aria-hidden="true"
            mix={css({
              width: "1px",
              height: "1rem",
              background: tokens.border,
            })}
          />
          {(
            [
              ["desktop", "Full"],
              ["tablet", "768"],
              ["mobile", "390"],
            ] as const
          ).map(([vp, label]) => (
            <button
              key={vp}
              type="button"
              data-vibe-viewport={vp}
              aria-pressed={viewport === vp}
              mix={[
                vibeViewportBtnStyles,
                on("click", () => onSelectViewport?.(vp)),
              ]}
            >
              {label}
            </button>
          ))}
        </div>
      </>
    );
  };
}
