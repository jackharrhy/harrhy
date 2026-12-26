import {
  mountClientRoot,
  recallStorage,
  rememberStorage,
  useStore,
} from "@harrhy/orbit/remix";
import { css, on, ref, type Handle } from "remix/component";
import { closeAllGearPopovers } from "../../../client/prose-node-ui.tsx";
import {
  ADORNMENT_FRAMES,
  REAL_TAPE_PNGS,
  RISO_INKS,
  STICKER_GLYPHS,
  clearSelectedAdornments,
  getActiveDrag,
  getSelectedImage,
  isEaselOpen,
  isTrashActive,
  isTrashHover,
  risoUiStore,
  selectImageTarget,
  setActiveDrag,
  setEaselOpen,
  setTrashActive,
  setTrashHover,
  toggleEaselOpen,
} from "./state.ts";

const tapeThumbStyle = css({
  height: "22px",
  maxWidth: "100%",
  objectFit: "contain",
});

function readSavedEaselPosition(): { left: number; top: number } | null {
  const parsed = recallStorage<{ left?: number; top?: number } | null>(
    "teacms:easel-pos",
    null,
    { storage: "session" },
  );
  return typeof parsed?.left === "number" && typeof parsed?.top === "number"
    ? { left: parsed.left, top: parsed.top }
    : null;
}

function clampEaselPosition(
  left: number,
  top: number,
  easelWidth = 216,
): { left: number; top: number } {
  const maxLeft = Math.max(8, window.innerWidth - easelWidth - 8);
  const maxTop = Math.max(8, window.innerHeight - 80);
  return {
    left: Math.max(8, Math.min(maxLeft, Math.round(left))),
    top: Math.max(8, Math.min(maxTop, Math.round(top))),
  };
}

function AdornmentEasel(handle: Handle) {
  let asideEl: HTMLElement | null = null;
  let dragging = false;
  let pos: { left: number; top: number } | null = (() => {
    const saved = readSavedEaselPosition();
    return saved ? clampEaselPosition(saved.left, saved.top) : null;
  })();

  useStore(handle, risoUiStore);

  handle.queueTask(() => {
    if (handle.signal.aborted) return;

    const toggleBtn = document.getElementById("easel-toggle-btn");
    toggleBtn?.addEventListener(
      "click",
      () => {
        toggleEaselOpen();
      },
      { signal: handle.signal },
    );

    document.addEventListener(
      "click",
      (e) => {
        const target = e.target as HTMLElement | null;
        if (
          !target?.closest(".riso-gear-wrap") &&
          !target?.closest(".riso-gear-popover") &&
          !target?.closest(".riso-rotate-wrap")
        ) {
          closeAllGearPopovers();
        }
        if (
          !target?.closest(".riso-placed-adornment-img") &&
          !target?.closest(".riso-placed-sticker") &&
          !target?.closest(".riso-adorn-gizmo")
        ) {
          clearSelectedAdornments();
        }
        if (
          !target?.closest(".prose-component-risoimage") &&
          !target?.closest("#adornment-easel") &&
          !target?.closest("#easel-toggle-btn")
        ) {
          selectImageTarget(null);
        }
      },
      { signal: handle.signal },
    );
  });

  return () => {
    const open = isEaselOpen();
    const trashActive = isTrashActive();
    const trashHover = isTrashHover();

    return (
      <aside
        id="adornment-easel"
        class="adornment-easel"
        data-open={open ? "true" : "false"}
        data-dragging={dragging ? "true" : undefined}
        aria-label="Adornment Easel"
        style={
          pos
            ? {
                left: `${pos.left}px`,
                top: `${pos.top}px`,
                right: "auto",
              }
            : undefined
        }
        mix={ref((node) => {
          asideEl = node as HTMLElement;
        })}
      >
        <div
          class="adornment-easel-header"
          title="Drag to move Easel"
          mix={on("pointerdown", (startEvent) => {
            if (startEvent.button !== 0 || !asideEl) return;
            startEvent.preventDefault();
            const headerEl = startEvent.currentTarget as HTMLElement;
            const rect = asideEl.getBoundingClientRect();
            const offsetX = startEvent.clientX - rect.left;
            const offsetY = startEvent.clientY - rect.top;
            headerEl.setPointerCapture(startEvent.pointerId);
            dragging = true;
            asideEl.dataset.dragging = "true";

            const dragAbort = new AbortController();
            handle.signal.addEventListener("abort", () => dragAbort.abort(), {
              once: true,
            });

            const onMove = (moveEvent: PointerEvent) => {
              if (!asideEl) return;
              const next = clampEaselPosition(
                moveEvent.clientX - offsetX,
                moveEvent.clientY - offsetY,
                asideEl.offsetWidth || 216,
              );
              pos = next;
              asideEl.style.left = `${next.left}px`;
              asideEl.style.top = `${next.top}px`;
              asideEl.style.right = "auto";
            };

            const onUp = (upEvent: PointerEvent) => {
              dragAbort.abort();
              dragging = false;
              const next = clampEaselPosition(
                upEvent.clientX - offsetX,
                upEvent.clientY - offsetY,
                asideEl?.offsetWidth || 216,
              );
              pos = next;
              rememberStorage("teacms:easel-pos", next, { storage: "session" });
              void handle.update();
            };

            headerEl.addEventListener("pointermove", onMove, {
              signal: dragAbort.signal,
            });
            headerEl.addEventListener("pointerup", onUp, {
              signal: dragAbort.signal,
            });
            headerEl.addEventListener("pointercancel", onUp, {
              signal: dragAbort.signal,
            });
          })}
        >
          <span class="adornment-easel-title">Easel</span>
          <button
            type="button"
            class="adornment-easel-close"
            title="Close Easel"
            mix={[
              on("pointerdown", (e) => e.stopPropagation()),
              on("click", () => setEaselOpen(false)),
            ]}
          >
            ×
          </button>
        </div>

        <p class="adornment-easel-hint">
          Drag onto an image or click to apply.
        </p>

        <div class="adornment-easel-section">
          <div class="adornment-easel-label">Frame</div>
          <div class="adornment-easel-grid">
            {ADORNMENT_FRAMES.map((frame) => (
              <button
                key={frame.id}
                type="button"
                class={`easel-swatch easel-frame-${frame.id}`}
                draggable
                mix={[
                  on("click", () => getSelectedImage()?.applyFrame(frame.id)),
                  on("dragstart", (e) => {
                    setActiveDrag({
                      source: "easel",
                      kind: "frame",
                      value: frame.id,
                    });
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("text/plain", frame.id);
                    }
                  }),
                  on("dragend", () => setActiveDrag(null)),
                ]}
              >
                <span class="easel-frame-thumb" />
                <span class="easel-swatch-name">{frame.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div class="adornment-easel-section">
          <div class="adornment-easel-label">Riso ink</div>
          <div class="adornment-easel-inks">
            {RISO_INKS.map((ink) => (
              <button
                key={ink.id}
                type="button"
                class="easel-ink-dot"
                draggable
                title={ink.name}
                aria-label={ink.name}
                style={{ background: ink.color }}
                mix={[
                  on("click", () => getSelectedImage()?.applyRiso(ink.id)),
                  on("dragstart", (e) => {
                    setActiveDrag({
                      source: "easel",
                      kind: "riso",
                      value: ink.id,
                    });
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("text/plain", ink.id);
                    }
                  }),
                  on("dragend", () => setActiveDrag(null)),
                ]}
              />
            ))}
          </div>
        </div>

        <div class="adornment-easel-section">
          <div class="adornment-easel-label">Tape PNGs</div>
          <div class="adornment-easel-grid">
            {REAL_TAPE_PNGS.map((tape) => (
              <button
                key={tape.id}
                type="button"
                class="easel-swatch"
                draggable
                title={`${tape.label}: drag onto an image or click`}
                mix={[
                  on("click", () => getSelectedImage()?.addSticker(tape.id)),
                  on("dragstart", (e) => {
                    setActiveDrag({
                      source: "easel",
                      kind: "sticker",
                      stickerKind: tape.id,
                    });
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("text/plain", tape.id);
                    }
                  }),
                  on("dragend", () => setActiveDrag(null)),
                ]}
              >
                <img
                  src={tape.src}
                  alt={tape.label}
                  draggable={false}
                  style={tape.filter ? { filter: tape.filter } : undefined}
                  mix={tapeThumbStyle}
                />
              </button>
            ))}
          </div>
        </div>

        <div class="adornment-easel-section">
          <div class="adornment-easel-label">Stickers</div>
          <div class="adornment-easel-stickers">
            <button
              type="button"
              class="easel-sticker-item easel-label-chip"
              draggable
              mix={[
                on("click", () => getSelectedImage()?.addLabel()),
                on("dragstart", (e) => {
                  setActiveDrag({ source: "easel", kind: "label" });
                  if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = "copy";
                    e.dataTransfer.setData("text/plain", "label");
                  }
                }),
                on("dragend", () => setActiveDrag(null)),
              ]}
            >
              Label
            </button>

            {Object.entries(STICKER_GLYPHS).map(([kind, meta]) => (
              <button
                key={kind}
                type="button"
                class={`easel-sticker-item ${meta.cls}`}
                draggable
                title={meta.label}
                mix={[
                  on("click", () => getSelectedImage()?.addSticker(kind)),
                  on("dragstart", (e) => {
                    setActiveDrag({
                      source: "easel",
                      kind: "sticker",
                      stickerKind: kind,
                    });
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData("text/plain", kind);
                    }
                  }),
                  on("dragend", () => setActiveDrag(null)),
                ]}
              >
                {meta.glyph || "Tape"}
              </button>
            ))}
          </div>
        </div>

        <div
          id="adornment-easel-trash"
          class="adornment-easel-trash"
          data-active={trashActive ? "true" : "false"}
          data-hover={trashHover ? "true" : undefined}
          mix={[
            on("dragover", (e) => {
              const payload = getActiveDrag();
              if (!payload || payload.source !== "canvas") return;
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              setTrashHover(true);
            }),
            on("dragleave", () => {
              setTrashHover(false);
            }),
            on("drop", (e) => {
              setTrashHover(false);
              const payload = getActiveDrag();
              if (!payload || payload.source !== "canvas") return;
              e.preventDefault();
              e.stopPropagation();
              setActiveDrag(null);
              setTrashActive(false);
              payload.remove();
            }),
          ]}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M2.5 4h11M5.5 4V2.5h5V4M4 4l.7 9.5h6.6L12 4" />
          </svg>
          <span>Drop sticker to remove</span>
        </div>
      </aside>
    );
  };
}

/**
 * Mounts the Adornment Easel tray as a Remix 3 root — toggled by the toolbar "Easel" button.
 * Supports both drag-and-drop onto any image AND 1-click onto the selected image.
 */
export function mountAdornmentEasel(): void {
  if (document.getElementById("adornment-easel")) return;

  const host = document.createElement("div");
  host.id = "adornment-easel-root";
  document.body.appendChild(host);

  mountClientRoot(host, () => <AdornmentEasel />, { flush: true });
}
