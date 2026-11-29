import * as THREE from "three/webgpu";
import type { SharedSurfaceState } from "../shared/protocol.ts";
import {
  HALL_SURFACES,
  type FourmSurfacePayload,
  type HallSurfaceId,
  type RefSurfacePayload,
  type SlidesSurfacePayload,
} from "../shared/surfaces.ts";

export interface SurfacesClientState {
  fourm: FourmSurfacePayload | null;
  ref: RefSurfacePayload | null;
  slides: SlidesSurfacePayload | null;
}

export type SurfaceClickResult =
  | { type: "select"; surfaceId: HallSurfaceId; index: number }
  | { type: "open-url"; url: string }
  | { type: "refresh" }
  | null;

interface CanvasButton {
  x: number;
  y: number;
  w: number;
  h: number;
  action: () => SurfaceClickResult;
}

interface SurfaceMeshEntry {
  id: HallSurfaceId;
  group: THREE.Group;
  screen: THREE.Mesh;
  frameMat: THREE.MeshStandardMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  buttons: CanvasButton[];
}

const SLIDES_POLL_MS = 1500;

function drawSlateFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  badge: string,
  accent: string,
) {
  ctx.fillStyle = "#16120f";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  ctx.fillStyle = accent;
  ctx.fillRect(24, 24, w - 48, 48);
  ctx.fillStyle = "#16120f";
  ctx.font = "bold 26px monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(title.toUpperCase(), 38, 49, w - 220);

  ctx.textAlign = "right";
  ctx.font = "bold 20px monospace";
  ctx.fillText(badge.toUpperCase(), w - 38, 49, 170);

  ctx.fillStyle = "#e8dcc4";
  ctx.textAlign = "left";
  ctx.font = "22px Georgia, serif";
  ctx.fillText(subtitle, 32, 110, w - 64);
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): number {
  const words = text.split(/\s+/).filter(Boolean);
  let line = "";
  let lineCount = 0;
  let curY = y;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      ctx.fillText(line, x, curY, maxWidth);
      line = word;
      curY += lineHeight;
      lineCount++;
      if (lineCount >= maxLines) return curY;
    } else {
      line = candidate;
    }
  }
  if (line && lineCount < maxLines) {
    ctx.fillText(line, x, curY, maxWidth);
    curY += lineHeight;
  }
  return curY;
}

export function createSurfacesLayer(scene: THREE.Scene) {
  const abortController = new AbortController();
  const { signal } = abortController;
  const bitmapCache = new Map<string, ImageBitmap>();
  const bitmapPending = new Map<string, Promise<ImageBitmap | null>>();
  let disposed = false;

  const state: SurfacesClientState = {
    fourm: null,
    ref: null,
    slides: null,
  };
  let shared: SharedSurfaceState = {
    "4orm-cards": 0,
    "4orm-forum": 0,
    "4orm-pages": 0,
    "ref-wall": 0,
    "slides-projector": -1,
  };

  function drawActionButton(
    entry: SurfaceMeshEntry,
    x: number,
    y: number,
    bw: number,
    bh: number,
    label: string,
    accent: string,
    active: boolean,
    action: () => SurfaceClickResult,
  ) {
    const { ctx } = entry;
    ctx.fillStyle = active ? accent : "#241d17";
    ctx.fillRect(x, y, bw, bh);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, bw, bh);
    ctx.fillStyle = active ? "#16120f" : "#f4e7cf";
    ctx.font = "bold 18px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + bw / 2, y + bh / 2, bw - 12);
    entry.buttons.push({ x, y, w: bw, h: bh, action });
  }

  const entries = new Map<HallSurfaceId, SurfaceMeshEntry>();
  const rootGroup = new THREE.Group();
  rootGroup.name = "hall-surfaces";
  scene.add(rootGroup);

  for (const def of HALL_SURFACES) {
    const isWide = def.size.width > def.size.height;
    const widthPx = isWide ? 1024 : 576;
    const heightPx = isWide ? 576 : 756;
    const canvas = document.createElement("canvas");
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext("2d")!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.minFilter = THREE.LinearFilter;

    const group = new THREE.Group();
    group.name = `surface-${def.id}`;
    group.userData.surfaceId = def.id;
    group.position.set(def.pos.x, def.pos.y, def.pos.z);
    group.rotation.y = def.yaw;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x3b2416,
      roughness: 0.6,
      metalness: 0.15,
      emissive: new THREE.Color(0xd8a24a),
      emissiveIntensity: 0.08,
    });
    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(
        def.size.width + 0.12,
        def.size.height + 0.12,
        0.05,
      ),
      frameMat,
    );
    backing.userData.surfaceId = def.id;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(def.size.width, def.size.height),
      new THREE.MeshBasicMaterial({ map: texture }),
    );
    screen.position.z = 0.03;
    screen.userData.surfaceId = def.id;
    group.add(backing, screen);
    rootGroup.add(group);

    const entry: SurfaceMeshEntry = {
      id: def.id,
      group,
      screen,
      frameMat,
      canvas,
      ctx,
      texture,
      buttons: [],
    };
    entries.set(def.id, entry);
    drawSlateFrame(
      ctx,
      widthPx,
      heightPx,
      def.title,
      def.subtitle,
      "Loading",
      "#d8a24a",
    );
    texture.needsUpdate = true;
  }

  async function loadBitmap(url: string): Promise<ImageBitmap | null> {
    if (disposed || signal.aborted) return null;
    const cached = bitmapCache.get(url);
    if (cached) return cached;
    const existing = bitmapPending.get(url);
    if (existing) return existing;
    const promise = (async () => {
      try {
        const res = await fetch(url, { signal, cache: "no-store" });
        if (!res.ok) return null;
        const blob = await res.blob();
        if (disposed || signal.aborted) return null;
        const bitmap = await createImageBitmap(blob);
        if (disposed || signal.aborted) {
          bitmap.close();
          return null;
        }
        bitmapCache.set(url, bitmap);
        return bitmap;
      } catch {
        return null;
      } finally {
        bitmapPending.delete(url);
      }
    })();
    bitmapPending.set(url, promise);
    return promise;
  }

  function renderFourmSurface(id: "4orm-cards" | "4orm-forum" | "4orm-pages") {
    const entry = entries.get(id);
    if (!entry) return;
    const { ctx, canvas, texture } = entry;
    const w = canvas.width;
    const h = canvas.height;
    const data = state.fourm;
    const title =
      id === "4orm-cards"
        ? "4orm Cards"
        : id === "4orm-forum"
          ? "4orm Forum"
          : "4orm Places";
    const accent =
      id === "4orm-cards"
        ? "#e09f3e"
        : id === "4orm-forum"
          ? "#7bc47f"
          : "#78b6e6";

    if (!data || !data.ok) {
      const badge = !data
        ? "Loading"
        : data.status === "unconfigured"
          ? "Unconfigured"
          : "Offline";
      const sub =
        badge === "Unconfigured"
          ? "Set HARRHY_WORLD_4ORM_ORIGIN to connect"
          : "4orm community feed currently offline";
      drawSlateFrame(ctx, w, h, title, sub, badge, accent);
      texture.needsUpdate = true;
      return;
    }

    entry.buttons.length = 0;
    drawSlateFrame(
      ctx,
      w,
      h,
      title,
      "Shared wall display · click items or arrows",
      "Live",
      accent,
    );
    const barY = h - 66;
    const itemsCount =
      id === "4orm-cards"
        ? data.cards.length
        : id === "4orm-forum"
          ? data.threads.length
          : data.pages.length;
    const selectedIdx =
      itemsCount > 0
        ? ((shared[id] % itemsCount) + itemsCount) % itemsCount
        : 0;
    let selectedUrl: string | null = null;
    let y = 136;
    if (id === "4orm-cards") {
      if (!data.cards.length) {
        ctx.fillStyle = "#b8aa93";
        ctx.font = "20px monospace";
        ctx.fillText("No member cards published yet.", 32, y);
      } else {
        const card = data.cards[selectedIdx]!;
        selectedUrl = card.profileUrl;
        // Highlighted featured card at top
        ctx.fillStyle = "#292018";
        ctx.fillRect(28, y, w - 56, 174);
        ctx.strokeStyle = card.accentColor || accent;
        ctx.lineWidth = 3;
        ctx.strokeRect(28, y, w - 56, 174);
        ctx.fillStyle = card.accentColor || accent;
        ctx.fillRect(28, y, 10, 174);
        ctx.fillStyle = "#fff4df";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.font = "bold 24px monospace";
        ctx.fillText(`@${card.username}`, 52, y + 18, w - 104);
        ctx.fillStyle = "#f2dfb8";
        ctx.font = "bold 19px Georgia, serif";
        ctx.fillText(card.headline || "Member card", 52, y + 52, w - 104);
        ctx.fillStyle = "#d5c7af";
        ctx.font = "17px Georgia, serif";
        wrapText(
          ctx,
          card.excerpt || card.headline || "",
          52,
          y + 84,
          w - 104,
          22,
          3,
        );
        y += 192;
        data.cards.slice(0, 5).forEach((item, idx) => {
          const isSel = idx === selectedIdx;
          ctx.fillStyle = isSel ? "#35281c" : "#1f1914";
          ctx.fillRect(28, y, w - 56, 54);
          ctx.fillStyle = item.accentColor || accent;
          ctx.fillRect(28, y, 6, 54);
          ctx.fillStyle = isSel ? "#fff7e4" : "#d5c7af";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.font = isSel ? "bold 18px monospace" : "18px monospace";
          ctx.fillText(
            `@${item.username} — ${item.headline || "Card"}`,
            46,
            y + 27,
            w - 92,
          );
          entry.buttons.push({
            x: 28,
            y,
            w: w - 56,
            h: 54,
            action: () => ({ type: "select", surfaceId: id, index: idx }),
          });
          y += 62;
        });
      }
    } else if (id === "4orm-forum") {
      if (!data.threads.length) {
        ctx.fillStyle = "#b8aa93";
        ctx.font = "20px monospace";
        ctx.fillText("No forum threads yet.", 32, y);
      } else {
        const thread = data.threads[selectedIdx]!;
        selectedUrl = thread.url;
        const matchingPost = data.recentPosts.find(
          (p) => p.threadId === thread.id,
        );
        ctx.fillStyle = "#242019";
        ctx.fillRect(28, y, w - 56, 168);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.strokeRect(28, y, w - 56, 168);
        ctx.fillStyle = "#fff4df";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.font = "bold 21px Georgia, serif";
        wrapText(
          ctx,
          `${thread.isPinned ? "[PIN] " : ""}${thread.title}`,
          44,
          y + 16,
          w - 88,
          26,
          2,
        );
        ctx.fillStyle = "#9ab89c";
        ctx.font = "16px monospace";
        ctx.fillText(
          `@${thread.authorUsername} · ${thread.replyCount} replies`,
          44,
          y + 74,
          w - 88,
        );
        if (matchingPost) {
          ctx.fillStyle = "#d5c7af";
          ctx.font = "16px Georgia, serif";
          wrapText(
            ctx,
            `"${matchingPost.excerpt}" — @${matchingPost.authorUsername}`,
            44,
            y + 104,
            w - 88,
            21,
            2,
          );
        }
        y += 186;
        data.threads.slice(0, 5).forEach((item, idx) => {
          const isSel = idx === selectedIdx;
          ctx.fillStyle = isSel ? "#2c2820" : "#1f1914";
          ctx.fillRect(28, y, w - 56, 56);
          ctx.fillStyle = isSel ? "#fff7e4" : "#d5c7af";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.font = isSel ? "bold 17px Georgia, serif" : "17px Georgia, serif";
          ctx.fillText(item.title, 42, y + 28, w - 84);
          entry.buttons.push({
            x: 28,
            y,
            w: w - 56,
            h: 56,
            action: () => ({ type: "select", surfaceId: id, index: idx }),
          });
          y += 64;
        });
      }
    } else {
      if (!data.pages.length) {
        ctx.fillStyle = "#b8aa93";
        ctx.font = "20px monospace";
        ctx.fillText("No public member pages yet.", 32, y);
      } else {
        const page = data.pages[selectedIdx]!;
        selectedUrl = page.url;
        ctx.fillStyle = "#1f242b";
        ctx.fillRect(28, y, w - 56, 152);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.strokeRect(28, y, w - 56, 152);
        ctx.fillStyle = "#fff4df";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.font = "bold 24px Georgia, serif";
        wrapText(ctx, page.title, 44, y + 20, w - 88, 28, 2);
        ctx.fillStyle = "#8bc3ef";
        ctx.font = "17px monospace";
        ctx.fillText(
          `/u/${page.username}/page/${page.slug}`,
          44,
          y + 88,
          w - 88,
        );
        if (page.publishedAt) {
          ctx.fillStyle = "#b8aa93";
          ctx.font = "15px monospace";
          ctx.fillText(page.publishedAt, 44, y + 118, w - 88);
        }
        y += 170;
        data.pages.slice(0, 5).forEach((item, idx) => {
          const isSel = idx === selectedIdx;
          ctx.fillStyle = isSel ? "#252c34" : "#1f1914";
          ctx.fillRect(28, y, w - 56, 56);
          ctx.fillStyle = isSel ? "#fff7e4" : "#d5c7af";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.font = isSel ? "bold 17px Georgia, serif" : "17px Georgia, serif";
          ctx.fillText(item.title, 42, y + 28, w - 84);
          entry.buttons.push({
            x: 28,
            y,
            w: w - 56,
            h: 56,
            action: () => ({ type: "select", surfaceId: id, index: idx }),
          });
          y += 64;
        });
      }
    }
    if (itemsCount > 0) {
      drawActionButton(
        entry,
        28,
        barY,
        120,
        42,
        "< PREV",
        accent,
        false,
        () => ({
          type: "select",
          surfaceId: id,
          index: (selectedIdx - 1 + itemsCount) % itemsCount,
        }),
      );
      drawActionButton(
        entry,
        160,
        barY,
        120,
        42,
        "NEXT >",
        accent,
        false,
        () => ({
          type: "select",
          surfaceId: id,
          index: (selectedIdx + 1) % itemsCount,
        }),
      );
      if (selectedUrl) {
        const href = selectedUrl;
        drawActionButton(
          entry,
          w - 168,
          barY,
          140,
          42,
          "OPEN ↗",
          accent,
          true,
          () => ({ type: "open-url", url: href }),
        );
      }
    }
    texture.needsUpdate = true;
  }

  async function renderRefWall() {
    const entry = entries.get("ref-wall");
    if (!entry) return;
    const { ctx, canvas, texture } = entry;
    const w = canvas.width;
    const h = canvas.height;
    const data = state.ref;

    if (!data || !data.ok) {
      const badge = !data
        ? "Loading"
        : data.status === "unconfigured"
          ? "Unconfigured"
          : data.status === "unauthorized"
            ? "Auth Needed"
            : "Offline";
      const sub =
        badge === "Unconfigured"
          ? "Set HARRHY_WORLD_REF_ORIGIN to project a board"
          : badge === "Auth Needed"
            ? "Provide HARRHY_WORLD_REF_TOKEN on the server"
            : "Ref board currently unavailable";
      drawSlateFrame(ctx, w, h, "Ref Moodboard", sub, badge, "#d8a24a");
      texture.needsUpdate = true;
      return;
    }

    entry.buttons.length = 0;
    const selectedIdx = data.items.length
      ? ((shared["ref-wall"] % data.items.length) + data.items.length) %
        data.items.length
      : 0;
    const selectedItem = data.items[selectedIdx];
    drawSlateFrame(
      ctx,
      w,
      h,
      `Ref · ${data.boardId}`,
      selectedItem
        ? `${selectedIdx + 1}/${data.items.length} · ${selectedItem.link?.title || selectedItem.filename}`
        : `${data.items.length} items · seq ${data.sequence}`,
      "Live",
      "#d8a24a",
    );

    if (!data.items.length) {
      ctx.fillStyle = "#b8aa93";
      ctx.font = "22px monospace";
      ctx.fillText("Board is empty.", 36, 170);
      texture.needsUpdate = true;
      return;
    }

    const sorted = data.items.toSorted((a, b) => a.z - b.z);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of sorted) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.width);
      maxY = Math.max(maxY, item.y + item.height);
    }
    const boardW = Math.max(1, maxX - minX);
    const boardH = Math.max(1, maxY - minY);
    const padX = 36;
    const padTop = 128;
    const availW = w - padX * 2;
    const availH = h - padTop - 78;
    const scale = Math.min(availW / boardW, availH / boardH);
    const offsetX = padX + (availW - boardW * scale) / 2;
    const offsetY = padTop + (availH - boardH * scale) / 2;

    const bitmaps = await Promise.all(
      sorted.map((item) => loadBitmap(item.mediaUrl)),
    );
    if (disposed || signal.aborted) return;

    sorted.forEach((item, index) => {
      const bmp = bitmaps[index];
      const dx = offsetX + (item.x - minX) * scale;
      const dy = offsetY + (item.y - minY) * scale;
      const dw = Math.max(12, item.width * scale);
      const dh = Math.max(12, item.height * scale);
      const isSel = selectedItem?.id === item.id;

      ctx.save();
      ctx.translate(dx + dw / 2, dy + dh / 2);
      ctx.rotate((item.rotation * Math.PI) / 180);
      if (bmp) {
        ctx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh);
      } else {
        ctx.fillStyle = "#2b241d";
        ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
        ctx.strokeStyle = "#8a7554";
        ctx.lineWidth = 2;
        ctx.strokeRect(-dw / 2, -dh / 2, dw, dh);
        ctx.fillStyle = "#efe3cd";
        ctx.font = "14px monospace";
        ctx.textAlign = "center";
        ctx.fillText(item.filename, 0, 0, Math.max(20, dw - 8));
      }
      if (isSel) {
        ctx.strokeStyle = "#ffd778";
        ctx.lineWidth = 5;
        ctx.strokeRect(-dw / 2, -dh / 2, dw, dh);
      }
      ctx.restore();
      const origIndex = data.items.findIndex(
        (entryItem) => entryItem.id === item.id,
      );
      if (origIndex >= 0) {
        entry.buttons.push({
          x: dx,
          y: dy,
          w: dw,
          h: dh,
          action: () => ({
            type: "select",
            surfaceId: "ref-wall",
            index: origIndex,
          }),
        });
      }
    });
    const barY = h - 62;
    drawActionButton(
      entry,
      36,
      barY,
      120,
      40,
      "< PREV",
      "#d8a24a",
      false,
      () => ({
        type: "select",
        surfaceId: "ref-wall",
        index: (selectedIdx - 1 + data.items.length) % data.items.length,
      }),
    );
    drawActionButton(
      entry,
      168,
      barY,
      120,
      40,
      "NEXT >",
      "#d8a24a",
      false,
      () => ({
        type: "select",
        surfaceId: "ref-wall",
        index: (selectedIdx + 1) % data.items.length,
      }),
    );
    if (selectedItem?.link?.url) {
      const href = selectedItem.link.url;
      drawActionButton(
        entry,
        w - 176,
        barY,
        140,
        40,
        "OPEN ↗",
        "#d8a24a",
        true,
        () => ({
          type: "open-url",
          url: href,
        }),
      );
    }
    texture.needsUpdate = true;
  }

  async function renderSlidesProjector() {
    const entry = entries.get("slides-projector");
    if (!entry) return;
    const { ctx, canvas, texture } = entry;
    const w = canvas.width;
    const h = canvas.height;
    const data = state.slides;

    if (!data || !data.ok) {
      const badge = !data
        ? "Loading"
        : data.status === "unconfigured"
          ? "Unconfigured"
          : "Offline";
      const sub =
        badge === "Unconfigured"
          ? "Set HARRHY_WORLD_SLIDES_ORIGIN to project slides"
          : "Slides presenter currently offline";
      drawSlateFrame(ctx, w, h, "Slides Projector", sub, badge, "#78b6e6");
      texture.needsUpdate = true;
      return;
    }

    entry.buttons.length = 0;
    const liveIndex = data.position?.position ?? 0;
    const sharedSlide = shared["slides-projector"];
    const posIndex =
      sharedSlide >= 0 && data.slides.length > 0
        ? sharedSlide % data.slides.length
        : liveIndex;
    const slide = data.slides[posIndex] ?? data.slides[0];
    const counter = data.slides.length
      ? `${posIndex + 1}/${data.slides.length}`
      : "Empty";

    drawSlateFrame(
      ctx,
      w,
      h,
      "Slides Projector",
      sharedSlide >= 0
        ? "Shared manual slide · click LIVE to follow deck"
        : data.position?.scope
          ? `Deck: ${data.position.scope}`
          : "Deck",
      counter,
      "#78b6e6",
    );

    if (!slide) {
      ctx.fillStyle = "#b8aa93";
      ctx.font = "22px monospace";
      ctx.fillText("No slides available.", 36, 170);
      texture.needsUpdate = true;
      return;
    }

    const slideH = h - 208;
    ctx.fillStyle = "#10161e";
    ctx.fillRect(28, 128, w - 56, slideH);
    ctx.strokeStyle = "#3b566e";
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 128, w - 56, slideH);

    if (slide.kind === "poster" || slide.kind === "stretch") {
      ctx.fillStyle = "#f4f7fb";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 52px sans-serif";
      ctx.fillText(slide.title, w / 2, 128 + slideH / 2 - 22, w - 120);
      if (slide.body) {
        ctx.fillStyle = "#a9c1d6";
        ctx.font = "22px Georgia, serif";
        ctx.fillText(slide.body, w / 2, 128 + slideH / 2 + 34, w - 120);
      }
    } else {
      if (slide.mediaUrl && slide.kind !== "video") {
        const bmp = await loadBitmap(slide.mediaUrl);
        if (disposed || signal.aborted) return;
        if (bmp) {
          const areaX = 40;
          const areaY = 186;
          const areaW = w - 80;
          const areaH = slideH - 72;
          const imgW = Math.max(80, (slide.width / 100) * areaW);
          const imgH = (bmp.height / Math.max(1, bmp.width)) * imgW;
          const clampedH = Math.min(areaH, imgH);
          const clampedW = (bmp.width / Math.max(1, bmp.height)) * clampedH;
          const ix = areaX + (slide.x / 100) * Math.max(0, areaW - clampedW);
          const iy = areaY + (slide.y / 100) * Math.max(0, areaH - clampedH);
          ctx.drawImage(bmp, ix, iy, clampedW, clampedH);
        }
      }

      ctx.fillStyle = "#f4f7fb";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = "bold 30px sans-serif";
      ctx.fillText(slide.title, 48, 146, w - 96);

      if (slide.body) {
        ctx.fillStyle = "#c9d6e4";
        ctx.font = "22px Georgia, serif";
        wrapText(ctx, slide.body, 48, 198, w - 96, 30, 6);
      }
    }

    const barY = h - 62;
    if (data.slides.length > 0) {
      drawActionButton(
        entry,
        28,
        barY,
        132,
        40,
        "< PREV",
        "#78b6e6",
        false,
        () => ({
          type: "select",
          surfaceId: "slides-projector",
          index: (posIndex - 1 + data.slides.length) % data.slides.length,
        }),
      );
      drawActionButton(
        entry,
        172,
        barY,
        132,
        40,
        "NEXT >",
        "#78b6e6",
        false,
        () => ({
          type: "select",
          surfaceId: "slides-projector",
          index: (posIndex + 1) % data.slides.length,
        }),
      );
      drawActionButton(
        entry,
        w - 160,
        barY,
        132,
        40,
        sharedSlide < 0 ? "LIVE ●" : "LIVE",
        "#78b6e6",
        sharedSlide < 0,
        () => ({
          type: "select",
          surfaceId: "slides-projector",
          index: -1,
        }),
      );
    }
    texture.needsUpdate = true;
  }

  async function refreshFourm(bypassCache = false) {
    try {
      const res = await fetch(
        bypassCache ? "/surfaces/4orm?refresh=1" : "/surfaces/4orm",
        {
          signal,
          cache: "no-store",
          ...(bypassCache ? { headers: { "Cache-Control": "no-cache" } } : {}),
        },
      );
      if (disposed || signal.aborted) return;
      if (!res.ok) {
        state.fourm = {
          ok: false,
          configured: state.fourm?.configured ?? true,
          status: "offline",
          origin: state.fourm?.origin ?? null,
          cards: [],
          pages: [],
          threads: [],
          recentPosts: [],
          fetchedAt: Date.now(),
        };
      } else {
        state.fourm = (await res.json()) as FourmSurfacePayload;
      }
      renderFourmSurface("4orm-cards");
      renderFourmSurface("4orm-forum");
      renderFourmSurface("4orm-pages");
    } catch {
      if (disposed || signal.aborted) return;
      state.fourm = {
        ok: false,
        configured: state.fourm?.configured ?? true,
        status: "offline",
        origin: state.fourm?.origin ?? null,
        cards: [],
        pages: [],
        threads: [],
        recentPosts: [],
        fetchedAt: Date.now(),
      };
      renderFourmSurface("4orm-cards");
      renderFourmSurface("4orm-forum");
      renderFourmSurface("4orm-pages");
    }
  }

  async function refreshRef(bypassCache = false) {
    try {
      const res = await fetch(
        bypassCache ? "/surfaces/ref?refresh=1" : "/surfaces/ref",
        {
          signal,
          cache: "no-store",
          ...(bypassCache ? { headers: { "Cache-Control": "no-cache" } } : {}),
        },
      );
      if (disposed || signal.aborted) return;
      if (!res.ok) {
        state.ref = {
          ok: false,
          configured: state.ref?.configured ?? true,
          status: "offline",
          boardId: state.ref?.boardId ?? "default",
          sequence: 0,
          items: [],
          fetchedAt: Date.now(),
        };
      } else {
        state.ref = (await res.json()) as RefSurfacePayload;
      }
      await renderRefWall();
    } catch {
      if (disposed || signal.aborted) return;
      state.ref = {
        ok: false,
        configured: state.ref?.configured ?? true,
        status: "offline",
        boardId: state.ref?.boardId ?? "default",
        sequence: 0,
        items: [],
        fetchedAt: Date.now(),
      };
      await renderRefWall();
    }
  }

  async function refreshSlides(bypassCache = false) {
    try {
      const res = await fetch(
        bypassCache ? "/surfaces/slides?refresh=1" : "/surfaces/slides",
        {
          signal,
          cache: "no-store",
          ...(bypassCache ? { headers: { "Cache-Control": "no-cache" } } : {}),
        },
      );
      if (disposed || signal.aborted) return;
      if (!res.ok) {
        state.slides = {
          ok: false,
          configured: state.slides?.configured ?? true,
          status: "offline",
          position: null,
          slides: [],
          fetchedAt: Date.now(),
        };
      } else {
        state.slides = (await res.json()) as SlidesSurfacePayload;
      }
      await renderSlidesProjector();
    } catch {
      if (disposed || signal.aborted) return;
      state.slides = {
        ok: false,
        configured: state.slides?.configured ?? true,
        status: "offline",
        position: null,
        slides: [],
        fetchedAt: Date.now(),
      };
      await renderSlidesProjector();
    }
  }

  let pollTimer: number | undefined;
  let polling = false;
  async function pollSlidesPosition() {
    if (disposed || signal.aborted || document.hidden || polling) return;
    if (!state.slides?.configured) return;
    polling = true;
    try {
      const res = await fetch("/surfaces/slides/position", {
        signal,
        cache: "no-store",
      });
      if (disposed || signal.aborted) return;
      if (!res.ok) {
        if (state.slides?.ok) {
          state.slides = { ...state.slides, ok: false, status: "offline" };
          await renderSlidesProjector();
        }
        return;
      }
      const body = (await res.json()) as {
        ok: boolean;
        position: SlidesSurfacePayload["position"];
      };
      if (!body.ok || !body.position) {
        if (state.slides?.ok) {
          state.slides = { ...state.slides, ok: false, status: "offline" };
          await renderSlidesProjector();
        }
        return;
      }
      const prev = state.slides?.position;
      if (
        !state.slides?.ok ||
        !prev ||
        prev.revision !== body.position.revision ||
        prev.scope !== body.position.scope
      ) {
        await refreshSlides(true);
      } else if (
        prev.position !== body.position.position ||
        prev.alternate !== body.position.alternate
      ) {
        state.slides = {
          ...state.slides,
          ok: true,
          status: "ok",
          position: body.position,
        };
        await renderSlidesProjector();
      }
    } catch {
      // Ignore transient polling errors.
    } finally {
      polling = false;
    }
  }

  void refreshFourm();
  void refreshRef();
  void refreshSlides().then(() => {
    if (!disposed && !signal.aborted) {
      pollTimer = window.setInterval(
        () => void pollSlidesPosition(),
        SLIDES_POLL_MS,
      );
    }
  });

  return {
    objects: () => [rootGroup],
    getState: (): SurfacesClientState => ({ ...state }),
    setSharedState(next: SharedSurfaceState) {
      shared = { ...next };
      renderFourmSurface("4orm-cards");
      renderFourmSurface("4orm-forum");
      renderFourmSurface("4orm-pages");
      void renderRefWall();
      void renderSlidesProjector();
    },
    clickSurface(id: HallSurfaceId, u: number, v: number): SurfaceClickResult {
      const entry = entries.get(id);
      if (!entry) return null;
      const px = u * entry.canvas.width;
      const py = (1 - v) * entry.canvas.height;
      for (let i = entry.buttons.length - 1; i >= 0; i--) {
        const btn = entry.buttons[i]!;
        if (
          px >= btn.x &&
          px <= btn.x + btn.w &&
          py >= btn.y &&
          py <= btn.y + btn.h
        ) {
          return btn.action();
        }
      }
      return null;
    },
    setHighlighted(surfaceId?: HallSurfaceId) {
      for (const [id, entry] of entries) {
        entry.frameMat.emissiveIntensity = id === surfaceId ? 0.85 : 0.08;
      }
    },
    async refreshAll() {
      await Promise.all([
        refreshFourm(true),
        refreshRef(true),
        refreshSlides(true),
      ]);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearInterval(pollTimer);
      abortController.abort();
      for (const bmp of bitmapCache.values()) bmp.close();
      bitmapCache.clear();
      bitmapPending.clear();
      for (const entry of entries.values()) {
        entry.texture.dispose();
      }
      rootGroup.removeFromParent();
    },
  };
}
