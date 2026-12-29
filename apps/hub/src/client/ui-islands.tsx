import { CopyButton, type ButtonVariant } from "@harrhy/ui/native";
import { clientEntry, type Handle } from "remix/component";

const UI_ISLANDS_MODULE_URL = "/assets/ui-islands.js";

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
