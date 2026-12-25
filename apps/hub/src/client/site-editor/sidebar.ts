import { bindDomainSwitcher } from "@harrhy/ui/client";
import { isMobileViewport } from "./helpers.ts";

export function initSiteEditorSidebar(): void {
  // Secret Site Switcher popover menu
  const siteTrigger = document.getElementById("cms-site-trigger");
  const siteMenu = document.getElementById("cms-site-menu");
  if (siteTrigger && siteMenu) {
    const setSiteMenuOpen = (open: boolean) => {
      siteMenu.hidden = !open;
      siteTrigger.setAttribute("aria-expanded", String(open));
    };
    siteTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      setSiteMenuOpen(Boolean(siteMenu.hidden));
    });
    document.addEventListener("click", (e) => {
      if (
        !siteMenu.hidden &&
        !siteMenu.contains(e.target as Node) &&
        e.target !== siteTrigger
      ) {
        setSiteMenuOpen(false);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !siteMenu.hidden) {
        setSiteMenuOpen(false);
        siteTrigger.focus();
      }
    });
  }

  bindDomainSwitcher(document);

  // Instant filter over SSR nested folder tree
  const filterInput = document.getElementById(
    "tree-filter",
  ) as HTMLInputElement | null;
  const treeNav = document.getElementById("cms-file-tree");
  if (filterInput && treeNav) {
    const fileLinks = Array.from(
      treeNav.querySelectorAll<HTMLAnchorElement>("[data-tree-file]"),
    );
    const folders = Array.from(
      treeNav.querySelectorAll<HTMLDetailsElement>("[data-tree-folder]"),
    );
    const initialOpen = new Map<HTMLDetailsElement, boolean>(
      folders.map((d) => [d, d.open]),
    );

    filterInput.addEventListener("input", () => {
      const q = filterInput.value.trim().toLowerCase();
      if (!q) {
        for (const link of fileLinks) link.hidden = false;
        for (const folder of folders) {
          folder.hidden = false;
          folder.open = initialOpen.get(folder) ?? false;
        }
        return;
      }

      for (const link of fileLinks) {
        const hay = link.dataset.treeSearch ?? "";
        link.hidden = !hay.includes(q);
      }

      for (const folder of [...folders].toReversed()) {
        const hasVisible = folder.querySelector(
          "[data-tree-file]:not([hidden])",
        );
        folder.hidden = !hasVisible;
        folder.open = Boolean(hasVisible);
      }
    });
  }

  // Inline "+ New file" toggle
  const newToggle = document.getElementById("tree-new-toggle");
  const newForm = document.getElementById("tree-new-form");
  const newInput = document.getElementById(
    "tree-new-input",
  ) as HTMLInputElement | null;
  newToggle?.addEventListener("click", () => {
    if (!newForm) return;
    newForm.hidden = !newForm.hidden;
    if (!newForm.hidden) {
      newInput?.focus();
    }
  });

  // Sidebar toggle (desktop collapse + mobile drawer)
  const workspaceGrid = document.querySelector<HTMLElement>(
    "[data-workspace-grid]",
  );
  const sidebarToggle = document.getElementById("cms-sidebar-toggle");
  const sidebarEl = document.getElementById("cms-sidebar");
  const sidebarBackdrop = document.getElementById("cms-sidebar-backdrop");
  const setMobileSidebarOpen = (open: boolean) => {
    if (!sidebarEl || !sidebarBackdrop) return;
    sidebarEl.dataset.open = String(open);
    sidebarBackdrop.dataset.open = String(open);
    sidebarToggle?.setAttribute("aria-expanded", String(open));
  };
  const setDesktopSidebarCollapsed = (collapsed: boolean) => {
    if (!workspaceGrid) return;
    workspaceGrid.dataset.sidebarCollapsed = String(collapsed);
    sidebarToggle?.setAttribute("aria-expanded", String(!collapsed));
    try {
      sessionStorage.setItem("teacms:sidebar-collapsed", String(collapsed));
    } catch {
      // Ignore
    }
  };
  if (workspaceGrid && !isMobileViewport()) {
    try {
      const savedCollapsed =
        sessionStorage.getItem("teacms:sidebar-collapsed") === "true";
      setDesktopSidebarCollapsed(savedCollapsed);
    } catch {
      // Ignore
    }
  } else if (isMobileViewport()) {
    sidebarToggle?.setAttribute("aria-expanded", "false");
  }
  sidebarToggle?.addEventListener("click", () => {
    if (isMobileViewport()) {
      setMobileSidebarOpen(sidebarEl?.dataset.open !== "true");
      return;
    }
    const collapsed = workspaceGrid?.dataset.sidebarCollapsed === "true";
    setDesktopSidebarCollapsed(!collapsed);
  });
  sidebarBackdrop?.addEventListener("click", () => setMobileSidebarOpen(false));
}
