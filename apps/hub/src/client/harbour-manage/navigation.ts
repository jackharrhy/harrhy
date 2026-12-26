import { createIslandRuntime, type IslandModuleMap } from "@harrhy/ui/client";
import type { AppRuntime, NavigationEvent } from "remix/component";
import { isLiveSearchNavigating } from "./live-search.ts";

export function initStudioNavigation(): void {
  // Contextual pending UI for Remix 3.3+ frame navigations & form submissions
  // (Remix 3.4 preserves disabled submit button name/value automatically)
  window.addEventListener(
    "rmx:navigation",
    (rawEvent) => {
      const event = rawEvent as NavigationEvent;
      const el = event.element;
      if (!(el instanceof HTMLElement)) return;
      el.dataset.rmxPending = "true";
      const submitBtn =
        el instanceof HTMLButtonElement && el.type === "submit"
          ? el
          : el instanceof HTMLFormElement
            ? el.querySelector<HTMLButtonElement>('button[type="submit"]')
            : null;
      const prevDisabled = submitBtn?.disabled ?? false;
      if (submitBtn) submitBtn.disabled = true;

      void event.finished
        .catch(() => {})
        .finally(() => {
          delete el.dataset.rmxPending;
          if (submitBtn) submitBtn.disabled = prevDisabled;
        });
    },
    { capture: true },
  );
}

export function startManageRemixRuntime(
  clientModules: IslandModuleMap = {},
): AppRuntime {
  return createIslandRuntime({
    modules: clientModules,
    viewTransitions(options) {
      const navigationType = options?.navigationType;
      return (
        !isLiveSearchNavigating() &&
        !options?.target &&
        navigationType !== undefined &&
        navigationType !== "reload"
      );
    },
  });
}
