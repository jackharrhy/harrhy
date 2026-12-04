import {
  parseSiteThemeTokens,
  siteThemeCssVars,
  type SiteThemeBorders,
  type SiteThemeDensity,
  type SiteThemeFontPair,
  type SiteThemePreset,
  type SiteThemeRadius,
  type SiteThemeTokens,
} from "@harrhy/ui/theme";

const ALL_SITE_CSS_VARS = [
  "--site-canvas",
  "--hui-canvas",
  "--site-surface",
  "--hui-surface",
  "--site-ink",
  "--hui-ink",
  "--site-accent",
  "--hui-accent",
  "--site-border",
  "--hui-border",
  "--site-font-display",
  "--site-font-ui",
  "--site-font-mono",
  "--hui-font-display",
  "--hui-font-ui",
  "--hui-font-mono",
  "--site-radius",
  "--hui-control-radius",
  "--hui-panel-radius",
  "--site-border-width",
  "--site-density",
] as const;

export interface SiteVibeOrbitClient {
  call(
    method: "setSetting",
    arg: { key: string; value: string },
  ): Promise<unknown>;
}

function applyThemeVars(el: HTMLElement, tokens: SiteThemeTokens): void {
  const vars = siteThemeCssVars(tokens);
  for (const key of ALL_SITE_CSS_VARS) {
    const next = vars[key];
    if (next) {
      el.style.setProperty(key, next);
    } else {
      el.style.removeProperty(key);
    }
  }
  el.dataset.siteThemeTokens = JSON.stringify(tokens);
}

export function mountSiteVibeInspector(
  previewEl: HTMLElement,
  orbit: SiteVibeOrbitClient,
): { applyRemoteSettings(settings: Record<string, string>): void } {
  const bar = document.querySelector<HTMLElement>("[data-vibe-bar]");
  const panel = document.querySelector<HTMLElement>("[data-vibe-panel]");
  const toggleBtn =
    document.querySelector<HTMLButtonElement>("[data-vibe-toggle]");
  const statusEl = document.querySelector<HTMLElement>("[data-vibe-status]");
  const resetBtn =
    document.querySelector<HTMLButtonElement>("[data-vibe-reset]");

  let currentTokens: SiteThemeTokens = parseSiteThemeTokens(
    previewEl.dataset.siteThemeTokens,
  );
  let saveTimer = 0;

  function syncUiState(): void {
    if (!panel) return;
    for (const btn of panel.querySelectorAll<HTMLButtonElement>(
      "[data-vibe-key]",
    )) {
      const key = btn.dataset.vibeKey as keyof SiteThemeTokens | undefined;
      const val = btn.dataset.vibeVal ?? "";
      const active = key ? (currentTokens[key] ?? "") === val : false;
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  function scheduleSave(): void {
    window.clearTimeout(saveTimer);
    if (statusEl) statusEl.textContent = "Saving…";
    saveTimer = window.setTimeout(() => {
      void orbit
        .call("setSetting", {
          key: "theme_tokens",
          value: JSON.stringify(currentTokens),
        })
        .then(() => {
          if (statusEl) statusEl.textContent = "Saved";
        })
        .catch(() => {
          if (statusEl) statusEl.textContent = "Save failed";
        });
    }, 200);
  }

  function updateToken(key: keyof SiteThemeTokens, rawVal: string): void {
    const next: SiteThemeTokens = { ...currentTokens };
    if (!rawVal) {
      delete next[key];
    } else if (key === "preset") {
      next.preset = rawVal as SiteThemePreset;
    } else if (key === "fontPair") {
      next.fontPair = rawVal as SiteThemeFontPair;
    } else if (key === "radius") {
      next.radius = rawVal as SiteThemeRadius;
    } else if (key === "borders") {
      next.borders = rawVal as SiteThemeBorders;
    } else if (key === "density") {
      next.density = rawVal as SiteThemeDensity;
    } else if (
      key === "accent" ||
      key === "canvas" ||
      key === "surface" ||
      key === "ink"
    ) {
      next[key] = rawVal;
    }
    currentTokens = parseSiteThemeTokens(next);
    applyThemeVars(previewEl, currentTokens);
    syncUiState();
    scheduleSave();
  }

  toggleBtn?.addEventListener("click", () => {
    if (!panel) return;
    const isOpen = !panel.hidden;
    panel.hidden = isOpen;
    toggleBtn.setAttribute("aria-expanded", String(!isOpen));
  });

  panel?.addEventListener("click", (event) => {
    const target = (
      event.target as HTMLElement | null
    )?.closest<HTMLButtonElement>("[data-vibe-key]");
    if (!target) return;
    const key = target.dataset.vibeKey as keyof SiteThemeTokens | undefined;
    if (!key) return;
    updateToken(key, target.dataset.vibeVal ?? "");
  });

  resetBtn?.addEventListener("click", () => {
    currentTokens = {};
    applyThemeVars(previewEl, currentTokens);
    syncUiState();
    scheduleSave();
  });

  // Scootch-style viewport width switcher (Desktop / Tablet / Mobile)
  bar?.addEventListener("click", (event) => {
    const vpBtn = (
      event.target as HTMLElement | null
    )?.closest<HTMLButtonElement>("[data-vibe-viewport]");
    if (!vpBtn) return;
    const mode = vpBtn.dataset.vibeViewport ?? "desktop";
    for (const btn of bar.querySelectorAll<HTMLButtonElement>(
      "[data-vibe-viewport]",
    )) {
      btn.setAttribute("aria-pressed", String(btn === vpBtn));
    }
    if (mode === "mobile") {
      previewEl.style.maxWidth = "390px";
      previewEl.style.marginInline = "auto";
    } else if (mode === "tablet") {
      previewEl.style.maxWidth = "768px";
      previewEl.style.marginInline = "auto";
    } else {
      previewEl.style.removeProperty("max-width");
      previewEl.style.removeProperty("margin-inline");
    }
  });

  syncUiState();

  return {
    applyRemoteSettings(settings: Record<string, string>) {
      if (!("theme_tokens" in settings)) return;
      const incoming = parseSiteThemeTokens(settings.theme_tokens);
      if (JSON.stringify(incoming) === JSON.stringify(currentTokens)) return;
      currentTokens = incoming;
      applyThemeVars(previewEl, currentTokens);
      syncUiState();
    },
  };
}
