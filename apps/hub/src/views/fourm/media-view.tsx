import type { Handle } from "remix/component";
import type { Row } from "../../fourm/types.ts";

export function humanBytes(size: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = size,
    index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  const tenths = value * 10,
    lower = Math.floor(tenths);
  const rounded =
    tenths - lower === 0.5 ? lower + (lower % 2) : Math.round(tenths);
  return `${index ? (rounded / 10).toFixed(1) : Math.trunc(value)} ${units[index]}`;
}

export function MediaLibrary(handle: Handle<{ items: Row[] }>) {
  return () => (
    <>
      <h1>media library</h1>
      <p>
        <a href="/settings">← back to settings</a>
      </p>
      <section class="panel">
        <h2>upload file</h2>
        <form
          method="post"
          action="/settings/media/upload"
          enctype="multipart/form-data"
          class="stack"
        >
          <label>
            file (max 100 MB)
            <input type="file" name="file" required />
          </label>
          <label>
            alt text (optional)
            <input
              type="text"
              name="alt_text"
              maxLength={255}
              placeholder="describe this file"
            />
          </label>
          <button type="submit">upload</button>
        </form>
      </section>
      <section class="panel">
        <h2>your files ({handle.props.items.length})</h2>
        {handle.props.items.length ? (
          <div class="stack">
            {handle.props.items.map((item) => {
              const path = String(item.storage_path);
              const encodedPath = path
                .split("/")
                .map((segment) => encodeURIComponent(segment))
                .join("/");
              const name = path.split("/").at(-1) ?? path;
              const mime = String(item.mime_type ?? "");
              return (
                <div
                  class="panel fourm-panel-flush"
                  id={`media-item-${item.id}`}
                >
                  <div class="fourm-actions">
                    <strong>
                      <a href={`/uploads/${encodedPath}`} target="_blank">
                        {name}
                      </a>
                    </strong>
                    <span class="muted">
                      {mime || "file"} -{" "}
                      {humanBytes(Number(item.size_bytes ?? 0))}
                    </span>
                    <form
                      method="post"
                      action={`/settings/media/${item.id}/delete`}
                      class="inline"
                      hx-post={`/settings/media/${item.id}/delete`}
                      hx-target={`#media-item-${item.id}`}
                      hx-swap="outerHTML"
                      hx-confirm={`Delete ${name}?`}
                    >
                      <button type="submit" class="btn-sm">
                        delete
                      </button>
                    </form>
                  </div>
                  <p class="muted">
                    <code>/uploads/{path}</code>
                  </p>
                </div>
              );
            })}
          </div>
        ) : (
          <p class="muted">no media uploaded yet.</p>
        )}
      </section>
    </>
  );
}
