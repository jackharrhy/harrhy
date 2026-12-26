import { FolderOpen } from "lucide";
import { on, type Handle } from "remix/component";
import { LucideIcon } from "./lucide-icon.tsx";

export interface FileToolbarProps {
  filename: string;
  fileMeta: string;
  busy: boolean;
  onOpenFile: () => void;
}

export function FileToolbar(handle: Handle<FileToolbarProps>) {
  return () => {
    const { filename, fileMeta, busy, onOpenFile } = handle.props;
    return (
      <div class="toolbar" id="file-toolbar">
        <div class="file-info">
          <strong id="filename">{filename}</strong>
          <span id="file-meta" class="muted">
            {fileMeta}
          </span>
        </div>
        <button
          id="choose"
          type="button"
          class="with-icon"
          disabled={busy}
          mix={on("click", onOpenFile)}
        >
          <LucideIcon icon={FolderOpen} />
          Open video
        </button>
      </div>
    );
  };
}

export function AlertBanner(handle: Handle<{ message: string }>) {
  return () => {
    const { message } = handle.props;
    if (!message) return null;
    return (
      <p id="error" class="error" role="alert">
        {message}
      </p>
    );
  };
}
