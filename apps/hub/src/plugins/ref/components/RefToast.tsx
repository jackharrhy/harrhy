import { Toast, type ToastMessage } from "@harrhy/ui/interactive";
import { on, type Handle } from "remix/component";
import type { RefToastState } from "../types.ts";

export function RefToast(
  handle: Handle<{
    toast: RefToastState | ToastMessage | null;
    onDismiss: () => void;
  }>,
) {
  return () => (
    <Toast
      class="ref-toast"
      toast={handle.props.toast}
      onDismiss={handle.props.onDismiss}
    />
  );
}

export function RefEmptyState(
  handle: Handle<{
    onOpenDrawer: () => void;
  }>,
) {
  return () => (
    <div class="ref-empty">
      <button
        type="button"
        class="ref-btn ref-btn-primary ref-mobile-only"
        mix={on("click", handle.props.onOpenDrawer)}
      >
        ☰ Open Boards
      </button>
      <h2 style="margin:0;font-size:15px;color:#1d1b19">No boards yet</h2>
      <p style="margin:0;font-size:13px;max-width:300px">
        Create a board in the sidebar to start collecting images, links, and
        notes.
      </p>
    </div>
  );
}
