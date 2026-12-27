import type { ProseComponentRendererContext } from "@harrhy/prose";
import { on, ref, type Handle } from "remix/component";
import {
  ProsePluginInput,
  closeAllGearPopovers,
  isFloatingPopoverOpenForId,
  openFloatingPopoverComponent,
  syncFloatingPopoverComponent,
} from "../../../client/prose-node-ui.tsx";
import type { ResolvedRisoImageLayout } from "../../../shared/component-layout.ts";
import {
  getSelectedImage,
  selectImageTarget,
  setEaselOpen,
  type SelectedImageTarget,
} from "./state.ts";

const ALIGN_OPTIONS = [
  { id: "left", label: "Left" },
  { id: "center", label: "Center" },
] as const;

const BORDER_OPTIONS = [
  { id: "", label: "None" },
  { id: "solid", label: "Solid" },
  { id: "dashed", label: "Dashed" },
  { id: "ridge", label: "Ridge" },
] as const;

const BORDER_SWATCHES = [
  { color: "cornflowerblue", label: "Cornflower" },
  { color: "rgb(98, 168, 229)", label: "Riso Sky" },
  { color: "#232329", label: "Ink" },
  { color: "rgb(241, 80, 96)", label: "Riso Coral" },
  { color: "#494566", label: "Plum" },
  { color: "seagreen", label: "Sea Green" },
] as const;

function RisoSettingsPopoverBody(
  handle: Handle<{
    dom: HTMLElement;
    props: Record<string, string>;
    layout: ResolvedRisoImageLayout;
    ctx: ProseComponentRendererContext;
    targetHandle: SelectedImageTarget;
  }>,
) {
  return () => {
    const { dom, props, layout, ctx, targetHandle } = handle.props;
    const {
      risoInk,
      adornment,
      label: labelText,
      caption: captionText,
      rotate: rotateDeg,
      borderStyle,
      borderColor,
    } = layout;

    return (
      <>
        <label class="riso-pop-field">
          <span>Caption</span>
          <ProsePluginInput
            className=""
            placeholder="Add caption…"
            value={captionText}
            autoFocus
            onChange={(val) => {
              const nextProps = { ...props };
              if (val.trim()) nextProps.caption = val.trim();
              else delete nextProps.caption;
              ctx.updateProps(nextProps);
            }}
          />
        </label>

        <label class="riso-pop-field">
          <span>Alt text</span>
          <ProsePluginInput
            className=""
            placeholder="Describe image…"
            value={props.alt ?? ""}
            onChange={(val) => {
              const nextProps = { ...props };
              if (val.trim()) nextProps.alt = val.trim();
              else delete nextProps.alt;
              ctx.updateProps(nextProps);
            }}
          />
        </label>

        <div class="riso-pop-field">
          <span>Width (px)</span>
          <div class="riso-pop-border-row">
            <ProsePluginInput
              className=""
              placeholder="Auto"
              value={props.width ?? ""}
              onChange={(val) => {
                const nextProps = { ...props };
                const n = Number(val.trim());
                if (val.trim() && Number.isFinite(n) && n > 0) {
                  nextProps.width = String(Math.round(n));
                } else {
                  delete nextProps.width;
                }
                ctx.updateProps(nextProps);
              }}
            />
            {(["120", "240", "400", ""] as const).map((preset) => (
              <button
                key={preset || "auto"}
                type="button"
                class="riso-foot-chip"
                data-active={String((props.width ?? "") === preset)}
                mix={on("click", () => {
                  const nextProps = { ...props };
                  if (preset) nextProps.width = preset;
                  else delete nextProps.width;
                  ctx.updateProps(nextProps);
                })}
              >
                {preset || "Auto"}
              </button>
            ))}
          </div>
        </div>

        <label class="riso-pop-field">
          <span>Corner label</span>
          <ProsePluginInput
            className=""
            placeholder="Optional badge…"
            value={labelText}
            onChange={(val) => {
              const nextProps = { ...props };
              if (val.trim()) nextProps.label = val.trim();
              else delete nextProps.label;
              ctx.updateProps(nextProps);
            }}
          />
        </label>

        <div class="riso-pop-field">
          <span>Align</span>
          <div class="riso-pop-border-row">
            {ALIGN_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                class="riso-foot-chip"
                data-active={String(layout.align === opt.id)}
                mix={on("click", () => {
                  const nextProps = { ...props };
                  if (opt.id === "center") nextProps.align = "center";
                  else delete nextProps.align;
                  ctx.updateProps(nextProps);
                })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div class="riso-pop-field">
          <span>Border</span>
          <div class="riso-pop-border-row">
            {BORDER_OPTIONS.map((opt) => (
              <button
                key={opt.id || "none"}
                type="button"
                class="riso-foot-chip"
                data-active={String(borderStyle === opt.id)}
                mix={on("click", () => {
                  const nextProps = { ...props };
                  if (!opt.id) {
                    delete nextProps.borderStyle;
                    delete nextProps.borderColor;
                    delete nextProps.borderWidth;
                  } else {
                    nextProps.borderStyle = opt.id;
                    if (!nextProps.borderColor) {
                      nextProps.borderColor = "cornflowerblue";
                    }
                    nextProps.borderWidth =
                      opt.id === "ridge" ? "1.25rem" : "2px";
                  }
                  ctx.updateProps(nextProps);
                })}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {borderStyle ? (
            <div class="riso-pop-swatches">
              {BORDER_SWATCHES.map((sw) => (
                <button
                  key={sw.color}
                  type="button"
                  class="riso-pop-swatch"
                  title={sw.label}
                  style={{ background: sw.color }}
                  data-active={String(
                    borderColor.toLowerCase() === sw.color.toLowerCase(),
                  )}
                  mix={on("click", () => {
                    ctx.updateProps({ ...props, borderColor: sw.color });
                  })}
                />
              ))}
            </div>
          ) : null}
        </div>

        {adornment || risoInk || rotateDeg !== 0 ? (
          <div class="riso-pop-chips">
            {rotateDeg !== 0 ? (
              <button
                type="button"
                class="riso-foot-chip"
                title="Reset tilt to 0°"
                mix={on("click", () => {
                  const nextProps = { ...props };
                  delete nextProps.rotate;
                  ctx.updateProps(nextProps);
                })}
              >
                {`tilt ${rotateDeg.toFixed(1).replace(/\.0$/, "")}° ×`}
              </button>
            ) : null}
            {adornment ? (
              <button
                type="button"
                class="riso-foot-chip"
                title="Remove frame"
                mix={on("click", () => {
                  const nextProps = { ...props };
                  delete nextProps.adornment;
                  ctx.updateProps(nextProps);
                })}
              >
                {`${adornment} ×`}
              </button>
            ) : null}
            {risoInk ? (
              <button
                type="button"
                class="riso-foot-chip"
                title="Remove riso ink"
                mix={on("click", () => {
                  const nextProps = { ...props };
                  delete nextProps.riso;
                  ctx.updateProps(nextProps);
                })}
              >
                {`riso:${risoInk} ×`}
              </button>
            ) : null}
          </div>
        ) : null}

        <div class="riso-pop-actions">
          {ctx.pickAsset ? (
            <button
              type="button"
              class="riso-foot-btn"
              mix={on("click", () => {
                closeAllGearPopovers();
                ctx.pickAsset?.((url, name) => {
                  ctx.updateProps({
                    ...props,
                    src: url,
                    alt: props.alt || name,
                  });
                });
              })}
            >
              Replace
            </button>
          ) : null}

          {typeof document !== "undefined" &&
          document.getElementById("adornment-easel-host") ? (
            <button
              type="button"
              class="riso-foot-btn"
              mix={on("click", () => {
                selectImageTarget(targetHandle);
                setEaselOpen(true);
                closeAllGearPopovers();
              })}
            >
              Easel
            </button>
          ) : null}

          <button
            type="button"
            class="riso-foot-btn riso-foot-danger"
            mix={on("click", () => {
              closeAllGearPopovers();
              if (getSelectedImage()?.dom === dom) selectImageTarget(null);
              ctx.deleteNode();
            })}
          >
            Delete
          </button>
        </div>
      </>
    );
  };
}

export function RisoGearSettings(
  handle: Handle<{
    dom: HTMLElement;
    getStage: () => HTMLElement | null;
    props: Record<string, string>;
    layout: ResolvedRisoImageLayout;
    ctx: ProseComponentRendererContext;
    targetHandle: SelectedImageTarget;
  }>,
) {
  let gearBtnEl: HTMLButtonElement | null = null;
  let popoverOpen = false;
  const popoverId = `riso-pop-${handle.id}`;

  handle.signal.addEventListener("abort", () => {
    if (isFloatingPopoverOpenForId(popoverId)) {
      closeAllGearPopovers();
    }
  });

  return () => {
    const { dom, getStage, props, layout, ctx, targetHandle } = handle.props;

    const renderPopover = () => (
      <RisoSettingsPopoverBody
        dom={dom}
        props={props}
        layout={layout}
        ctx={ctx}
        targetHandle={targetHandle}
      />
    );

    if (popoverOpen) {
      handle.queueTask(() => {
        if (isFloatingPopoverOpenForId(popoverId)) {
          syncFloatingPopoverComponent(popoverId, {
            anchor: gearBtnEl,
            avoid: getStage(),
            renderContent: renderPopover,
          });
        }
      });
    }

    return (
      <div class="riso-gear-wrap">
        <button
          type="button"
          class="riso-gear-btn"
          title="Image settings"
          aria-label="Image settings"
          aria-expanded={popoverOpen}
          mix={[
            ref((node) => {
              gearBtnEl = node as HTMLButtonElement;
            }),
            on("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              selectImageTarget(targetHandle);
              if (isFloatingPopoverOpenForId(popoverId)) {
                closeAllGearPopovers();
                return;
              }
              const stageEl = getStage();
              if (!gearBtnEl || !stageEl) return;
              popoverOpen = true;
              dom.dataset.optionsOpen = "true";
              void handle.update();
              openFloatingPopoverComponent({
                id: popoverId,
                anchor: gearBtnEl,
                avoid: stageEl,
                className: "riso-gear-popover",
                renderContent: renderPopover,
                onClose: () => {
                  popoverOpen = false;
                  delete dom.dataset.optionsOpen;
                  if (!handle.signal.aborted) {
                    void handle.update();
                  }
                },
              });
            }),
          ]}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="8" cy="8" r="2.2" />
            <path d="M13.2 8a5.2 5.2 0 0 0-.1-.9l1.3-1-1.2-2.1-1.5.6a5.1 5.1 0 0 0-1.5-.9L10 2H7.6l-.2 1.7a5.1 5.1 0 0 0-1.5.9l-1.5-.6-1.2 2.1 1.3 1a5.2 5.2 0 0 0 0 1.8l-1.3 1 1.2 2.1 1.5-.6a5.1 5.1 0 0 0 1.5.9L7.6 14H10l.2-1.7a5.1 5.1 0 0 0 1.5-.9l1.5.6 1.2-2.1-1.3-1c.1-.3.1-.6.1-.9Z" />
          </svg>
        </button>
      </div>
    );
  };
}
