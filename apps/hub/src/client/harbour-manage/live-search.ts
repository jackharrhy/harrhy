import { navigate } from "remix/component";

let isLiveSearchNav = false;
let liveSearchTimer: number | null = null;

export function isLiveSearchNavigating(): boolean {
  return isLiveSearchNav;
}

export function bindLiveSearch(): void {
  document.addEventListener("input", (event) => {
    const target = event.target;
    if (
      !(target instanceof HTMLInputElement) ||
      !target.hasAttribute("data-harbour-live-search") ||
      !target.form
    ) {
      return;
    }
    const form = target.form;
    if (liveSearchTimer !== null) {
      window.clearTimeout(liveSearchTimer);
    }
    liveSearchTimer = window.setTimeout(() => {
      liveSearchTimer = null;
      const action = form.getAttribute("action") || window.location.pathname;
      const url = new URL(action, window.location.origin);
      const fd = new FormData(form);
      for (const [k, v] of fd.entries()) {
        const s = String(v).trim();
        if (s) url.searchParams.set(k, s);
      }
      const nextHref = `${url.pathname}${url.search}`;
      const currentHref = `${window.location.pathname}${window.location.search}`;
      if (nextHref === currentHref) return;
      const selStart = target.selectionStart;
      const selEnd = target.selectionEnd;
      const latestVal = target.value;
      isLiveSearchNav = true;
      void Promise.resolve(navigate(nextHref))
        .catch(() => {})
        .finally(() => {
          isLiveSearchNav = false;
          const fresh = document.querySelector<HTMLInputElement>(
            "input[data-harbour-live-search]",
          );
          if (fresh) {
            fresh.focus({ preventScroll: true });
            if (fresh.value !== latestVal) {
              fresh.value = latestVal;
            }
            if (selStart !== null && selEnd !== null) {
              try {
                fresh.setSelectionRange(selStart, selEnd);
              } catch {
                // Ignore if input type does not support selection range
              }
            }
          }
        });
    }, 220);
  });
}
