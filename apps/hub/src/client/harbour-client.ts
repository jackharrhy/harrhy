import { bindUiEnhancements } from "@harrhy/ui/client";
import {
  defaultResolveFrame,
  run,
  type AppRuntime,
  type LoadModule,
} from "remix/component";

const CLIENT_ISLAND_MODULES: Record<
  string,
  () => Promise<Record<string, unknown>>
> = {
  "/assets/harbour-islands.js": () => import("./harbour-islands.tsx"),
};

const NON_PUBLIC_FRAME_PATH_RE =
  /^\/(?:_auth\/|media\/|manage(?:\/|$)|mcp(?:\/|$)|api\/|rss\/)|\.(?:rss|xml|ics|txt|json|csv)$/i;

function handOffToDocumentNavigation(href: string): never {
  if (window.navigation) {
    window.navigation.navigate(href, {
      history: "replace",
      info: "remix-document-reload",
    });
  } else {
    window.location.replace(href);
  }
  throw new DOMException("Navigation handed off to document", "AbortError");
}

const loadHarbourModule: LoadModule = async (moduleUrl, exportName) => {
  const pathname = new URL(moduleUrl, window.location.origin).pathname;
  const loader = CLIENT_ISLAND_MODULES[pathname];
  const mod = loader
    ? await loader()
    : ((await import(/* @vite-ignore */ moduleUrl)) as Record<string, unknown>);
  const exported = mod[exportName];
  if (typeof exported !== "function") {
    throw new Error(`Unknown export ${exportName} in ${moduleUrl}`);
  }
  return exported as Awaited<ReturnType<LoadModule>>;
};

export function startHarbourClient(): AppRuntime {
  // Progressive enhancement for non-island controls (e.g. /jobs link combobox
  // and autosubmit selects); skips Remix-hydrated islands via data-hui-hydrated="1".
  bindUiEnhancements(document);

  return run({
    loadModule: loadHarbourModule,
    async resolveFrame(src, options) {
      const targetUrl = new URL(src, window.location.href);
      if (NON_PUBLIC_FRAME_PATH_RE.test(targetUrl.pathname)) {
        handOffToDocumentNavigation(targetUrl.href);
      }
      const response = await defaultResolveFrame(src, options);
      const finalUrl = new URL(response.url || targetUrl.href, targetUrl.href);
      const contentType = response.headers.get("Content-Type") ?? "";
      if (
        NON_PUBLIC_FRAME_PATH_RE.test(finalUrl.pathname) ||
        !contentType.toLowerCase().includes("text/html")
      ) {
        handOffToDocumentNavigation(finalUrl.href);
      }
      return response;
    },
  });
}

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      startHarbourClient();
    },
    { once: true },
  );
} else {
  startHarbourClient();
}
