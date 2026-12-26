import {
  defaultResolveFrame,
  run,
  type AppRuntime,
  type LoadModule,
} from "remix/component";
import { copyTextToClipboard } from "./copy-button.tsx";
import {
  HUI_STUDIO_CLIENT_MODULE_URL,
  StudioDomainSwitcher,
  StudioEditorDialog,
  StudioShell,
} from "./studio.tsx";

export { copyTextToClipboard };

type EnhancementRoot = Document | HTMLElement;

const AUTO_SUBMIT_SELECTOR = "[data-hui-autosubmit], [data-harbour-autosubmit]";
const COMBOBOX_INPUT_SELECTOR =
  "input[data-hui-combobox-input], input[data-harbour-picker-input]";
const COMBOBOX_SEARCH_SELECTOR =
  "input[data-hui-combobox-search], input[data-harbour-picker-search]";

const boundAutoSubmitRoots = new WeakMap<EnhancementRoot, () => void>();

function submitEnclosingForm(form: HTMLFormElement): void {
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.submit();
}

/** Submits the enclosing `<form>` when a `[data-hui-autosubmit]` control changes value. */
export function bindAutoSubmitSelects(root?: EnhancementRoot): () => void {
  const targetRoot =
    root ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetRoot) return () => {};

  const existing = boundAutoSubmitRoots.get(targetRoot);
  if (existing) return existing;

  const controller = new AbortController();
  const containsNode = (node: Node) =>
    typeof Document !== "undefined" && targetRoot instanceof Document
      ? targetRoot.contains(node)
      : targetRoot === node || (targetRoot as HTMLElement).contains(node);

  targetRoot.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !containsNode(target)) return;
      if (target.matches(COMBOBOX_SEARCH_SELECTOR)) return;

      if (
        target instanceof HTMLSelectElement &&
        target.matches(AUTO_SUBMIT_SELECTOR) &&
        target.form
      ) {
        submitEnclosingForm(target.form);
        return;
      }

      if (target instanceof HTMLInputElement) {
        const directMatch = target.matches(AUTO_SUBMIT_SELECTOR);
        const pickerMatch =
          target.matches(COMBOBOX_INPUT_SELECTOR) &&
          Boolean(target.closest(AUTO_SUBMIT_SELECTOR));
        if (directMatch || pickerMatch) {
          const form = target.form ?? target.closest("form");
          if (form) submitEnclosingForm(form);
        }
      }
    },
    { signal: controller.signal },
  );

  const dispose = () => {
    controller.abort();
    boundAutoSubmitRoots.delete(targetRoot);
  };
  boundAutoSubmitRoots.set(targetRoot, dispose);
  return dispose;
}

export interface BindUiEnhancementsOptions {
  autoSubmitSelects?: boolean;
}

export function bindUiEnhancements(
  root?: EnhancementRoot,
  options: BindUiEnhancementsOptions = {},
): () => void {
  if (options.autoSubmitSelects === false) return () => {};
  return bindAutoSubmitSelects(root);
}

export type IslandModuleLoader = () => Promise<Record<string, unknown>>;
export type IslandModuleMap = Readonly<Record<string, IslandModuleLoader>>;
export type ResolveFrameOptions = Parameters<typeof defaultResolveFrame>[1];

const BUILTIN_UI_MODULES: Record<string, IslandModuleLoader> = {
  [HUI_STUDIO_CLIENT_MODULE_URL]: async () => ({
    StudioDomainSwitcher,
    StudioEditorDialog,
    StudioShell,
  }),
};

export function clearStudioHeroTransitionHints(
  root: ParentNode | undefined = typeof document !== "undefined"
    ? document
    : undefined,
): void {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const el of root.querySelectorAll<HTMLElement>("[data-vt-thumb]")) {
    if (el.style.viewTransitionName === "studio-record-hero") {
      el.style.viewTransitionName = "";
    }
  }
}

export function handOffToDocumentNavigation(href: string): never {
  if (typeof window !== "undefined") {
    if (window.navigation) {
      window.navigation.navigate(href, {
        history: "replace",
        info: "remix-document-reload",
      });
    } else {
      window.location.replace(href);
    }
  }
  throw new DOMException("Navigation handed off to document", "AbortError");
}

export function createModuleLoader(modules: IslandModuleMap = {}): LoadModule {
  return async (moduleUrl, exportName) => {
    const base =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost";
    const pathname = new URL(moduleUrl, base).pathname;
    const loader = modules[pathname] ?? BUILTIN_UI_MODULES[pathname];
    const mod = loader
      ? await loader()
      : ((await import(/* @vite-ignore */ moduleUrl)) as Record<
          string,
          unknown
        >);
    const exported = mod[exportName];
    if (typeof exported !== "function") {
      throw new Error(`Unknown export ${exportName} in ${moduleUrl}`);
    }
    return exported as Awaited<ReturnType<LoadModule>>;
  };
}

export async function commitWithViewTransition(
  commitFrame: () => void | Promise<void>,
  signal: AbortSignal,
  animate: boolean,
): Promise<void> {
  const canAnimate =
    animate &&
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function" &&
    typeof matchMedia === "function" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !signal.aborted;

  if (!canAnimate) {
    try {
      await commitFrame();
    } finally {
      clearStudioHeroTransitionHints();
    }
    return;
  }

  const viewTransition = document.startViewTransition(commitFrame);
  const skip = () => viewTransition.skipTransition();
  signal.addEventListener("abort", skip, { once: true });
  void viewTransition.ready.catch(() => {});

  try {
    await viewTransition.finished;
  } finally {
    signal.removeEventListener("abort", skip);
    clearStudioHeroTransitionHints();
  }
}

export interface IslandRuntimeOptions {
  modules?: IslandModuleMap;
  nonFramePathRe?: RegExp;
  viewTransitions?: boolean | ((options: ResolveFrameOptions) => boolean);
  inspectFrameResponse?: (
    response: Response,
    finalUrl: URL,
    targetUrl: URL,
  ) => void;
  autoSubmitSelects?: boolean;
}

interface ActiveDocumentRuntime {
  runtime: AppRuntime;
  modules: Record<string, IslandModuleLoader>;
  nonFramePathPatterns: RegExp[];
  inspectors: Array<
    (response: Response, finalUrl: URL, targetUrl: URL) => void
  >;
  viewTransitionPredicates: Array<(options: ResolveFrameOptions) => boolean>;
}

const ACTIVE_RUNTIME_KEY = Symbol.for("@harrhy/ui/island-runtime");

function defaultShouldAnimate(options: ResolveFrameOptions): boolean {
  const navigationType = options?.navigationType;
  return (
    !options?.target &&
    navigationType !== undefined &&
    navigationType !== "reload"
  );
}

export function createIslandRuntime(
  options: IslandRuntimeOptions = {},
): AppRuntime {
  if (options.autoSubmitSelects !== false && typeof document !== "undefined") {
    bindAutoSubmitSelects(document);
  }

  const doc = typeof document !== "undefined" ? document : undefined;
  const docBag = doc as unknown as
    | Record<symbol, ActiveDocumentRuntime | undefined>
    | undefined;
  const existing = docBag?.[ACTIVE_RUNTIME_KEY];

  if (existing) {
    if (options.modules) Object.assign(existing.modules, options.modules);
    if (options.nonFramePathRe) {
      existing.nonFramePathPatterns.push(options.nonFramePathRe);
    }
    if (options.inspectFrameResponse) {
      existing.inspectors.push(options.inspectFrameResponse);
    }
    if (options.viewTransitions) {
      existing.viewTransitionPredicates.push(
        typeof options.viewTransitions === "function"
          ? options.viewTransitions
          : defaultShouldAnimate,
      );
    }
    return existing.runtime;
  }

  const mergedModules: Record<string, IslandModuleLoader> = {
    ...BUILTIN_UI_MODULES,
    ...options.modules,
  };
  const nonFramePathPatterns = options.nonFramePathRe
    ? [options.nonFramePathRe]
    : [];
  const inspectors = options.inspectFrameResponse
    ? [options.inspectFrameResponse]
    : [];
  const viewTransitionPredicates = options.viewTransitions
    ? [
        typeof options.viewTransitions === "function"
          ? options.viewTransitions
          : defaultShouldAnimate,
      ]
    : [];

  const runtime = run({
    loadModule: createModuleLoader(mergedModules),
    processClientEntryPreloads(urls) {
      const base =
        typeof window !== "undefined"
          ? window.location.origin
          : "http://localhost";
      return urls.filter(
        (url) => !(new URL(url, base).pathname in BUILTIN_UI_MODULES),
      );
    },
    async resolveFrame(src, frameOptions) {
      const targetUrl = new URL(src, window.location.href);
      if (nonFramePathPatterns.some((re) => re.test(targetUrl.pathname))) {
        handOffToDocumentNavigation(targetUrl.href);
      }

      const shouldAnimate = viewTransitionPredicates.some((pred) =>
        pred(frameOptions),
      );
      const response =
        viewTransitionPredicates.length > 0
          ? await defaultResolveFrame(src, frameOptions, {
              commit: (commitFrame, { signal }) =>
                commitWithViewTransition(commitFrame, signal, shouldAnimate),
            })
          : await defaultResolveFrame(src, frameOptions);

      const finalUrl = new URL(response.url || targetUrl.href, targetUrl.href);
      for (const inspect of inspectors) inspect(response, finalUrl, targetUrl);

      const contentType = response.headers.get("Content-Type") ?? "";
      if (
        nonFramePathPatterns.length > 0 &&
        (nonFramePathPatterns.some((re) => re.test(finalUrl.pathname)) ||
          !contentType.toLowerCase().includes("text/html"))
      ) {
        handOffToDocumentNavigation(finalUrl.href);
      }

      return response;
    },
  });

  if (docBag) {
    docBag[ACTIVE_RUNTIME_KEY] = {
      runtime,
      modules: mergedModules,
      nonFramePathPatterns,
      inspectors,
      viewTransitionPredicates,
    };
  }

  return runtime;
}
