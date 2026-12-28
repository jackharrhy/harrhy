const navGroups = Array.from(
  document.querySelectorAll<HTMLDetailsElement>("details[data-nav-domain]"),
);
const navLinks = Array.from(
  document.querySelectorAll<HTMLAnchorElement>(
    'nav[data-api-nav] a[href^="#"]',
  ),
);

function setActiveDomain(domainId: string | null): void {
  if (!domainId) return;
  for (const details of navGroups) {
    details.open = details.getAttribute("data-nav-domain") === domainId;
  }
}

function setActiveLink(id: string): void {
  for (const link of navLinks) {
    link.setAttribute(
      "data-active",
      link.getAttribute("href") === `#${id}` ? "true" : "false",
    );
  }
}

function syncForHash(hash: string): void {
  if (!hash || hash.length < 2) return;
  const id = hash.slice(1);
  const el = document.getElementById(id);
  if (!el) return;
  const domain = el.closest("[data-domain-section]");
  if (domain) setActiveDomain(domain.getAttribute("data-domain-section"));
  setActiveLink(id);
}

syncForHash(location.hash);
window.addEventListener("hashchange", () => syncForHash(location.hash));

if ("IntersectionObserver" in window) {
  const sections = Array.from(
    document.querySelectorAll<HTMLElement>("[data-domain-section]"),
  );
  const domainObserver = new IntersectionObserver(
    (entries) => {
      let best: IntersectionObserverEntry | null = null;
      for (const entry of entries) {
        if (
          entry.isIntersecting &&
          (!best || entry.boundingClientRect.top < best.boundingClientRect.top)
        ) {
          best = entry;
        }
      }
      if (best) {
        setActiveDomain(best.target.getAttribute("data-domain-section"));
      }
    },
    { rootMargin: "-15% 0px -70% 0px", threshold: 0 },
  );
  for (const section of sections) domainObserver.observe(section);

  const endpoints = Array.from(
    document.querySelectorAll<HTMLElement>("[data-endpoint-id]"),
  );
  const endpointObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const id = entry.target.getAttribute("data-endpoint-id");
          if (id) setActiveLink(id);
          break;
        }
      }
    },
    { rootMargin: "-12% 0px -75% 0px", threshold: 0 },
  );
  for (const ep of endpoints) endpointObserver.observe(ep);
}

const dialog = document.getElementById("api-notify-dialog");

document.addEventListener("click", (ev) => {
  if (!(ev.target instanceof Element)) return;

  const copyBtn = ev.target.closest<HTMLButtonElement>(
    "button[data-copy-prompt]",
  );
  if (copyBtn) {
    const prompt = copyBtn.getAttribute("data-copy-prompt");
    if (!prompt) return;
    const prevLabel = copyBtn.dataset.origLabel || copyBtn.textContent || "";
    copyBtn.dataset.origLabel = prevLabel;
    void navigator.clipboard
      ?.writeText(prompt)
      .then(() => {
        copyBtn.textContent = "copied";
        copyBtn.setAttribute("data-copied", "true");
        window.setTimeout(() => {
          copyBtn.textContent = prevLabel;
          copyBtn.removeAttribute("data-copied");
        }, 1600);
      })
      .catch(() => {
        copyBtn.textContent = "copy failed";
        window.setTimeout(() => {
          copyBtn.textContent = prevLabel;
        }, 1600);
      });
    return;
  }

  const btn = ev.target.closest<HTMLButtonElement>(
    "button[data-notify-domain]",
  );
  if (!btn || !(dialog instanceof HTMLDialogElement)) return;
  const domain = btn.getAttribute("data-notify-domain") || "";
  const title = btn.getAttribute("data-notify-title") || domain;
  const domainInput = dialog.querySelector('input[name="domain"]');
  const heading = dialog.querySelector("[data-dialog-title]");
  const status = dialog.querySelector("[data-status]");
  if (domainInput instanceof HTMLInputElement) domainInput.value = domain;
  if (heading) heading.textContent = `using ${title.toLowerCase()}?`;
  if (status) status.textContent = "";
  dialog.showModal();
});

if (dialog instanceof HTMLDialogElement) {
  const cancel = dialog.querySelector("[data-cancel]");
  cancel?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (ev) => {
    if (ev.target === dialog) dialog.close();
  });

  const form = dialog.querySelector("form");
  if (form instanceof HTMLFormElement) {
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const status = dialog.querySelector("[data-status]");
      const submit = form.querySelector('button[type="submit"]');
      if (submit instanceof HTMLButtonElement) submit.disabled = true;
      if (status) status.textContent = "sending…";
      try {
        const data = Object.fromEntries(new FormData(form).entries());
        const res = await fetch(form.getAttribute("action") || "/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const body = (await res.json().catch(() => ({}))) as {
          status?: string;
          error?: string | { message?: string };
        };
        if (!res.ok) {
          const msg =
            typeof body.error === "string"
              ? body.error
              : body.error?.message || "could not save subscription.";
          if (status) status.textContent = msg;
        } else if (body.status === "confirmed") {
          if (status) status.textContent = "you're already on this list.";
        } else {
          if (status) status.textContent = "check your email to confirm.";
          form.reset();
        }
      } catch {
        if (status) status.textContent = "network error, try again.";
      } finally {
        if (submit instanceof HTMLButtonElement) submit.disabled = false;
      }
    });
  }
}
