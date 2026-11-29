import * as THREE from "three/webgpu";
import {
  CSS3DObject,
  CSS3DRenderer,
} from "three/addons/renderers/CSS3DRenderer.js";
import type { SharedSurfaceState } from "../shared/protocol.ts";
import { HALL_SURFACES, type HallSurfaceId } from "../shared/surfaces.ts";
import type { SurfacesClientState } from "./surfaces-layer.ts";
import type { JukeboxDisplayState } from "./radio/radio-hud.ts";
import type { JukeboxAction } from "./pool-overlay.ts";
import type { ScreenFocus } from "./bsp-render.ts";

export interface Css3DSurfaceCallbacks {
  onSurfaceSelect: (surfaceId: HallSurfaceId, index: number) => void;
  onJukeboxAction: (action: NonNullable<JukeboxAction>) => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createCss3DSurfacesLayer(
  canvas: HTMLCanvasElement,
  callbacks: Css3DSurfaceCallbacks,
) {
  const renderer = new CSS3DRenderer();
  renderer.domElement.className = "world-css3d-layer";
  renderer.domElement.setAttribute("aria-hidden", "true");
  canvas.after(renderer.domElement);

  const scene = new THREE.Scene();
  const surfaceEls = new Map<HallSurfaceId, HTMLElement>();

  for (const def of HALL_SURFACES) {
    const isWide = def.size.width > def.size.height;
    const pxW = isWide ? 720 : 420;
    const pxH = Math.round((def.size.height / def.size.width) * pxW);

    const card = el("section", "world-diegetic-surface");
    card.dataset.surfaceId = def.id;
    card.style.width = `${pxW}px`;
    card.style.height = `${pxH}px`;

    const obj = new CSS3DObject(card);
    const normalX = Math.sin(def.yaw);
    const normalZ = Math.cos(def.yaw);
    obj.position.set(
      def.pos.x + normalX * 0.04,
      def.pos.y,
      def.pos.z + normalZ * 0.04,
    );
    obj.rotation.y = def.yaw;
    obj.scale.set(def.size.width / pxW, def.size.height / pxH, 1);
    scene.add(obj);
    surfaceEls.set(def.id, card);
  }

  // Diegetic Radio console mounted right on the west-wall jukebox face
  const jukeboxEl = el(
    "section",
    "world-diegetic-surface world-diegetic-radio",
  );
  jukeboxEl.style.width = "360px";
  jukeboxEl.style.height = "460px";
  const jukeObj = new CSS3DObject(jukeboxEl);
  jukeObj.position.set(-6.51, 1.04, -1.6);
  jukeObj.rotation.y = Math.PI / 2;
  jukeObj.scale.set(0.72 / 360, 0.92 / 460, 1);
  scene.add(jukeObj);

  let lastSurfaceHash = "";
  let lastJukeHash = "";
  let currentFocus: ScreenFocus | undefined;

  function renderFourm(
    root: HTMLElement,
    id: "4orm-cards" | "4orm-forum" | "4orm-pages",
    data: SurfacesClientState["fourm"],
    shared: SharedSurfaceState,
  ) {
    root.textContent = "";
    const header = el("header", "diegetic-head");
    header.append(
      el(
        "span",
        "diegetic-title",
        id === "4orm-cards" ? "4orm" : id === "4orm-forum" ? "Forum" : "Places",
      ),
    );
    root.append(header);

    const body = el("div", "diegetic-body");
    if (!data?.ok) {
      body.append(el("p", "diegetic-muted", "Offline"));
      root.append(body);
      return;
    }

    const list =
      id === "4orm-cards"
        ? data.cards
        : id === "4orm-forum"
          ? data.threads
          : data.pages;
    if (!list.length) {
      body.append(el("p", "diegetic-muted", "Empty"));
      root.append(body);
      return;
    }
    const sel = ((shared[id] % list.length) + list.length) % list.length;

    let openUrl: string | null = null;
    if (id === "4orm-cards") {
      const card = data.cards[sel]!;
      openUrl = card.profileUrl;
      const feat = el("article", "diegetic-feature");
      feat.style.borderLeftColor = card.accentColor || "var(--hui-accent)";
      feat.append(
        el("strong", undefined, `@${card.username}`),
        el("p", undefined, card.headline || card.excerpt),
      );
      if (card.excerpt && card.excerpt !== card.headline) {
        feat.append(el("p", "diegetic-muted", card.excerpt));
      }
      body.append(feat);

      const ul = el("div", "diegetic-list");
      data.cards.slice(0, 5).forEach((c, idx) => {
        const btn = el(
          "button",
          idx === sel ? "diegetic-row is-active" : "diegetic-row",
          `@${c.username} · ${c.headline || "Card"}`,
        );
        btn.type = "button";
        btn.addEventListener("click", () => callbacks.onSurfaceSelect(id, idx));
        ul.append(btn);
      });
      body.append(ul);
    } else if (id === "4orm-forum") {
      const thread = data.threads[sel]!;
      openUrl = thread.url;
      const feat = el("article", "diegetic-feature");
      feat.append(
        el("strong", undefined, thread.title),
        el(
          "p",
          "diegetic-muted",
          `@${thread.authorUsername} · ${thread.replyCount} replies`,
        ),
      );
      const post = data.recentPosts.find((p) => p.threadId === thread.id);
      if (post) feat.append(el("p", undefined, post.excerpt));
      body.append(feat);

      const ul = el("div", "diegetic-list");
      data.threads.slice(0, 5).forEach((t, idx) => {
        const btn = el(
          "button",
          idx === sel ? "diegetic-row is-active" : "diegetic-row",
          t.title,
        );
        btn.type = "button";
        btn.addEventListener("click", () => callbacks.onSurfaceSelect(id, idx));
        ul.append(btn);
      });
      body.append(ul);
    } else {
      const page = data.pages[sel]!;
      openUrl = page.url;
      const feat = el("article", "diegetic-feature");
      feat.append(
        el("strong", undefined, page.title),
        el("p", "diegetic-muted", `/u/${page.username}/page/${page.slug}`),
      );
      body.append(feat);

      const ul = el("div", "diegetic-list");
      data.pages.slice(0, 5).forEach((p, idx) => {
        const btn = el(
          "button",
          idx === sel ? "diegetic-row is-active" : "diegetic-row",
          p.title,
        );
        btn.type = "button";
        btn.addEventListener("click", () => callbacks.onSurfaceSelect(id, idx));
        ul.append(btn);
      });
      body.append(ul);
    }
    root.append(body);

    const foot = el("footer", "diegetic-foot");
    const prevBtn = el("button", "diegetic-btn", "‹");
    prevBtn.type = "button";
    prevBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect(id, (sel - 1 + list.length) % list.length),
    );
    const nextBtn = el("button", "diegetic-btn", "›");
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect(id, (sel + 1) % list.length),
    );
    foot.append(prevBtn, nextBtn);
    if (openUrl) {
      const link = el("a", "diegetic-btn diegetic-link", "Open ↗");
      link.href = openUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      foot.append(link);
    }
    root.append(foot);
  }

  function renderRef(
    root: HTMLElement,
    data: SurfacesClientState["ref"],
    shared: SharedSurfaceState,
  ) {
    root.textContent = "";
    const header = el("header", "diegetic-head");
    header.append(el("span", "diegetic-title", "Ref"));
    root.append(header);

    const body = el("div", "diegetic-body");
    if (!data?.ok || !data.items.length) {
      body.append(el("p", "diegetic-muted", data?.ok ? "Empty" : "Offline"));
      root.append(body);
      return;
    }
    const sel =
      ((shared["ref-wall"] % data.items.length) + data.items.length) %
      data.items.length;
    const grid = el("div", "diegetic-ref-grid");
    data.items.slice(0, 6).forEach((item, idx) => {
      const tile = el(
        "button",
        idx === sel ? "diegetic-ref-tile is-active" : "diegetic-ref-tile",
      );
      tile.type = "button";
      const img = document.createElement("img");
      img.src = item.mediaUrl;
      img.alt = item.link?.title || item.filename;
      tile.append(img);
      tile.addEventListener("click", () =>
        callbacks.onSurfaceSelect("ref-wall", idx),
      );
      grid.append(tile);
    });
    body.append(grid);
    root.append(body);

    const active = data.items[sel]!;
    const foot = el("footer", "diegetic-foot");
    const prevBtn = el("button", "diegetic-btn", "‹");
    prevBtn.type = "button";
    prevBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect(
        "ref-wall",
        (sel - 1 + data.items.length) % data.items.length,
      ),
    );
    const nextBtn = el("button", "diegetic-btn", "›");
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect("ref-wall", (sel + 1) % data.items.length),
    );
    foot.append(
      prevBtn,
      nextBtn,
      el("span", "diegetic-caption", active.link?.title || active.filename),
    );
    if (active.link?.url) {
      const link = el("a", "diegetic-btn diegetic-link", "Open ↗");
      link.href = active.link.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      foot.append(link);
    }
    root.append(foot);
  }

  function renderSlides(
    root: HTMLElement,
    data: SurfacesClientState["slides"],
    shared: SharedSurfaceState,
  ) {
    root.textContent = "";
    const body = el("div", "diegetic-slide-stage");
    if (!data?.ok || !data.slides.length) {
      body.append(el("p", "diegetic-muted", "No deck"));
      root.append(body);
      return;
    }
    const liveIdx = data.position?.position ?? 0;
    const sharedIdx = shared["slides-projector"];
    const idx =
      sharedIdx >= 0
        ? sharedIdx % data.slides.length
        : liveIdx % data.slides.length;
    const slide = data.slides[idx] ?? data.slides[0]!;

    body.append(el("h2", "diegetic-slide-title", slide.title));
    if (slide.body) body.append(el("p", "diegetic-slide-body", slide.body));
    root.append(body);

    const foot = el("footer", "diegetic-foot");
    const prevBtn = el("button", "diegetic-btn", "‹");
    prevBtn.type = "button";
    prevBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect(
        "slides-projector",
        (idx - 1 + data.slides.length) % data.slides.length,
      ),
    );
    const nextBtn = el("button", "diegetic-btn", "›");
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect(
        "slides-projector",
        (idx + 1) % data.slides.length,
      ),
    );
    const counter = el(
      "span",
      "diegetic-caption",
      `${idx + 1} / ${data.slides.length}`,
    );
    const liveBtn = el(
      "button",
      sharedIdx < 0 ? "diegetic-btn is-active" : "diegetic-btn",
      "Sync",
    );
    liveBtn.type = "button";
    liveBtn.addEventListener("click", () =>
      callbacks.onSurfaceSelect("slides-projector", -1),
    );
    foot.append(prevBtn, nextBtn, counter, liveBtn);
    root.append(foot);
  }

  function renderJukebox(display: JukeboxDisplayState) {
    jukeboxEl.textContent = "";
    const head = el("header", "diegetic-head");
    head.append(
      el("span", "diegetic-title", display.station),
      el(
        "span",
        "diegetic-muted",
        `${display.listeners} ${display.listeners === 1 ? "listening" : "listening"}`,
      ),
    );
    jukeboxEl.append(head);

    const body = el("div", "diegetic-body");
    const now = el("div", "diegetic-feature");
    now.append(el("strong", undefined, display.currentTitle));
    body.append(now);

    const controls = el("div", "diegetic-radio-controls");
    const playBtn = el(
      "button",
      "diegetic-btn is-active",
      display.playing ? "Pause" : "Play",
    );
    playBtn.type = "button";
    playBtn.addEventListener("click", () =>
      callbacks.onJukeboxAction({ type: "toggle-play" }),
    );
    const syncBtn = el("button", "diegetic-btn", "Sync");
    syncBtn.type = "button";
    syncBtn.addEventListener("click", () =>
      callbacks.onJukeboxAction({ type: "sync" }),
    );
    const addBtn = el("button", "diegetic-btn", "+ Track");
    addBtn.type = "button";
    addBtn.addEventListener("click", () =>
      callbacks.onJukeboxAction({ type: "upload" }),
    );
    controls.append(playBtn, syncBtn, addBtn);
    body.append(controls);

    const list = el("div", "diegetic-list");
    for (const track of display.tracks.slice(0, 5)) {
      const active = track.id === display.currentTrackId;
      const btn = el(
        "button",
        active ? "diegetic-row is-active" : "diegetic-row",
        `${active ? "▶ " : ""}${track.title}`,
      );
      btn.type = "button";
      btn.addEventListener("click", () =>
        callbacks.onJukeboxAction({ type: "select-track", trackId: track.id }),
      );
      list.append(btn);
    }
    body.append(list);
    jukeboxEl.append(body);
  }

  return {
    draw(
      camera: THREE.Camera,
      surfaceState: SurfacesClientState,
      shared: SharedSurfaceState,
      jukeboxDisplay: JukeboxDisplayState | undefined,
      focus: ScreenFocus | undefined,
    ) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;

      if (currentFocus !== focus) {
        currentFocus = focus;
        for (const [id, card] of surfaceEls) {
          const isFocused = focus?.type === "surface" && focus.id === id;
          card.classList.toggle("is-focused", isFocused);
        }
        jukeboxEl.classList.toggle("is-focused", focus?.type === "jukebox");
      }

      const surfHash = JSON.stringify({
        s: shared,
        f: surfaceState.fourm?.fetchedAt,
        r: surfaceState.ref?.fetchedAt,
        sl: surfaceState.slides?.fetchedAt,
        sp: surfaceState.slides?.position?.position,
      });
      if (surfHash !== lastSurfaceHash) {
        lastSurfaceHash = surfHash;
        renderFourm(
          surfaceEls.get("4orm-cards")!,
          "4orm-cards",
          surfaceState.fourm,
          shared,
        );
        renderFourm(
          surfaceEls.get("4orm-forum")!,
          "4orm-forum",
          surfaceState.fourm,
          shared,
        );
        renderFourm(
          surfaceEls.get("4orm-pages")!,
          "4orm-pages",
          surfaceState.fourm,
          shared,
        );
        renderRef(surfaceEls.get("ref-wall")!, surfaceState.ref, shared);
        renderSlides(
          surfaceEls.get("slides-projector")!,
          surfaceState.slides,
          shared,
        );
      }

      if (jukeboxDisplay) {
        const jukeHash = JSON.stringify(jukeboxDisplay);
        if (jukeHash !== lastJukeHash) {
          lastJukeHash = jukeHash;
          renderJukebox(jukeboxDisplay);
        }
      }

      renderer.setSize(w, h);
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.domElement.remove();
    },
  };
}
