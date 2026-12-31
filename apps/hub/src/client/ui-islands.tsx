import { CopyButton, type ButtonVariant } from "@harrhy/ui/native";
import {
  createToastManager,
  Toaster,
  type ToastData,
  type ToastTone,
} from "@harrhy/ui/toast";
import { clientEntry, css, type Handle } from "remix/component";

const UI_ISLANDS_MODULE_URL = "/assets/ui-islands.js";

const flashTopCenterStyles = css({
  top: "4.25rem",
  bottom: "auto",
  insetInlineEnd: "auto",
  left: "50%",
  transform: "translateX(-50%)",
});

const flashTopEndStyles = css({
  top: "4.25rem",
  bottom: "auto",
});

const flashBottomCenterStyles = css({
  insetInlineEnd: "auto",
  left: "50%",
  transform: "translateX(-50%)",
});

export interface FlashToastMessage {
  readonly title: string;
  readonly description?: string;
  readonly tone?: ToastTone;
}

export interface FlashToasterProps {
  readonly position?: "top" | "top-end" | "bottom" | "bottom-end";
  readonly initial?: FlashToastMessage | null;
  readonly durationMs?: number;
}

export const FlashToaster = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#FlashToaster`,
  function FlashToaster(handle: Handle<FlashToasterProps>) {
    const manager = createToastManager<ToastData>();
    let initialized = false;

    if (typeof window !== "undefined" && !initialized) {
      initialized = true;
      const timeout = handle.props.durationMs ?? 5000;
      const initial = handle.props.initial;
      if (initial?.title) {
        manager.add({
          title: initial.title,
          description: initial.description,
          timeout,
          data: { tone: initial.tone ?? "neutral" },
        });
      }
      const url = new URL(window.location.href);
      const entries: Array<readonly [string, ToastTone]> = [
        ["error", "danger"],
        ["success", "success"],
        ["notice", "neutral"],
      ];
      let mutated = false;
      for (const [param, tone] of entries) {
        const val = url.searchParams.get(param)?.trim();
        if (val) {
          manager.add({
            title: val.slice(0, 200),
            timeout,
            data: { tone },
          });
          url.searchParams.delete(param);
          mutated = true;
        }
      }
      if (mutated) {
        const clean =
          url.pathname +
          (url.searchParams.toString()
            ? `?${url.searchParams.toString()}`
            : "") +
          url.hash;
        window.history.replaceState(null, "", clean);
      }
    }

    return () => {
      const pos = handle.props.position ?? "top";
      const posMix =
        pos === "top"
          ? flashTopCenterStyles
          : pos === "top-end"
            ? flashTopEndStyles
            : pos === "bottom"
              ? flashBottomCenterStyles
              : undefined;
      return <Toaster manager={manager} mix={posMix} />;
    };
  },
);

export type CopyButtonIslandProps = {
  value: string;
  label?: string;
  copiedLabel?: string;
  resetMs?: number;
  variant?: ButtonVariant;
  id?: string;
  class?: string;
  style?: string;
  disabled?: boolean;
  "aria-label"?: string;
};

export const CopyButtonIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#CopyButtonIsland`,
  function CopyButtonIsland(handle: Handle<CopyButtonIslandProps>) {
    return () => <CopyButton {...handle.props} />;
  },
);

export {
  AccordionDemoIsland,
  BaseballFieldDemoIsland,
  ComboboxDemoIsland,
  DialogDemoIsland,
  MenuDemoIsland,
  PopoverDemoIsland,
  RangeDemoIsland,
  SelectDemoIsland,
  TabsDemoIsland,
  ThemePickerIsland,
  ToastDemoIsland,
  TooltipDemoIsland,
  type ThemePickerIslandProps,
  type ThemePickerOption,
} from "./ui-showcase-demos.tsx";
