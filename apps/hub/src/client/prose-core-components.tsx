import type {
  ProseComponentRenderer,
  ProseComponentRendererContext,
} from "@harrhy/prose";
import { css, on, ref, type Handle } from "remix/component";
import { parseYouTubeInput } from "../shared/sites.ts";
import {
  ProsePluginHeader,
  ProsePluginInput,
  closeAllGearPopovers,
  isFloatingPopoverOpenForId,
  mountProseNodeComponent,
  openFloatingPopoverComponent,
  syncFloatingPopoverComponent,
} from "./prose-node-ui.tsx";

const plainLinkBtnStyle = css({
  textDecoration: "none",
});

function YouTubePopoverBody(
  handle: Handle<{
    watchUrl: string;
    props: Record<string, string>;
    ctx: ProseComponentRendererContext;
  }>,
) {
  return () => {
    const { watchUrl, props, ctx } = handle.props;
    const displayTitle =
      props.title && props.title.trim().toLowerCase() !== "youtube video player"
        ? props.title
        : "";

    return (
      <>
        <label class="riso-pop-field">
          <span>YouTube link or ID</span>
          <ProsePluginInput
            className=""
            placeholder="youtube.com/watch?v=…"
            value={watchUrl}
            onChange={(val) => {
              const parsed = parseYouTubeInput(val);
              if (!parsed) return;
              const nextProps: Record<string, string> = {
                ...props,
                id: parsed.id,
              };
              delete nextProps.url;
              if (parsed.start) {
                nextProps.start = String(parsed.start);
              } else {
                delete nextProps.start;
              }
              ctx.updateProps(nextProps);
            }}
          />
        </label>

        <label class="riso-pop-field">
          <span>Title (optional)</span>
          <ProsePluginInput
            className=""
            placeholder="Optional heading above video…"
            value={displayTitle}
            onChange={(val) => {
              ctx.updateProps({ ...props, title: val.trim() });
            }}
          />
        </label>

        <label class="riso-pop-field">
          <span>Credit (optional)</span>
          <ProsePluginInput
            className=""
            placeholder="Directed by…"
            value={props.credit ?? ""}
            onChange={(val) => {
              ctx.updateProps({ ...props, credit: val.trim() });
            }}
          />
        </label>

        <div class="riso-pop-actions">
          <a
            class="riso-foot-btn"
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            mix={plainLinkBtnStyle}
          >
            YouTube ↗
          </a>
          <button
            type="button"
            class="riso-foot-btn riso-foot-danger"
            mix={on("click", (e) => {
              e.stopPropagation();
              closeAllGearPopovers();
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

function YouTubeNodeView(
  handle: Handle<{
    ctx: ProseComponentRendererContext;
  }>,
) {
  let playingKey: string | null = null;
  let invalid = false;
  let emptyInputEl: HTMLInputElement | null = null;
  let stageEl: HTMLDivElement | null = null;
  let gearBtnEl: HTMLButtonElement | null = null;
  let popoverOpen = false;
  const popoverId = `yt-pop-${handle.id}`;

  handle.signal.addEventListener("abort", () => {
    if (isFloatingPopoverOpenForId(popoverId)) {
      closeAllGearPopovers();
    }
  });

  return () => {
    const { ctx } = handle.props;
    const props = { ...ctx.props };
    const yt = parseYouTubeInput(props.id || props.url);

    if (!yt) {
      if (popoverOpen && isFloatingPopoverOpenForId(popoverId)) {
        closeAllGearPopovers();
      }
      popoverOpen = false;

      const submit = (rawVal: string) => {
        const parsed = parseYouTubeInput(rawVal);
        if (!parsed) {
          invalid = true;
          void handle.update().then(() => {
            emptyInputEl?.focus();
          });
          return;
        }
        invalid = false;
        const nextProps: Record<string, string> = {
          ...props,
          id: parsed.id,
        };
        delete nextProps.url;
        if (parsed.start) {
          nextProps.start = String(parsed.start);
        } else {
          delete nextProps.start;
        }
        ctx.updateProps(nextProps);
      };

      return (
        <div class="yt-empty-bar">
          <span class="yt-empty-badge">▶ YouTube</span>
          <input
            type="text"
            class="yt-empty-input"
            placeholder="Paste a YouTube link or video ID…"
            defaultValue={props.id || props.url || ""}
            aria-invalid={invalid ? "true" : undefined}
            mix={[
              ref((node) => {
                emptyInputEl = node as HTMLInputElement;
              }),
              on("keydown", (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit((e.currentTarget as HTMLInputElement).value);
                }
              }),
              on("paste", (e) => {
                const inp = e.currentTarget as HTMLInputElement;
                queueMicrotask(() => {
                  if (parseYouTubeInput(inp.value)) submit(inp.value);
                });
              }),
            ]}
          />
          <button
            type="button"
            class="riso-foot-btn"
            mix={on("click", () => submit(emptyInputEl?.value ?? ""))}
          >
            Embed
          </button>
          <button
            type="button"
            class="riso-foot-btn riso-foot-danger"
            title="Remove"
            mix={on("click", () => ctx.deleteNode())}
          >
            ×
          </button>
        </div>
      );
    }

    const startSec = props.start ? Number(props.start) : yt.start;
    const embedSrc =
      startSec && Number.isFinite(startSec) && startSec > 0
        ? `https://www.youtube-nocookie.com/embed/${yt.id}?start=${Math.floor(startSec)}&autoplay=1`
        : `https://www.youtube-nocookie.com/embed/${yt.id}?autoplay=1`;
    const currentVideoKey = `${yt.id}:${startSec ?? 0}`;
    const isPlaying = playingKey === currentVideoKey;

    const renderPopover = () => (
      <YouTubePopoverBody watchUrl={yt.watchUrl} props={props} ctx={ctx} />
    );

    if (popoverOpen) {
      handle.queueTask(() => {
        if (isFloatingPopoverOpenForId(popoverId)) {
          syncFloatingPopoverComponent(popoverId, {
            anchor: gearBtnEl,
            avoid: stageEl,
            renderContent: renderPopover,
          });
        }
      });
    }

    const customTitle =
      props.title && props.title.trim().toLowerCase() !== "youtube video player"
        ? props.title
        : "";

    return (
      <>
        {customTitle ? <div class="yt-title-static">{customTitle}</div> : null}

        <div
          class="yt-canvas-stage"
          mix={ref((node) => {
            stageEl = node as HTMLDivElement;
          })}
        >
          {isPlaying ? (
            <iframe
              class="yt-iframe"
              src={embedSrc}
              title={props.title || "YouTube video"}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
            />
          ) : (
            <>
              <img
                class="yt-thumb"
                src={yt.thumbnailUrl}
                alt={props.title || "YouTube video"}
                draggable={false}
              />
              <button
                type="button"
                class="yt-play-btn"
                aria-label="Play YouTube video"
                mix={on("click", (e) => {
                  e.stopPropagation();
                  playingKey = currentVideoKey;
                  void handle.update();
                })}
              >
                <svg
                  width="46"
                  height="32"
                  viewBox="0 0 68 48"
                  aria-hidden="true"
                >
                  <path
                    d="M66.52 7.74c-.78-2.93-2.49-5.41-5.42-6.19C55.79.13 34 0 34 0S12.21.13 6.9 1.55c-2.93.78-4.63 3.26-5.42 6.19C.06 13.05 0 24 0 24s.06 10.95 1.48 16.26c.78 2.93 2.49 5.41 5.42 6.19C12.21 47.87 34 48 34 48s21.79-.13 27.1-1.55c2.93-.78 4.64-3.26 5.42-6.19C67.94 34.95 68 24 68 24s-.06-10.95-1.48-16.26z"
                    fill="#ff0000"
                  />
                  <path d="M45 24L27 14v20" fill="#ffffff" />
                </svg>
              </button>
            </>
          )}

          <div class="riso-gear-wrap yt-gear-wrap">
            <button
              type="button"
              class="riso-gear-btn"
              title="Video settings"
              aria-label="Video settings"
              aria-expanded={popoverOpen}
              mix={[
                ref((node) => {
                  gearBtnEl = node as HTMLButtonElement;
                }),
                on("click", (e) => {
                  e.stopPropagation();
                  if (isFloatingPopoverOpenForId(popoverId)) {
                    closeAllGearPopovers();
                    return;
                  }
                  if (!gearBtnEl || !stageEl) return;
                  popoverOpen = true;
                  void handle.update();
                  openFloatingPopoverComponent({
                    id: popoverId,
                    anchor: gearBtnEl,
                    avoid: stageEl,
                    className: "riso-gear-popover yt-gear-popover",
                    renderContent: renderPopover,
                    onClose: () => {
                      popoverOpen = false;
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
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="2.2" />
                <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
              </svg>
            </button>
          </div>
        </div>

        {props.credit ? (
          <div class="riso-caption-static">{props.credit}</div>
        ) : null}
      </>
    );
  };
}

function AudioEmbedNodeView(
  handle: Handle<{
    ctx: ProseComponentRendererContext;
  }>,
) {
  return () => {
    const { ctx } = handle.props;
    const props = { ...ctx.props };
    if (parseYouTubeInput(props.url)) {
      return <YouTubeNodeView ctx={ctx} />;
    }

    return (
      <>
        <ProsePluginHeader
          pillText="Audio Embed"
          subtitle={props.title || "SoundCloud or Bandcamp"}
          onDelete={ctx.deleteNode}
        />
        <div class="prose-plugin-controls">
          <div class="prose-plugin-row">
            <ProsePluginInput
              placeholder="Title (optional)"
              value={props.title ?? ""}
              onChange={(val) => ctx.updateProps({ ...props, title: val })}
            />
            <ProsePluginInput
              placeholder="Embed URL (SoundCloud / Bandcamp)"
              value={props.url ?? ""}
              onChange={(val) => ctx.updateProps({ ...props, url: val })}
            />
            <ProsePluginInput
              placeholder="Credit (optional)"
              value={props.credit ?? ""}
              onChange={(val) => ctx.updateProps({ ...props, credit: val })}
            />
          </div>
        </div>
      </>
    );
  };
}

const renderYouTubeNode: ProseComponentRenderer = (dom, ctx) => {
  dom.classList.add("prose-component-youtube");
  return mountProseNodeComponent(dom, <YouTubeNodeView ctx={ctx} />);
};

const renderAudioEmbedNode: ProseComponentRenderer = (dom, ctx) => {
  dom.classList.toggle(
    "prose-component-youtube",
    Boolean(parseYouTubeInput(ctx.props.url)),
  );
  return mountProseNodeComponent(dom, <AudioEmbedNodeView ctx={ctx} />);
};

export const CORE_PROSE_COMPONENT_RENDERERS: Record<
  string,
  ProseComponentRenderer
> = {
  YouTube: renderYouTubeNode,
  AudioEmbed: renderAudioEmbedNode,
};
