import { hoistStylesAndMorphChildren } from "./helpers.ts";

export function initPluginFrames(): void {
  // Progressive Frame navigation & in-place form actions for TeaCMS plugin panes.
  // Full-slot interactive plugins (like Ref JSON Canvas) manage their own client runtime.
  const pluginFrame = document.getElementById("cms-plugin-frame");
  if (!pluginFrame || pluginFrame.dataset.pluginSlot === "full") return;

  const loadPluginFrame = async (href: string, pushHistory: boolean) => {
    const u = new URL(href, window.location.origin);
    const frameUrl = new URL(u.toString());
    frameUrl.searchParams.set("frame", "1");
    const res = await fetch(frameUrl.toString(), {
      headers: { "X-Remix-Frame": "cms-main" },
    });
    if (!res.ok) {
      window.location.href = href;
      return;
    }
    hoistStylesAndMorphChildren(pluginFrame, await res.text());
    if (pushHistory) {
      window.history.pushState(
        { pluginFrame: true },
        "",
        u.pathname + u.search,
      );
    }
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      "a[data-cms-frame-link]",
    )) {
      const linkPath = new URL(link.href, window.location.origin).pathname;
      if (linkPath === u.pathname) {
        link.setAttribute("aria-current", "page");
        const crumb = document.getElementById("cms-plugin-crumb");
        if (crumb) {
          crumb.textContent = (link.textContent ?? "")
            .replace(/\s*\(\d+\)\s*$/, "")
            .trim()
            .toLowerCase();
        }
      } else {
        link.removeAttribute("aria-current");
      }
    }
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
    void loadPluginFrame(link.href, true);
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
