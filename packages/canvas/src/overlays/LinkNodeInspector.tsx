import { sanitizeHttpUrl } from "@harrhy/orbit/std";
import { on, type Handle } from "remix/component";
import { displaySiteName } from "../canvas.tsx";
import {
  cleanLinkUrl,
  sanitizePreviewImageUrl,
  sanitizePreviewVideoUrl,
  type BoardLinkPreview,
  type JsonCanvasLinkNode,
} from "../json-canvas.ts";
import { embedForUrl } from "./embed.ts";

export function LinkNodeInspector(
  handle: Handle<{
    node: JsonCanvasLinkNode;
    preview: BoardLinkPreview | undefined;
    loading: boolean;
    autoExpandEmbed: boolean;
    canRefresh: boolean;
    onRefresh?: (node: JsonCanvasLinkNode) => Promise<void>;
    onChangeUrl: (nextUrl: string) => void;
    onDelete: (id: string) => void;
    onValidationError?: (message: string) => void;
  }>,
) {
  let embedExpanded = handle.props.autoExpandEmbed;
  let embedOpenedOnce = handle.props.autoExpandEmbed;
  let sawAutoExpand = handle.props.autoExpandEmbed;
  let refreshing = false;
  let imageBroken = false;
  let lastImageUrl = sanitizePreviewImageUrl(handle.props.preview?.imageUrl);
  let urlDraft = sanitizeHttpUrl(handle.props.node.url) ?? "";
  let lastCommittedUrl = handle.props.node.url;

  function commitUrl() {
    const { node, onChangeUrl, onValidationError } = handle.props;
    const currentSafeUrl = sanitizeHttpUrl(node.url) ?? "";
    const raw = urlDraft.trim();
    if (!raw) {
      urlDraft = currentSafeUrl;
      handle.update();
      return;
    }
    const sanitized = sanitizeHttpUrl(raw, { defaultHttps: true });
    if (!sanitized) {
      onValidationError?.("Enter a valid http:// or https:// URL.");
      urlDraft = currentSafeUrl;
      handle.update();
      return;
    }
    const cleaned = sanitizeHttpUrl(cleanLinkUrl(sanitized)) ?? sanitized;
    urlDraft = cleaned;
    lastCommittedUrl = cleaned;
    handle.update();
    if (cleaned !== node.url) {
      onChangeUrl(cleaned);
    }
  }

  return () => {
    const {
      node,
      preview,
      loading,
      autoExpandEmbed,
      canRefresh,
      onRefresh,
      onDelete,
    } = handle.props;

    if (autoExpandEmbed && !sawAutoExpand) {
      sawAutoExpand = true;
      embedExpanded = true;
      embedOpenedOnce = true;
    } else if (!autoExpandEmbed) {
      sawAutoExpand = false;
    }

    const safeNodeUrl = sanitizeHttpUrl(node.url);
    const safeImageUrl = sanitizePreviewImageUrl(preview?.imageUrl);
    const safeVideoUrl = sanitizePreviewVideoUrl(preview?.videoUrl);

    if (safeImageUrl !== lastImageUrl) {
      lastImageUrl = safeImageUrl;
      imageBroken = false;
    }
    if (node.url !== lastCommittedUrl) {
      lastCommittedUrl = node.url;
      urlDraft = safeNodeUrl ?? "";
    }

    const site = displaySiteName(safeNodeUrl ?? "", preview?.siteName);
    const embed = safeNodeUrl ? embedForUrl(safeNodeUrl) : null;
    const isBusy = refreshing || loading;

    return (
      <>
        {safeVideoUrl ? (
          <video
            class="hb-inspector-video"
            controls
            playsInline
            preload="none"
            src={safeVideoUrl}
            poster={safeImageUrl ?? undefined}
          />
        ) : safeImageUrl && !imageBroken ? (
          <img
            class="hb-inspector-preview"
            src={safeImageUrl}
            alt={site}
            referrerPolicy="no-referrer"
            mix={on("error", () => {
              imageBroken = true;
              handle.update();
            })}
          />
        ) : null}

        <div class="hb-inspector-actions">
          {safeNodeUrl ? (
            <a
              class="hb-inspector-open"
              href={safeNodeUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open original ↗
            </a>
          ) : null}
          {canRefresh && onRefresh && safeNodeUrl ? (
            <button
              type="button"
              class="hb-inspector-btn"
              data-board-refresh-preview="1"
              disabled={isBusy}
              mix={on("click", async () => {
                if (refreshing) return;
                refreshing = true;
                handle.update();
                try {
                  await onRefresh(handle.props.node);
                } finally {
                  refreshing = false;
                  if (!handle.signal.aborted) handle.update();
                }
              })}
            >
              {isBusy ? "Refreshing…" : "Refresh preview"}
            </button>
          ) : null}
        </div>

        <span class="hb-link-site">{site}</span>
        <h3 class="hb-inspector-title">
          {site === "Twitter"
            ? "Post"
            : preview?.title || (safeNodeUrl ?? "").replace(/^https?:\/\//, "")}
        </h3>
        {preview?.description ? (
          <p class="hb-inspector-desc">{preview.description}</p>
        ) : null}

        {embed ? (
          <>
            <button
              type="button"
              class="hb-inspector-btn"
              data-board-embed-toggle="1"
              mix={on("click", () => {
                embedExpanded = !embedExpanded;
                if (embedExpanded) embedOpenedOnce = true;
                handle.update();
              })}
            >
              {`${embedExpanded ? "Hide" : "Play"} ${embed.title}`}
            </button>
            {embedOpenedOnce ? (
              <iframe
                class="hb-inspector-embed"
                data-aspect={embed.aspect}
                hidden={!embedExpanded}
                title={embed.title}
                src={embed.url}
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="fullscreen; encrypted-media; picture-in-picture"
              />
            ) : null}
          </>
        ) : null}

        <div class="hb-inspector-field">
          <label class="hb-inspector-label">URL</label>
          <input
            type="url"
            class="hb-inspector-input"
            value={urlDraft}
            placeholder="https://…"
            mix={[
              on("input", (e) => {
                urlDraft = (e.currentTarget as HTMLInputElement).value;
                handle.update();
              }),
              on("keydown", (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }),
              on("blur", commitUrl),
            ]}
          />
        </div>

        <div class="hb-inspector-props">
          <div class="hb-inspector-row">
            <span>Board size</span>
            <strong data-board-inspector-size="1">
              {`${Math.round(node.width)} × ${Math.round(node.height)} px`}
            </strong>
          </div>
        </div>

        <button
          type="button"
          class="hb-inspector-danger"
          mix={on("click", () => onDelete(node.id))}
        >
          Remove link
        </button>
      </>
    );
  };
}
