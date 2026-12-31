declare global {
  interface Window {
    _mediaFormat: Record<string, string>;
    _cmEditors: Record<string, any>;
    quickUploadMedia: (textareaId: string, fmt: string) => void;
    updateMediaButtons: (textareaId: string) => void;
    insertMediaSnippet: (textareaId: string, type: string) => void;
  }
}

type UploadState = "idle" | "pending" | "success" | "error";
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const uploads = new WeakMap<HTMLElement, UploadState>();
const activeXhrs = new WeakMap<HTMLElement, XMLHttpRequest>();

function formatMB(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractErrorMessage(xhr: XMLHttpRequest): string {
  const status = xhr.status;
  const raw = (xhr.responseText || "").trim();
  const isHtml = /^<!doctype|^<html/i.test(raw);
  if (raw && !isHtml && raw.length <= 200) {
    return `${raw} (HTTP ${status})`;
  }
  if (status === 413) return "File is too large (max 100 MB).";
  if (status === 415) return "Unsupported file type.";
  if (status === 401 || status === 403)
    return "Please sign in again to upload.";
  if (status >= 500) return `Server error while saving (HTTP ${status}).`;
  return status
    ? `Upload failed (HTTP ${status}).`
    : "Network error during upload.";
}

function quickUploadMedia(textareaId: string, fmt: string): void {
  const fileInput = document.getElementById(
    "media-upload-file-" + textareaId,
  ) as HTMLInputElement | null;
  const picker = document.getElementById("media-picker-" + textareaId);
  if (!picker || (uploads.get(picker) ?? "idle") === "pending") return;
  const status = document.getElementById("media-upload-status-" + textareaId);
  const progress = document.getElementById(
    "media-upload-progress-" + textareaId,
  ) as HTMLProgressElement | null;
  if (!fileInput || !fileInput.files?.length) {
    if (status) status.textContent = "Please select a file first.";
    return;
  }
  const file = fileInput.files[0]!;
  if (file.size <= 0) {
    if (status) status.textContent = "Selected file is empty.";
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    picker.dataset.state = "error";
    if (status) {
      status.textContent = `File is ${formatMB(file.size)} (max ${formatMB(MAX_UPLOAD_BYTES)}).`;
    }
    return;
  }

  const button = picker.querySelector<HTMLButtonElement>(
    "[data-upload-button]",
  );
  const cancelBtn = picker.querySelector<HTMLButtonElement>(
    "[data-upload-cancel]",
  );
  uploads.set(picker, "pending");
  picker.dataset.state = "pending";
  picker.setAttribute("aria-busy", "true");
  if (button) button.disabled = true;
  if (fileInput) fileInput.disabled = true;
  if (cancelBtn) cancelBtn.hidden = false;
  if (progress) {
    progress.hidden = false;
    progress.value = 0;
  }
  if (status) status.textContent = `Uploading 0% (0 / ${formatMB(file.size)})…`;

  const formData = new FormData();
  formData.append("file", file);
  formData.append("picker_textarea_id", textareaId);
  formData.append("picker_format", fmt);

  const xhr = new XMLHttpRequest();
  activeXhrs.set(picker, xhr);

  const cleanup = () => {
    activeXhrs.delete(picker);
    picker.setAttribute("aria-busy", "false");
    if (button) button.disabled = false;
    if (fileInput) fileInput.disabled = false;
    if (cancelBtn) cancelBtn.hidden = true;
    if (progress) progress.hidden = true;
  };

  const onCancel = () => {
    if (activeXhrs.get(picker) === xhr) {
      xhr.abort();
    }
  };
  cancelBtn?.addEventListener("click", onCancel, { once: true });

  xhr.upload.addEventListener("progress", (ev) => {
    if (!ev.lengthComputable) {
      if (status) status.textContent = `Uploading ${formatMB(ev.loaded)}…`;
      return;
    }
    const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
    if (progress) progress.value = pct;
    if (status) {
      status.textContent =
        pct >= 100
          ? `Saving ${formatMB(file.size)}…`
          : `Uploading ${pct}% (${formatMB(ev.loaded)} / ${formatMB(ev.total)})…`;
    }
  });

  xhr.addEventListener("load", () => {
    cancelBtn?.removeEventListener("click", onCancel);
    if (xhr.status >= 200 && xhr.status < 300) {
      uploads.set(picker, "success");
      cleanup();
      if (document.getElementById("media-picker-" + textareaId) !== picker)
        return;
      picker.outerHTML = xhr.responseText;
      const updated = document.getElementById("media-picker-" + textareaId);
      if (updated) {
        updated.dataset.state = "success";
        updateMediaButtons(textareaId);
      }
      const message = document.getElementById(
        "media-upload-status-" + textareaId,
      );
      if (message) message.textContent = `Uploaded ${formatMB(file.size)}.`;
    } else {
      uploads.set(picker, "error");
      picker.dataset.state = "error";
      cleanup();
      if (status) status.textContent = extractErrorMessage(xhr);
    }
  });

  xhr.addEventListener("error", () => {
    cancelBtn?.removeEventListener("click", onCancel);
    uploads.set(picker, "error");
    picker.dataset.state = "error";
    cleanup();
    if (status)
      status.textContent =
        "Upload interrupted (network error or file rejected).";
  });

  xhr.addEventListener("abort", () => {
    cancelBtn?.removeEventListener("click", onCancel);
    uploads.set(picker, "idle");
    picker.dataset.state = "idle";
    cleanup();
    if (status) status.textContent = "Upload cancelled.";
  });

  xhr.open("POST", "/api/media/quick-upload");
  xhr.send(formData);
}

function updateMediaButtons(textareaId: string): void {
  const sel = document.getElementById("media-select-" + textareaId);
  if (!(sel instanceof HTMLSelectElement)) return;
  const opt = sel.options[sel.selectedIndex];
  const mime = opt?.dataset.mime || "";
  const wrap = document.getElementById("media-buttons-" + textareaId);
  if (!wrap) return;
  const isImg = mime.startsWith("image/");
  const isVid = mime.startsWith("video/");
  const isAud = mime.startsWith("audio/");
  const show = (cls: string, visible: boolean) => {
    const el = wrap.querySelector(cls) as HTMLElement | null;
    if (el) el.style.display = visible ? "" : "none";
  };
  show(".media-btn-img", isImg);
  show(".media-btn-linked-img", isImg);
  show(".media-btn-video", isVid);
  show(".media-btn-audio", isAud);
}

export function resolveMediaFormat(textareaId: string): string {
  const ta = document.getElementById(textareaId);
  const form = ta?.closest("form");
  const formSelect = form?.querySelector(
    'select[name="content_format"]',
  ) as HTMLSelectElement | null;
  if (formSelect?.value) return formSelect.value;
  const formRadio = form?.querySelector(
    'input[name="content_format"]:checked',
  ) as HTMLInputElement | null;
  if (formRadio?.value) return formRadio.value;
  const picker = document.getElementById("media-picker-" + textareaId);
  const pickerFormat =
    picker?.dataset.mediaFormat ||
    (picker?.querySelector("[data-media-format]") as HTMLElement | null)
      ?.dataset.mediaFormat;
  if (pickerFormat) return pickerFormat;
  return window["_mediaFormat"]?.[textareaId] || "html";
}

export function formatMediaSnippet(
  fmt: string,
  type: string,
  path: string,
  alt: string,
  label: string,
): string {
  if (fmt === "bbcode") {
    if (type === "img") return `[img]${path}[/img]`;
    if (type === "linked-img") return `[url=${path}][img]${path}[/img][/url]`;
    if (type === "video") return `[video]${path}[/video]`;
    if (type === "audio") return `[audio]${path}[/audio]`;
    return `[url=${path}]${label.trim() || "download"}[/url]`;
  }
  if (fmt === "markdown") {
    if (type === "img") return `![${alt}](${path})`;
    if (type === "linked-img") return `[![${alt}](${path})](${path})`;
    if (type === "video") return `<video controls src="${path}"></video>`;
    if (type === "audio") return `<audio controls src="${path}"></audio>`;
    return `[${label.trim() || "download"}](${path})`;
  }
  if (type === "img") return `<img src="${path}" alt="${alt}" />`;
  if (type === "linked-img")
    return `<a href="${path}"><img src="${path}" alt="${alt}" /></a>`;
  if (type === "video") return `<video controls src="${path}"></video>`;
  if (type === "audio") return `<audio controls src="${path}"></audio>`;
  return `<a href="${path}">download</a>`;
}

function insertMediaSnippet(textareaId: string, type: string): void {
  const sel = document.getElementById("media-select-" + textareaId);
  if (!(sel instanceof HTMLSelectElement)) return;
  const path = "/uploads/" + sel.value;
  const opt = sel.options[sel.selectedIndex];
  const alt = opt?.dataset.alt || "";
  const label = opt?.text || "";
  const fmt = resolveMediaFormat(textareaId);
  const snippet = formatMediaSnippet(fmt, type, path, alt, label);

  const cm = window["_cmEditors"]?.[textareaId];
  if (cm) {
    const pos = cm.state.selection.main.head;
    cm.dispatch({ changes: { from: pos, insert: snippet } });
    cm.focus();
    return;
  }
  const ta = document.getElementById(textareaId) as HTMLTextAreaElement | null;
  if (!ta) return;
  const start = ta.selectionStart || 0;
  const end = ta.selectionEnd || 0;
  ta.value = ta.value.substring(0, start) + snippet + ta.value.substring(end);
  ta.selectionStart = ta.selectionEnd = start + snippet.length;
  ta.focus();
}

export function syncAllMediaPickers(): void {
  for (const el of document.querySelectorAll("select[data-media-editor]")) {
    const editorId = (el as HTMLElement).dataset.mediaEditor;
    if (editorId) updateMediaButtons(editorId);
  }
}

/** Puts the media helpers on window and initializes picker button visibility. */
export function initMedia(): void {
  window["_mediaFormat"] = window["_mediaFormat"] || {};
  window["_cmEditors"] = window["_cmEditors"] || {};
  window.quickUploadMedia = quickUploadMedia;
  window.updateMediaButtons = updateMediaButtons;
  window.insertMediaSnippet = insertMediaSnippet;
  syncAllMediaPickers();
}
