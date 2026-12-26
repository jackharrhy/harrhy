import { mountDataIslands, readJsonScript } from "@harrhy/orbit/remix";
import {
  TeaCmsSiteTrigger,
  type TeaCmsSiteTriggerProps,
} from "../../views/teacms/chrome.tsx";
import { TeaCmsSidebarView, type TeaCmsSidebarViewProps } from "./sidebar.tsx";

export function mountStandaloneSidebarIslands(): () => void {
  const disposeTriggers = mountDataIslands(
    "[data-teacms-site-trigger='true']",
    (host) => {
      const raw = host.dataset.props;
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as TeaCmsSiteTriggerProps;
        return <TeaCmsSiteTrigger {...parsed} standalone={false} />;
      } catch {
        return null;
      }
    },
  );

  const disposeSidebars = mountDataIslands(
    "[data-teacms-sidebar-island='true']",
    (host) => {
      const script = host.querySelector<HTMLScriptElement>(
        'script[type="application/json"]',
      );
      const parsed = readJsonScript<TeaCmsSidebarViewProps>(script);
      if (!parsed) return null;
      script?.remove();
      return <TeaCmsSidebarView {...parsed} standalone />;
    },
  );

  return () => {
    disposeTriggers();
    disposeSidebars();
  };
}
