import {
  defaultResolveFrame,
  navigate,
  run,
  type NavigationEvent,
} from "remix/component";
import { isLiveSearchNavigating } from "./live-search.ts";

function clearHeroTransitionHints(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-vt-thumb]")) {
    if (el.style.viewTransitionName === "studio-record-hero") {
      el.style.viewTransitionName = "";
    }
  }
}

export function initStudioNavigation(): void {
  // Delegated interactions that survive Remix 3 client-side frame updates
  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Mobile sidebar toggle
    const sidebarToggle = target.closest("#studio-sidebar-toggle");
    if (sidebarToggle) {
      const sidebar = document.querySelector<HTMLElement>("aside");
      const backdrop = document.getElementById("studio-sidebar-backdrop");
      if (sidebar && backdrop) {
        const next = sidebar.dataset.open === "true" ? "false" : "true";
        sidebar.dataset.open = next;
        backdrop.dataset.open = next;
      }
      return;
    }

    if (target.id === "studio-sidebar-backdrop") {
      const sidebar = document.querySelector<HTMLElement>("aside");
      if (sidebar) sidebar.dataset.open = "false";
      (target as HTMLElement).dataset.open = "false";
      return;
    }

    // In-pane dialog backdrop click -> client-side navigate to closeHref
    if (target.hasAttribute("data-studio-dialog-backdrop")) {
      const closeHref = target.getAttribute("data-studio-dialog-backdrop");
      if (closeHref) void navigate(closeHref);
      return;
    }

    // View transition hero hint on clicked Edit links
    const heroLink = target.closest("a[data-vt-hero]");
    if (heroLink) {
      const row = heroLink.closest("[data-vt-row]");
      const thumb = row?.querySelector<HTMLElement>("[data-vt-thumb]");
      if (thumb) thumb.style.viewTransitionName = "studio-record-hero";
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const backdrop = document.querySelector("[data-studio-dialog-backdrop]");
    const closeHref = backdrop?.getAttribute("data-studio-dialog-backdrop");
    if (closeHref) void navigate(closeHref);
  });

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

export function startManageRemixRuntime(): void {
  // Start Remix 3.4 client runtime with canonical View Transition frame commits
  run({
    async loadModule(moduleUrl, exportName) {
      const mod = (await import(/* @vite-ignore */ moduleUrl)) as Record<
        string,
        unknown
      >;
      const exported = mod[exportName];
      if (typeof exported !== "function") {
        throw new Error(`Unknown export ${exportName} in ${moduleUrl}`);
      }
      return exported as Parameters<typeof run>[0] extends {
        loadModule: (...args: never[]) => Promise<infer R>;
      }
        ? R
        : never;
    },
    resolveFrame(src, options) {
      const navigationType = options?.navigationType;
      const animate =
        !isLiveSearchNavigating() &&
        !options?.target &&
        navigationType !== undefined &&
        navigationType !== "reload";

      return defaultResolveFrame(src, options, {
        async commit(commitFrame, { signal }) {
          if (
            !animate ||
            typeof document.startViewTransition !== "function" ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
            signal.aborted
          ) {
            try {
              return await commitFrame();
            } finally {
              clearHeroTransitionHints();
            }
          }

          const viewTransition = document.startViewTransition(commitFrame);
          const skip = () => viewTransition.skipTransition();
          signal.addEventListener("abort", skip, { once: true });
          void viewTransition.ready.catch(() => {});

          try {
            await viewTransition.finished;
          } finally {
            signal.removeEventListener("abort", skip);
            clearHeroTransitionHints();
          }
        },
      });
    },
  });
}
