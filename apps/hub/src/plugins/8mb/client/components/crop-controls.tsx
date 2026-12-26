import { Crop as CropIcon } from "lucide";
import { on, type Handle } from "remix/component";
import { clampCrop } from "../domain.ts";
import type { Crop, Metadata } from "../types.ts";
import { LucideIcon } from "./lucide-icon.tsx";

export interface CropControlsProps {
  meta: Metadata | undefined;
  busy: boolean;
  cropActive: boolean;
  crop: Crop | undefined;
  onToggleCrop: () => void;
  onClearCrop: () => void;
  onChangeCrop: (next: Crop) => void;
}

export function CropControls(handle: Handle<CropControlsProps>) {
  let lastSyncedCrop: Crop | undefined;
  let draftX = "0";
  let draftY = "0";
  let draftW = "";
  let draftH = "";

  function syncDraftFromCrop(crop: Crop | undefined) {
    lastSyncedCrop = crop;
    if (!crop) {
      draftX = "0";
      draftY = "0";
      draftW = "";
      draftH = "";
      return;
    }
    draftX = String(crop.left);
    draftY = String(crop.top);
    draftW = String(crop.width);
    draftH = String(crop.height);
  }

  function commitDraft() {
    const { meta, crop, onChangeCrop } = handle.props;
    if (!meta || !crop) return;
    const next = clampCrop(
      {
        left: Number(draftX),
        top: Number(draftY),
        width: Number(draftW),
        height: Number(draftH),
      },
      meta.width,
      meta.height,
    );
    syncDraftFromCrop(next);
    onChangeCrop(next);
  }

  return () => {
    const { meta, busy, cropActive, crop, onToggleCrop, onClearCrop } =
      handle.props;

    if (crop !== lastSyncedCrop) {
      syncDraftFromCrop(crop);
    }

    const controlsDisabled = busy || !meta;
    const dimensionsText = crop
      ? `${crop.width} × ${crop.height} crop`
      : "Original frame";

    return (
      <>
        <div class="preview-tools">
          <button
            id="crop-toggle"
            type="button"
            disabled={controlsDisabled}
            aria-pressed={cropActive ? "true" : "false"}
            class="with-icon"
            mix={on("click", onToggleCrop)}
          >
            <LucideIcon icon={CropIcon} />
            Crop frame
          </button>
          <button
            id="crop-clear"
            type="button"
            disabled={controlsDisabled}
            mix={on("click", onClearCrop)}
          >
            Reset crop
          </button>
          <span class="muted" id="dimensions">
            {dimensionsText}
          </span>
        </div>

        {cropActive && crop ? (
          <fieldset id="crop-fields" disabled={busy}>
            <legend>Crop in source pixels</legend>
            <div class="four-fields">
              <label>
                X
                <input
                  id="crop-x"
                  name="crop-x"
                  type="number"
                  min="0"
                  step="2"
                  value={draftX}
                  disabled={busy}
                  mix={[
                    on("input", (event) => {
                      draftX = event.currentTarget.value;
                      handle.update();
                    }),
                    on("change", commitDraft),
                  ]}
                />
              </label>
              <label>
                Y
                <input
                  id="crop-y"
                  name="crop-y"
                  type="number"
                  min="0"
                  step="2"
                  value={draftY}
                  disabled={busy}
                  mix={[
                    on("input", (event) => {
                      draftY = event.currentTarget.value;
                      handle.update();
                    }),
                    on("change", commitDraft),
                  ]}
                />
              </label>
              <label>
                Width
                <input
                  id="crop-w"
                  name="crop-w"
                  type="number"
                  min="2"
                  step="2"
                  value={draftW}
                  disabled={busy}
                  mix={[
                    on("input", (event) => {
                      draftW = event.currentTarget.value;
                      handle.update();
                    }),
                    on("change", commitDraft),
                  ]}
                />
              </label>
              <label>
                Height
                <input
                  id="crop-h"
                  name="crop-h"
                  type="number"
                  min="2"
                  step="2"
                  value={draftH}
                  disabled={busy}
                  mix={[
                    on("input", (event) => {
                      draftH = event.currentTarget.value;
                      handle.update();
                    }),
                    on("change", commitDraft),
                  ]}
                />
              </label>
            </div>
          </fieldset>
        ) : null}
      </>
    );
  };
}
