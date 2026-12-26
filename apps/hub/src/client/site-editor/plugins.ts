import { hoistStylesAndMorphChildren } from "./helpers.ts";

export const PLUGIN_NAV_EVENT = "teacms:plugin-nav";

export interface PluginNavDetail {
  pathname: string;
  pluginKey?: string;
}

export function initPluginFrames(): void {
  const pluginFrame = document.getElementById("cms-plugin-frame");
  if (!pluginFrame || pluginFrame.dataset.pluginSlot === "full") return;

  const loadPluginFrame = async (
    href: string,
    pushHistory: boolean,
    pluginKeyHint?: string,
  ) => {
    const u = new URL(href, window.location.origin);
    const frameUrl = new URL(u.toString());
    frameUrl.searchParams.set("frame", "1");
    const res = await fetch(frameUrl.toString(), {
      headers: { "X-Remix-Frame": "cms-main" },
    });
    const text = res.ok ? await res.text() : "";
    if (!res.ok || text.includes('id="ref-app-root"')) {
      window.location.href = href;
      return;
    }
    hoistStylesAndMorphChildren(pluginFrame, text);
    if (pushHistory) {
      window.history.pushState(
        { pluginFrame: true },
        "",
        u.pathname + u.search,
      );
    }
    const segs = u.pathname.split("/").filter(Boolean);
    const pluginsIdx = segs.indexOf("plugins");
    const derivedKey =
      pluginKeyHint ??
      (pluginsIdx >= 0 && segs[pluginsIdx + 1] && segs[pluginsIdx + 2]
        ? `${segs[pluginsIdx + 1]}:${segs[pluginsIdx + 2]}`
        : undefined);
    const crumb = document.getElementById("cms-plugin-crumb");
    if (crumb && derivedKey) {
      const activeLink = document.querySelector<HTMLAnchorElement>(
        `a[data-plugin-key="${CSS.escape(derivedKey)}"]`,
      );
      if (activeLink) {
        crumb.textContent = (activeLink.textContent ?? "")
          .replace(/\s*\(\d+\)\s*$/, "")
          .trim()
          .toLowerCase();
      }
    }
    window.dispatchEvent(
      new CustomEvent<PluginNavDetail>(PLUGIN_NAV_EVENT, {
        detail: { pathname: u.pathname, pluginKey: derivedKey },
      }),
    );
  };

  document.addEventListener("click", (e) => {
    const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
      "a[data-cms-frame-link]",
    );
    if (
      !link ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      e.button !== 0
    ) {
      return;
    }
    e.preventDefault();
    void loadPluginFrame(link.href, true, link.dataset.pluginKey);
  });

  pluginFrame.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement | null;
    if (!form || form.method.toLowerCase() !== "post") return;
    e.preventDefault();
    const submitter = (e as SubmitEvent).submitter as
      | HTMLButtonElement
      | HTMLInputElement
      | null;
    const fd = new FormData(form);
    if (submitter?.name) {
      fd.set(submitter.name, submitter.value);
    }
    void fetch(form.action || window.location.href, {
      method: "POST",
      body: fd,
    }).then(() => loadPluginFrame(window.location.href, false));
  });

  window.addEventListener("popstate", () => {
    if (window.location.pathname.includes("/plugins/")) {
      void loadPluginFrame(window.location.href, false);
    } else {
      window.location.reload();
    }
  });
}
