import { bindUiEnhancements } from "@harrhy/ui/client";
import { bindEntityKindForms } from "./harbour-manage/entity-form.ts";
import { bindLiveSearch } from "./harbour-manage/live-search.ts";
import { hydrateMediaCroppers } from "./harbour-manage/media-cropper.ts";
import {
  initStudioNavigation,
  startManageRemixRuntime,
} from "./harbour-manage/navigation.ts";
import { hydrateProseEditors } from "./harbour-manage/prose-wikilink.ts";

function hydrateManageDom(): void {
  hydrateMediaCroppers();
  hydrateProseEditors();
}

bindUiEnhancements(document);
initStudioNavigation();
startManageRemixRuntime();
bindLiveSearch();
bindEntityKindForms();

hydrateManageDom();
new MutationObserver(() => hydrateManageDom()).observe(document.body, {
  childList: true,
  subtree: true,
});
