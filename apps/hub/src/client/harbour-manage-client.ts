import type { AppRuntime } from "remix/component";
import {
  HarbourEntityDescriptionField,
  HarbourEntityKindFields,
} from "../views/harbour-manage/entity-form.tsx";
import { HarbourRichEditor } from "../views/harbour-manage/prose-editor.tsx";
import { HarbourImageField } from "../views/harbour/media-cropper.tsx";
import { bindLiveSearch } from "./harbour-manage/live-search.ts";
import { HARBOUR_MANAGE_CLIENT_URL } from "./harbour-manage/media-cropper.ts";
import {
  initStudioNavigation,
  startManageRemixRuntime,
} from "./harbour-manage/navigation.ts";
import { registerHarbourProseController } from "./harbour-manage/prose-wikilink.ts";

export {
  HarbourEntityDescriptionField,
  HarbourEntityKindFields,
  HarbourImageField,
  HarbourRichEditor,
};

const MANAGE_ISLAND_EXPORTS: Record<string, unknown> = {
  HarbourEntityDescriptionField,
  HarbourEntityKindFields,
  HarbourImageField,
  HarbourRichEditor,
};

const CLIENT_ISLAND_MODULES: Record<
  string,
  () => Promise<Record<string, unknown>>
> = {
  [HARBOUR_MANAGE_CLIENT_URL]: async () => MANAGE_ISLAND_EXPORTS,
  "/assets/harbour-islands.js": () => import("./harbour-islands.tsx"),
};

export function startHarbourManageClient(): AppRuntime {
  registerHarbourProseController();
  initStudioNavigation();
  bindLiveSearch();
  return startManageRemixRuntime(CLIENT_ISLAND_MODULES);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        startHarbourManageClient();
      },
      { once: true },
    );
  } else {
    startHarbourManageClient();
  }
}
