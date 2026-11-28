import {
  getAuthoredSurface,
  type FourmSurfacePayload,
  type RefSurfacePayload,
  type SlidesSurfacePayload,
  type SurfaceId,
} from "../shared/surfaces.ts";
import type { SurfacesClientState } from "./surfaces-layer.ts";

function safeHref(raw: string): string | null {
  const parsed = URL.parse(raw);
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return null;
  return parsed.href;
}

function makeSafeLink(label: string, href: string): HTMLElement {
  const safe = safeHref(href);
  if (!safe) {
    const span = document.createElement("span");
    span.textContent = label;
    return span;
  }
  const a = document.createElement("a");
  a.href = safe;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = label;
  return a;
}

export interface SurfaceHud {
  isOpen(): boolean;
  open(surfaceId: SurfaceId, state?: SurfacesClientState): Promise<void>;
  close(): void;
}

export function createSurfaceHud(
  root: HTMLElement,
  signal: AbortSignal,
  options?: {
    onRefresh?: () => Promise<SurfacesClientState | undefined>;
  },
): SurfaceHud {
  const drawer = root.querySelector<HTMLElement>("#surface-drawer");
  const closeBtn = root.querySelector<HTMLButtonElement>("#surface-close");
  const refreshBtn = root.querySelector<HTMLButtonElement>("#surface-refresh");
  const titleEl = root.querySelector<HTMLElement>("#surface-title");
  const statusEl = root.querySelector<HTMLElement>("#surface-status");
  const bodyEl = root.querySelector<HTMLElement>("#surface-body");

  if (!drawer || !closeBtn || !refreshBtn || !titleEl || !statusEl || !bodyEl) {
    return {
      isOpen: () => false,
      async open() {},
      close() {},
    };
  }

  let activeSurface: SurfaceId | null = null;
  let lastState: SurfacesClientState = {
    fourm: null,
    ref: null,
    slides: null,
  };

  function close() {
    activeSurface = null;
    drawer!.hidden = true;
    bodyEl!.textContent = "";
  }

  function renderFourm(surfaceId: SurfaceId, data: FourmSurfacePayload | null) {
    bodyEl!.textContent = "";
    if (!data || !data.ok) {
      statusEl!.textContent = !data
        ? "Loading…"
        : data.status === "unconfigured"
          ? "Unconfigured (set HARRHY_WORLD_4ORM_ORIGIN)"
          : "Offline";
      const p = document.createElement("p");
      p.textContent =
        data?.status === "unconfigured"
          ? "Connect a 4orm instance via HARRHY_WORLD_4ORM_ORIGIN to browse live member cards, forum threads, and pages."
          : "4orm could not be reached right now.";
      bodyEl!.append(p);
      return;
    }

    statusEl!.textContent = `Live · ${data.origin ?? ""}`;
    const navRow = document.createElement("div");
    navRow.className = "surface-links";
    if (data.origin) {
      navRow.append(
        makeSafeLink("4orm Home", `${data.origin}/`),
        makeSafeLink("Forum", `${data.origin}/forum`),
      );
    }
    bodyEl!.append(navRow);

    const list = document.createElement("ul");
    list.className = "surface-list";

    if (surfaceId === "4orm-cards") {
      for (const card of data.cards) {
        const li = document.createElement("li");
        li.className = "surface-item";
        const link = makeSafeLink(
          `@${card.username}${card.headline ? ` — ${card.headline}` : ""}`,
          card.profileUrl,
        );
        const excerpt = document.createElement("p");
        excerpt.textContent = card.excerpt;
        li.append(link, excerpt);
        list.append(li);
      }
    } else if (surfaceId === "4orm-forum") {
      for (const thread of data.threads) {
        const li = document.createElement("li");
        li.className = "surface-item";
        const link = makeSafeLink(
          `${thread.isPinned ? "[Pinned] " : ""}${thread.title}`,
          thread.url,
        );
        const meta = document.createElement("p");
        meta.textContent = `@${thread.authorUsername} · ${thread.replyCount} replies`;
        li.append(link, meta);
        list.append(li);
      }
    } else {
      for (const page of data.pages) {
        const li = document.createElement("li");
        li.className = "surface-item";
        const link = makeSafeLink(
          `${page.title} (/u/${page.username}/page/${page.slug})`,
          page.url,
        );
        li.append(link);
        list.append(li);
      }
      if (surfaceId === "4orm-kiosk" && data.cards.length) {
        for (const card of data.cards.slice(0, 4)) {
          const li = document.createElement("li");
          li.className = "surface-item";
          const link = makeSafeLink(`@${card.username}`, card.profileUrl);
          const excerpt = document.createElement("p");
          excerpt.textContent = card.headline || card.excerpt;
          li.append(link, excerpt);
          list.append(li);
        }
      }
    }

    if (!list.childElementCount) {
      const empty = document.createElement("p");
      empty.textContent = "No public entries found.";
      bodyEl!.append(empty);
      return;
    }
    bodyEl!.append(list);
  }

  function renderRef(data: RefSurfacePayload | null) {
    bodyEl!.textContent = "";
    if (!data || !data.ok) {
      statusEl!.textContent = !data
        ? "Loading…"
        : data.status === "unconfigured"
          ? "Unconfigured (set HARRHY_WORLD_REF_ORIGIN)"
          : data.status === "unauthorized"
            ? "Unauthorized (configure HARRHY_WORLD_REF_TOKEN)"
            : "Offline";
      const p = document.createElement("p");
      p.textContent =
        data?.status === "unauthorized"
          ? "The configured Ref board requires a bearer token on the server."
          : "No live Ref board snapshot available.";
      bodyEl!.append(p);
      return;
    }

    statusEl!.textContent = `Board ${data.boardId} · seq ${data.sequence} · ${data.items.length} items`;
    const grid = document.createElement("div");
    grid.className = "surface-ref-grid";
    for (const item of data.items) {
      const card = document.createElement("div");
      card.className = "surface-ref-card";
      const img = document.createElement("img");
      img.src = item.mediaUrl;
      img.alt = item.filename;
      img.loading = "lazy";
      const label = document.createElement("span");
      label.textContent = item.filename;
      card.append(img, label);
      if (item.link) {
        card.append(
          makeSafeLink(
            item.link.title || item.link.siteName || "Link",
            item.link.url,
          ),
        );
      }
      grid.append(card);
    }
    bodyEl!.append(grid);
  }

  function renderSlides(data: SlidesSurfacePayload | null) {
    bodyEl!.textContent = "";
    if (!data || !data.ok) {
      statusEl!.textContent = !data
        ? "Loading…"
        : data.status === "unconfigured"
          ? "Unconfigured (set HARRHY_WORLD_SLIDES_ORIGIN)"
          : "Offline";
      const p = document.createElement("p");
      p.textContent = "No live Slides deck available.";
      bodyEl!.append(p);
      return;
    }

    const activeIdx = data.position?.position ?? 0;
    const activeSlide = data.slides[activeIdx] ?? data.slides[0];
    statusEl!.textContent = `Deck ${data.position?.scope ?? "default"} · Slide ${activeIdx + 1}/${Math.max(1, data.slides.length)}`;

    if (activeSlide) {
      const hero = document.createElement("div");
      hero.className = "surface-slide-hero";
      const h3 = document.createElement("h3");
      h3.textContent = activeSlide.title;
      hero.append(h3);
      if (activeSlide.body) {
        const p = document.createElement("p");
        p.textContent = activeSlide.body;
        hero.append(p);
      }
      if (activeSlide.mediaUrl) {
        if (activeSlide.kind === "video") {
          const video = document.createElement("video");
          video.src = activeSlide.mediaUrl;
          video.controls = true;
          video.muted = true;
          video.playsInline = true;
          video.preload = "metadata";
          hero.append(video);
        } else {
          const img = document.createElement("img");
          img.src = activeSlide.mediaUrl;
          img.alt = activeSlide.title;
          hero.append(img);
        }
      }
      bodyEl!.append(hero);
    }

    const list = document.createElement("ol");
    list.className = "surface-list";
    data.slides.forEach((slide, idx) => {
      const li = document.createElement("li");
      li.textContent = idx === activeIdx ? `▶ ${slide.title}` : slide.title;
      list.append(li);
    });
    bodyEl!.append(list);
  }

  async function ensureFetched(surfaceId: SurfaceId) {
    const def = getAuthoredSurface(surfaceId);
    if (!def) return;
    const endpoint =
      def.kind === "ref"
        ? "/surfaces/ref"
        : def.kind === "slides"
          ? "/surfaces/slides"
          : "/surfaces/4orm";
    try {
      const res = await fetch(endpoint, { signal, cache: "no-store" });
      if (!res.ok || signal.aborted) return;
      const json = await res.json();
      if (def.kind === "ref") lastState.ref = json as RefSurfacePayload;
      else if (def.kind === "slides")
        lastState.slides = json as SlidesSurfacePayload;
      else lastState.fourm = json as FourmSurfacePayload;
      if (activeSurface === surfaceId) renderCurrent();
    } catch {
      // Offline / aborted.
    }
  }

  function renderCurrent() {
    if (!activeSurface) return;
    const def = getAuthoredSurface(activeSurface);
    if (!def) return;
    titleEl!.textContent = def.title;
    if (def.kind === "ref") renderRef(lastState.ref);
    else if (def.kind === "slides") renderSlides(lastState.slides);
    else renderFourm(activeSurface, lastState.fourm);
  }

  closeBtn.addEventListener("click", close, { signal });
  refreshBtn.addEventListener(
    "click",
    () => {
      if (!activeSurface) return;
      if (options?.onRefresh) {
        void options.onRefresh().then((next) => {
          if (next) lastState = next;
          renderCurrent();
        });
      } else {
        void ensureFetched(activeSurface);
      }
    },
    { signal },
  );
  signal.addEventListener("abort", close, { once: true });

  return {
    isOpen: () => activeSurface !== null && !drawer.hidden,
    async open(surfaceId, state) {
      const def = getAuthoredSurface(surfaceId);
      if (!def) return;
      if (state) lastState = state;
      activeSurface = surfaceId;
      drawer.hidden = false;
      renderCurrent();
      const missing =
        (def.kind === "ref" && !lastState.ref) ||
        (def.kind === "slides" && !lastState.slides) ||
        (def.kind.startsWith("4orm") && !lastState.fourm);
      if (missing) await ensureFetched(surfaceId);
    },
    close,
  };
}
