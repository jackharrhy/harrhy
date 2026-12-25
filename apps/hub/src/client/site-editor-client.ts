import { initAssetsWorkspace } from "./site-editor/assets.ts";
import { initPluginFrames } from "./site-editor/plugins.ts";
import { initProseWorkspace } from "./site-editor/prose.ts";
import { initSiteEditorSidebar } from "./site-editor/sidebar.ts";
import { initEditorPanesLayout } from "./site-editor/theme.ts";

initSiteEditorSidebar();
initPluginFrames();
initEditorPanesLayout();
initProseWorkspace();
initAssetsWorkspace();
