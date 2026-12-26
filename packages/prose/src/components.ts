import {
  Fragment,
  createElement as h,
  css,
  on,
  ref,
  type Handle,
} from "remix/component";
import {
  encodeProseAssetSrc,
  isVideoFilename,
  parseComponentFence,
  parseMediaSize,
} from "./markdown.ts";

const inlineZeroFlexStyle = css({
  flex: 0,
});

const mediaSliderStyle = css({
  width: "92px",
});

const mediaLockLabelStyle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.2rem",
});

export interface RawHtmlNodeViewProps {
  raw: string;
  onChangeRaw: (nextRaw: string) => void;
}

export function RawHtmlNodeView(handle: Handle<RawHtmlNodeViewProps>) {
  let editing = false;
  let textareaEl: HTMLTextAreaElement | null = null;

  return () => {
    const { raw, onChangeRaw } = handle.props;
    if (editing) {
      handle.queueTask(() => {
        if (
          textareaEl &&
          document.activeElement !== textareaEl &&
          textareaEl.value !== raw
        ) {
          textareaEl.value = raw;
        }
      });
    }

    return h(
      Fragment,
      undefined,
      h("pre", { class: "prose-raw-html-preview" }, h("code", undefined, raw)),
      h(
        "div",
        { class: "prose-raw-html-bar" },
        h("span", { class: "prose-pill" }, "HTML"),
        h(
          "button",
          {
            type: "button",
            class: "prose-mini-btn",
            mix: on<HTMLButtonElement>("click", (e) => {
              e.preventDefault();
              e.stopPropagation();
              editing = !editing;
              void handle.update();
            }),
          },
          editing ? "Done" : "Edit HTML",
        ),
      ),
      editing
        ? h("textarea", {
            class: "prose-raw-html-input",
            rows: Math.max(3, raw.split("\n").length + 1),
            defaultValue: raw,
            mix: [
              ref<HTMLTextAreaElement>((node) => {
                textareaEl = node;
              }),
              on<HTMLTextAreaElement>("change", (e) => {
                onChangeRaw(e.currentTarget.value);
              }),
            ],
          })
        : null,
    );
  };
}

export interface GardenComponentNodeViewProps {
  name: string;
  props: Record<string, string>;
  siteId: string;
  showYamlToggle: boolean;
  onUpdateAttrs: (nextName: string, nextProps: Record<string, string>) => void;
}

const FEED_SOURCES = ["devblog", "linkblog", "posts"] as const;

export function GardenComponentNodeView(
  handle: Handle<GardenComponentNodeViewProps>,
) {
  let editingYaml = false;
  let yamlTextareaEl: HTMLTextAreaElement | null = null;
  let limitInputEl: HTMLInputElement | null = null;

  return () => {
    const { name, props, siteId, showYamlToggle, onUpdateAttrs } = handle.props;
    const yamlValue = [
      name,
      ...Object.entries(props).map(([k, v]) => `${k}: ${v}`),
    ].join("\n");

    handle.queueTask(() => {
      if (
        yamlTextareaEl &&
        document.activeElement !== yamlTextareaEl &&
        yamlTextareaEl.value !== yamlValue
      ) {
        yamlTextareaEl.value = yamlValue;
      }
      const expectedLimit = props.limit ?? "5";
      if (
        limitInputEl &&
        document.activeElement !== limitInputEl &&
        limitInputEl.value !== expectedLimit
      ) {
        limitInputEl.value = expectedLimit;
      }
    });

    const summaryText =
      name === "Mug"
        ? "3D spinning tea mug"
        : name === "NowPlaying"
          ? "Last.fm currently playing track"
          : name === "Letterbird"
            ? "Contact form embed"
            : Object.entries(props)
                .map(([k, v]) => `${k}: ${v}`)
                .join(" · ");

    return h(
      Fragment,
      undefined,
      name === "Project"
        ? h(
            Fragment,
            undefined,
            props.image
              ? h("img", {
                  class: "prose-project-thumb",
                  src: encodeProseAssetSrc(props.image, siteId),
                  alt: "",
                })
              : null,
            h(
              "div",
              { class: "prose-project-meta" },
              h(
                "div",
                { class: "prose-project-head" },
                h("span", { class: "prose-pill" }, "Project"),
                h("strong", undefined, props.name || "Untitled project"),
              ),
              props.description
                ? h("div", { class: "prose-project-desc" }, props.description)
                : null,
              h(
                "div",
                { class: "prose-project-foot" },
                [props.date, props.link].filter(Boolean).join(" · "),
              ),
            ),
          )
        : h(
            Fragment,
            undefined,
            h("span", { class: "prose-pill" }, name),
            name === "Feed" || name === "FeedTree"
              ? h(
                  Fragment,
                  undefined,
                  h(
                    "select",
                    {
                      class: "prose-inline-select",
                      value: props.source ?? "linkblog",
                      mix: on<HTMLElement, "change">("change", (e) => {
                        const source = (
                          e.currentTarget as unknown as HTMLSelectElement
                        ).value;
                        onUpdateAttrs(name, { ...props, source });
                      }),
                    },
                    ...FEED_SOURCES.map((opt) =>
                      h("option", { key: opt, value: opt }, opt),
                    ),
                  ),
                  name === "Feed"
                    ? h(
                        Fragment,
                        undefined,
                        h(
                          "span",
                          {
                            class: "prose-component-summary",
                            mix: inlineZeroFlexStyle,
                          },
                          "limit",
                        ),
                        h("input", {
                          type: "number",
                          min: "1",
                          max: "50",
                          class: "prose-num",
                          defaultValue: props.limit ?? "5",
                          mix: [
                            ref<HTMLInputElement>((node) => {
                              limitInputEl = node;
                            }),
                            on<HTMLInputElement>("change", (e) => {
                              const nextLimit = e.currentTarget.value || "5";
                              onUpdateAttrs(name, {
                                ...props,
                                limit: nextLimit,
                              });
                            }),
                          ],
                        }),
                      )
                    : null,
                  h("span", { class: "prose-component-summary" }),
                )
              : h("span", { class: "prose-component-summary" }, summaryText),
          ),
      showYamlToggle
        ? h(
            Fragment,
            undefined,
            h(
              "button",
              {
                type: "button",
                class: "prose-mini-btn",
                mix: on<HTMLButtonElement>("click", (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  editingYaml = !editingYaml;
                  void handle.update();
                }),
              },
              editingYaml ? "Done" : name === "Project" ? "Edit" : "YAML",
            ),
            editingYaml
              ? h(
                  "div",
                  { class: "prose-component-editor" },
                  h("textarea", {
                    rows: Math.max(3, Object.keys(props).length + 2),
                    defaultValue: yamlValue,
                    mix: [
                      ref<HTMLTextAreaElement>((node) => {
                        yamlTextareaEl = node;
                      }),
                      on<HTMLTextAreaElement>("change", (e) => {
                        const parsed = parseComponentFence(
                          e.currentTarget.value.split("\n"),
                        );
                        onUpdateAttrs(parsed.name, parsed.props);
                      }),
                    ],
                  }),
                )
              : null,
          )
        : null,
    );
  };
}

export interface MediaEmbedNodeViewProps {
  filename: string;
  sizeSpec: string;
  siteId: string;
  onCommitSize: (nextSize: string) => void;
}

export function MediaEmbedNodeView(handle: Handle<MediaEmbedNodeViewProps>) {
  let locked = true;
  let aspectRatio = 1.5;
  let mediaEl: HTMLImageElement | HTMLVideoElement | null = null;
  let wInputEl: HTMLInputElement | null = null;
  let hInputEl: HTMLInputElement | null = null;
  let activeDragAbort: AbortController | null = null;

  handle.signal.addEventListener("abort", () => {
    activeDragAbort?.abort();
    activeDragAbort = null;
  });

  return () => {
    const { filename, sizeSpec, siteId, onCommitSize } = handle.props;
    const { width, height } = parseMediaSize(sizeSpec || undefined);
    const src = encodeProseAssetSrc(filename, siteId);
    const expectedW = width ? String(width) : "";
    const expectedH = height ? String(height) : "";

    handle.queueTask(() => {
      if (
        wInputEl &&
        document.activeElement !== wInputEl &&
        wInputEl.value !== expectedW
      ) {
        wInputEl.value = expectedW;
      }
      if (
        hInputEl &&
        document.activeElement !== hInputEl &&
        hInputEl.value !== expectedH
      ) {
        hInputEl.value = expectedH;
      }
    });

    const mediaStyle: Record<string, string> = {};
    if (width) mediaStyle.width = `${width}px`;
    if (height) mediaStyle.height = `${height}px`;

    const isVideo = isVideoFilename(filename);

    return h(
      Fragment,
      undefined,
      h(
        "div",
        { class: "prose-media-stage" },
        isVideo
          ? h("video", {
              class: "prose-media-el",
              src,
              controls: true,
              playsInline: true,
              preload: "metadata",
              style: mediaStyle,
              mix: [
                ref<HTMLVideoElement>((node) => {
                  mediaEl = node;
                }),
                on<HTMLVideoElement>("loadedmetadata", (e) => {
                  const vid = e.currentTarget;
                  if (vid.videoWidth && vid.videoHeight) {
                    aspectRatio = vid.videoWidth / vid.videoHeight;
                  }
                }),
              ],
            })
          : h("img", {
              class: "prose-media-el",
              src,
              alt: filename,
              loading: "lazy",
              style: mediaStyle,
              mix: [
                ref<HTMLImageElement>((node) => {
                  mediaEl = node;
                }),
                on<HTMLImageElement>("load", (e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth && img.naturalHeight) {
                    aspectRatio = img.naturalWidth / img.naturalHeight;
                  }
                }),
              ],
            }),
        h("div", {
          class: "prose-resize-handle",
          title: "Drag to resize",
          mix: on<HTMLDivElement, "pointerdown">("pointerdown", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!mediaEl) return;
            activeDragAbort?.abort();
            const dragAbort = new AbortController();
            activeDragAbort = dragAbort;

            const targetMedia = mediaEl;
            const startX = ev.clientX;
            const startW =
              targetMedia.getBoundingClientRect().width || width || 320;

            const onMove = (moveEv: PointerEvent) => {
              const nextW = Math.max(
                80,
                Math.min(900, Math.round(startW + (moveEv.clientX - startX))),
              );
              targetMedia.style.width = `${nextW}px`;
              if (!locked && height) {
                targetMedia.style.height = `${height}px`;
              } else {
                targetMedia.style.height = "";
              }
            };

            const onUp = () => {
              dragAbort.abort();
              if (activeDragAbort === dragAbort) activeDragAbort = null;
              const finalW = Math.max(
                80,
                Math.round(targetMedia.getBoundingClientRect().width),
              );
              onCommitSize(
                locked
                  ? String(finalW)
                  : `${finalW}x${Math.round(finalW / aspectRatio)}`,
              );
            };

            window.addEventListener("pointermove", onMove, {
              signal: dragAbort.signal,
            });
            window.addEventListener("pointerup", onUp, {
              signal: dragAbort.signal,
            });
            window.addEventListener("pointercancel", onUp, {
              signal: dragAbort.signal,
            });
          }),
        }),
      ),
      h(
        "div",
        { class: "prose-media-controls" },
        h("input", {
          type: "range",
          min: "80",
          max: "760",
          step: "10",
          value: String(width ?? 360),
          mix: [
            mediaSliderStyle,
            on<HTMLInputElement>("change", (e) => {
              onCommitSize(e.currentTarget.value);
            }),
          ],
        }),
        h("input", {
          type: "number",
          class: "prose-num",
          placeholder: "auto",
          defaultValue: expectedW,
          mix: [
            ref<HTMLInputElement>((node) => {
              wInputEl = node;
            }),
            on<HTMLInputElement>("change", (e) => {
              const w = Number(e.currentTarget.value);
              const hVal = hInputEl?.value ?? expectedH;
              if (!w) onCommitSize("");
              else onCommitSize(locked || !hVal ? String(w) : `${w}x${hVal}`);
            }),
          ],
        }),
        h("span", undefined, "×"),
        h("input", {
          type: "number",
          class: "prose-num",
          placeholder: "auto",
          defaultValue: expectedH,
          disabled: locked,
          mix: [
            ref<HTMLInputElement>((node) => {
              hInputEl = node;
            }),
            on<HTMLInputElement>("change", (e) => {
              const w =
                Number(wInputEl?.value) ||
                (mediaEl
                  ? Math.round(mediaEl.getBoundingClientRect().width)
                  : 0) ||
                width ||
                320;
              const nextH = Number(e.currentTarget.value);
              onCommitSize(nextH ? `${w}x${nextH}` : String(w));
            }),
          ],
        }),
        h(
          "label",
          { mix: mediaLockLabelStyle },
          h("input", {
            type: "checkbox",
            checked: locked,
            mix: on<HTMLInputElement>("change", (e) => {
              locked = e.currentTarget.checked;
              void handle.update();
            }),
          }),
          "Lock",
        ),
        h(
          "button",
          {
            type: "button",
            class: "prose-mini-btn",
            mix: on<HTMLButtonElement>("click", () => onCommitSize("")),
          },
          "Reset",
        ),
        h("span", { class: "prose-media-caption" }, filename),
      ),
    );
  };
}
