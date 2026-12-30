import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@harrhy/ui/accordion";
import { BaseballField, type FieldPlayer } from "@harrhy/ui/baseball";
import { SearchableSelect, TagCombobox } from "@harrhy/ui/combobox";
import {
  DialogClose,
  DialogDescription,
  DialogRoot,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
} from "@harrhy/ui/dialog";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  type MenuSelectItem,
} from "@harrhy/ui/menu";
import {
  Badge,
  Button,
  Field,
  Inline,
  Range,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { Popover, PopoverContent, PopoverTrigger } from "@harrhy/ui/popover";
import { Select } from "@harrhy/ui/select";
import { space } from "@harrhy/ui/spacing";
import { Tab, TabList, TabPanel, Tabs } from "@harrhy/ui/tabs";
import { tokens } from "@harrhy/ui/theme";
import {
  createToastManager,
  Toaster,
  type ToastData,
  type ToastTone,
} from "@harrhy/ui/toast";
import {
  Tooltip,
  TooltipContent,
  TooltipGroup,
  TooltipTrigger,
} from "@harrhy/ui/tooltip";
import { clientEntry, css, on, type Handle } from "remix/component";

const UI_ISLANDS_MODULE_URL = "/assets/ui-islands.js";

const demoStackStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1.5),
  width: "100%",
  maxWidth: "30rem",
});

const demoCenterStyles = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: space(1.25),
});

const feedbackMetaStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  color: tokens.muted,
});

const popoverBodyStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(1),
  minWidth: "16rem",
  maxWidth: "20rem",
  padding: space(0.5),
});

const popoverHeadingStyles = css({
  margin: 0,
  fontSize: "0.875rem",
  fontWeight: 600,
  color: tokens.ink,
});

const rangeRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: space(0.75),
  width: "100%",
  maxWidth: "24rem",
});

const rangeHeaderStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space(1),
});

const rangeLabelStyles = css({
  fontSize: "0.875rem",
  fontWeight: 600,
  color: tokens.ink,
});

const rangeValueStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.8125rem",
  color: tokens.accent,
  fontWeight: 600,
});

const themePickerWrapStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
});

const themePickerLabelStyles = css({
  fontSize: "0.75rem",
  color: tokens.muted,
  whiteSpace: "nowrap",
});

const themeTriggerValueStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.45rem",
  whiteSpace: "nowrap",
});

const themeSwatchDotsStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.18rem",
  flexShrink: 0,
});

const themePreviewRowStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  minWidth: "15.5rem",
  padding: "0.35rem 0.5rem",
});

const themePreviewBtnsStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.3rem",
  flexShrink: 0,
});

export interface ThemePickerOption {
  readonly id: string;
  readonly label: string;
  readonly canvas: string;
  readonly surface: string;
  readonly ink: string;
  readonly muted: string;
  readonly border: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly radius: string;
  readonly fontDisplay: string;
}

export interface ThemePickerIslandProps {
  basePath: string;
  themeId: string;
  density: string;
  options: readonly ThemePickerOption[];
}

export const ThemePickerIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#ThemePickerIsland`,
  function ThemePickerIsland(handle: Handle<ThemePickerIslandProps>) {
    return () => {
      const { basePath, themeId, density, options } = handle.props;
      const selectOptions = options.map((opt) => ({
        ...opt,
        value: opt.id,
        textValue: opt.label,
      }));
      return (
        <div mix={themePickerWrapStyles}>
          <span id="ui-theme-picker-label" mix={themePickerLabelStyles}>
            Theme
          </span>
          <Select
            aria-labelledby="ui-theme-picker-label"
            defaultValue={themeId}
            options={selectOptions}
            onValueChange={(nextTheme) => {
              if (nextTheme === themeId) return;
              const sp = new URLSearchParams();
              sp.set("theme", nextTheme);
              sp.set("density", density);
              window.location.assign(`${basePath}?${sp.toString()}`);
            }}
            renderValue={(opt, fallback) => (
              <span mix={themeTriggerValueStyles}>
                {opt ? (
                  <span mix={themeSwatchDotsStyles} aria-hidden="true">
                    <span
                      style={`width:0.6rem;height:0.6rem;border-radius:999px;background:${opt.canvas};border:1px solid ${opt.border}`}
                    />
                    <span
                      style={`width:0.6rem;height:0.6rem;border-radius:999px;background:${opt.accent};border:1px solid ${opt.border}`}
                    />
                  </span>
                ) : null}
                <span>{opt?.label ?? fallback}</span>
              </span>
            )}
            renderOption={(opt) => (
              <span
                mix={themePreviewRowStyles}
                style={`background:${opt.canvas};color:${opt.ink};border:1px solid ${opt.border};border-radius:${opt.radius};font-family:${opt.fontDisplay}`}
              >
                <span style="font-weight:700;font-size:0.8rem;white-space:nowrap">
                  {opt.label}
                </span>
                <span mix={themePreviewBtnsStyles} aria-hidden="true">
                  <span
                    style={`display:inline-flex;align-items:center;padding:0.12rem 0.42rem;font-size:0.68rem;font-weight:600;background:${opt.accent};color:${opt.onAccent};border-radius:${opt.radius}`}
                  >
                    Save
                  </span>
                  <span
                    style={`display:inline-flex;align-items:center;padding:0.12rem 0.42rem;font-size:0.68rem;font-weight:500;background:${opt.surface};color:${opt.ink};border:1px solid ${opt.border};border-radius:${opt.radius}`}
                  >
                    Edit
                  </span>
                </span>
              </span>
            )}
          />
        </div>
      );
    };
  },
);

export const DialogDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#DialogDemoIsland`,
  function DialogDemoIsland(handle: Handle) {
    let status = "";
    return () => (
      <div mix={demoCenterStyles}>
        <DialogRoot>
          <DialogTrigger variant="primary">Open Dialog</DialogTrigger>
          <DialogSurface backdrop portal>
            <DialogTitle>Publish token release</DialogTitle>
            <DialogDescription>
              This publishes the updated @harrhy/ui theme tokens to all
              connected studio apps. You can roll back at any time.
            </DialogDescription>
            <Inline style="margin-top:1.25rem;justify-content:flex-end">
              <DialogClose
                variant="secondary"
                mix={on("click", () => {
                  status = "Cancelled";
                  handle.update();
                })}
              >
                Cancel
              </DialogClose>
              <DialogClose
                variant="primary"
                mix={on("click", () => {
                  status = "Confirmed at " + new Date().toLocaleTimeString();
                  handle.update();
                })}
              >
                Confirm publish
              </DialogClose>
            </Inline>
          </DialogSurface>
        </DialogRoot>
        {status ? <span mix={feedbackMetaStyles}>{status}</span> : null}
      </div>
    );
  },
);

export const PopoverDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#PopoverDemoIsland`,
  function PopoverDemoIsland(handle: Handle) {
    let open = false;
    return () => (
      <div mix={demoCenterStyles}>
        <Popover>
          <PopoverTrigger
            variant="secondary"
            aria-expanded={open}
            mix={on("click", () => {
              open = !open;
              handle.update();
            })}
          >
            {open ? "Close Popover" : "Open Popover"}
          </PopoverTrigger>
          <PopoverContent
            open={open}
            onHide={() => {
              open = false;
              handle.update();
            }}
          >
            <div mix={popoverBodyStyles}>
              <h3 mix={popoverHeadingStyles}>Deployment metadata</h3>
              <Text tone="muted" style="font-size:0.8125rem">
                Anchored floating surface with automatic collision handling and
                focus restoration on close.
              </Text>
              <Inline>
                <Badge>v0.16</Badge>
                <Badge>portal-ready</Badge>
              </Inline>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    );
  },
);

export const TooltipDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#TooltipDemoIsland`,
  function TooltipDemoIsland(_handle: Handle) {
    return () => (
      <TooltipGroup>
        <Inline>
          <Tooltip>
            <TooltipTrigger variant="secondary">Hover top</TooltipTrigger>
            <TooltipContent placement="top" arrow>
              Keyboard &amp; pointer accessible tooltip
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger variant="secondary">Hover bottom</TooltipTrigger>
            <TooltipContent placement="bottom" arrow>
              Shared TooltipGroup removes hover delay between triggers
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger variant="quiet">Focus me</TooltipTrigger>
            <TooltipContent placement="right" arrow>
              Appears on keyboard focus as well as pointer hover
            </TooltipContent>
          </Tooltip>
        </Inline>
      </TooltipGroup>
    );
  },
);

export const MenuDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#MenuDemoIsland`,
  function MenuDemoIsland(handle: Handle) {
    let lastAction = "";
    function onSelect(item: MenuSelectItem) {
      lastAction = item.label || item.name || item.value || "selected";
      handle.update();
    }
    return () => (
      <div mix={demoCenterStyles}>
        <Menu>
          <MenuTrigger variant="secondary">Actions ▾</MenuTrigger>
          <MenuContent onSelect={onSelect}>
            <MenuItem name="edit" label="Edit entry">
              Edit entry
            </MenuItem>
            <MenuItem name="duplicate" label="Duplicate">
              Duplicate
            </MenuItem>
            <MenuItem name="share" label="Copy share link">
              Copy share link
            </MenuItem>
            <MenuItem name="archive" label="Archive">
              Archive
            </MenuItem>
          </MenuContent>
        </Menu>
        <span mix={feedbackMetaStyles}>
          {lastAction
            ? `Selected: ${lastAction}`
            : "Choose an item from the menu"}
        </span>
      </div>
    );
  },
);

export const AccordionDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#AccordionDemoIsland`,
  function AccordionDemoIsland(_handle: Handle) {
    return () => (
      <div mix={demoStackStyles}>
        <Accordion defaultValue="tokens">
          <AccordionItem value="tokens">
            <AccordionTrigger>How do theme tokens work?</AccordionTrigger>
            <AccordionContent>
              <Text tone="muted">
                <code>themeRoot</code> emits CSS custom properties consumed by{" "}
                <code>tokens.*</code> inside Remix <code>css()</code> recipes.
                Switching themes updates every component with zero runtime CSS
                recomputation.
              </Text>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="islands">
            <AccordionTrigger>When do I need clientEntry?</AccordionTrigger>
            <AccordionContent>
              <Text tone="muted">
                Wrap interactive widgets that use <code>on()</code>,{" "}
                <code>ref()</code>, or <code>@remix-run/ui</code> state in{" "}
                <code>clientEntry()</code> so <code>createIslandRuntime</code>{" "}
                hydrates them selectively in the browser.
              </Text>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="density">
            <AccordionTrigger>
              How does compact density differ from standard?
            </AccordionTrigger>
            <AccordionContent>
              <Text tone="muted">
                <code>densityOverrides.compact</code> tightens{" "}
                <code>--hui-space</code>, <code>--hui-field-gap</code>, and{" "}
                <code>--hui-table-cell-padding</code> for dense studio layouts
                without shrinking typography.
              </Text>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    );
  },
);

export const TabsDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#TabsDemoIsland`,
  function TabsDemoIsland(_handle: Handle) {
    return () => (
      <div mix={demoStackStyles}>
        <Tabs defaultActiveTab="overview">
          <TabList aria-label="Component details">
            <Tab name="overview">Overview</Tab>
            <Tab name="specs">Specs</Tab>
            <Tab name="usage">Usage</Tab>
          </TabList>
          <TabPanel name="overview">
            <Text tone="muted">
              Keyboard-navigable tabs backed by <code>@remix-run/ui/tabs</code>{" "}
              with automatic roving tabindex and ARIA panel linkage.
            </Text>
          </TabPanel>
          <TabPanel name="specs">
            <Text tone="muted">
              Arrow Left / Right moves focus between tabs. Home / End jumps to
              the first or last enabled tab. Styled with{" "}
              <code>navigationStripStyles</code>.
            </Text>
          </TabPanel>
          <TabPanel name="usage">
            <Text tone="muted">
              Compose <code>Tabs</code>, <code>TabList</code>, <code>Tab</code>,
              and <code>TabPanel</code> with matching <code>name</code> props.
            </Text>
          </TabPanel>
        </Tabs>
      </div>
    );
  },
);

export const ToastDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#ToastDemoIsland`,
  function ToastDemoIsland(_handle: Handle) {
    const manager = createToastManager<ToastData>();
    let count = 0;

    function fire(tone: ToastTone, title: string, description: string) {
      count += 1;
      manager.add({
        title: `${title} #${count}`,
        description,
        timeout: 4500,
        data: { tone },
      });
    }

    return () => (
      <div mix={demoCenterStyles}>
        <Inline>
          <Button
            variant="secondary"
            mix={on("click", () =>
              fire(
                "neutral",
                "Catalog synced",
                "28 @harrhy/ui subpaths indexed from packages/ui.",
              ),
            )}
          >
            Neutral toast
          </Button>
          <Button
            variant="primary"
            mix={on("click", () =>
              fire(
                "success",
                "Release published",
                "Token bundle deployed to ui.harrhy.xyz.",
              ),
            )}
          >
            Success toast
          </Button>
          <Button
            variant="danger"
            mix={on("click", () =>
              fire(
                "danger",
                "Build warning",
                "Rate limit exceeded on preview worker.",
              ),
            )}
          >
            Danger toast
          </Button>
        </Inline>
        <Text tone="muted" style="font-size:0.8125rem">
          Click any button to trigger a live toast notification in the bottom
          corner.
        </Text>
        <Toaster manager={manager} label="Showcase notifications" />
      </div>
    );
  },
);

export const RangeDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#RangeDemoIsland`,
  function RangeDemoIsland(handle: Handle) {
    let threshold = 65;
    let concurrency = 8;
    return () => (
      <Stack style="width:100%;max-width:24rem">
        <div mix={rangeRowStyles}>
          <div mix={rangeHeaderStyles}>
            <label for="demo-range-threshold" mix={rangeLabelStyles}>
              Rate limit threshold
            </label>
            <output for="demo-range-threshold" mix={rangeValueStyles}>
              {threshold}%
            </output>
          </div>
          <Range
            id="demo-range-threshold"
            min={0}
            max={100}
            value={threshold}
            mix={on("input", (event) => {
              threshold = Number(event.currentTarget.value);
              handle.update();
            })}
          />
        </div>

        <div mix={rangeRowStyles}>
          <div mix={rangeHeaderStyles}>
            <label for="demo-range-workers" mix={rangeLabelStyles}>
              Max concurrent workers
            </label>
            <output for="demo-range-workers" mix={rangeValueStyles}>
              {concurrency} workers
            </output>
          </div>
          <Range
            id="demo-range-workers"
            min={1}
            max={32}
            step={1}
            value={concurrency}
            mix={on("input", (event) => {
              concurrency = Number(event.currentTarget.value);
              handle.update();
            })}
          />
        </div>
      </Stack>
    );
  },
);

export const SelectDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#SelectDemoIsland`,
  function SelectDemoIsland(handle: Handle) {
    let selected = "harbour";
    return () => (
      <div mix={demoStackStyles} style="max-width:22rem">
        <Field
          id="demo-select-theme"
          label="Default theme preset"
          description="Keyboard-accessible custom listbox backed by @remix-run/ui/select."
        >
          <Select
            id="demo-select-theme"
            name="preset"
            defaultValue={selected}
            onValueChange={(value) => {
              selected = value;
              handle.update();
            }}
            options={[
              { value: "clean", label: "Clean — editorial light" },
              { value: "harbour", label: "Harbour — coastal slate" },
              { value: "garden", label: "Garden — botanical paper" },
              { value: "graphite", label: "Graphite — neutral studio" },
              { value: "sluggers", label: "Sluggers — ballpark scorebook" },
            ]}
          />
        </Field>
        <span mix={feedbackMetaStyles}>Selected value: {selected}</span>
      </div>
    );
  },
);

export const ComboboxDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#ComboboxDemoIsland`,
  function ComboboxDemoIsland(handle: Handle) {
    let entity = "company-colab";
    let tags = ["remix", "design-system"];
    return () => (
      <div mix={demoStackStyles} style="max-width:26rem">
        <Field
          id="demo-searchable-entity"
          label="SearchableSelect"
          description="Filterable single-select with monograms and category badges."
        >
          <SearchableSelect
            id="demo-searchable-entity"
            name="entity"
            defaultValue={entity}
            fallbackMonogram
            onValueChange={(value) => {
              entity = value;
              handle.update();
            }}
            options={[
              {
                value: "company-colab",
                label: "CoLab Software",
                badge: "company",
              },
              {
                value: "company-spellbook",
                label: "Spellbook",
                badge: "company",
              },
              {
                value: "company-mysa",
                label: "Mysa Smart Thermostats",
                badge: "company",
              },
              {
                value: "group-cts-nl",
                label: "Computer Technology Society NL",
                badge: "group",
              },
              { value: "genesis", label: "Genesis", badge: "company" },
            ]}
          />
        </Field>

        <Field
          id="demo-tag-combobox"
          label="TagCombobox"
          description="Multi-value tag input with typeahead suggestions."
        >
          <TagCombobox
            id="demo-tag-combobox"
            name="tags"
            defaultTags={tags}
            onTagsChange={(next) => {
              tags = next;
              handle.update();
            }}
            suggestions={[
              "remix",
              "design-system",
              "atproto",
              "lean",
              "typescript",
              "accessibility",
            ]}
          />
        </Field>

        <span mix={feedbackMetaStyles}>
          entity={entity || "(none)"} · tags=[{tags.join(", ")}]
        </span>
      </div>
    );
  },
);

type BaseballPreviewSize = "small" | "medium" | "large";

const BASEBALL_SIZE_PRESETS: ReadonlyArray<{
  id: BaseballPreviewSize;
  label: string;
  maxWidth: string;
  note: string;
}> = [
  {
    id: "small",
    label: "Small",
    maxWidth: "19rem",
    note: "19rem · medallions + roster key",
  },
  {
    id: "medium",
    label: "Medium",
    maxWidth: "29rem",
    note: "29rem · positions + names",
  },
  {
    id: "large",
    label: "Large",
    maxWidth: "40rem",
    note: "40rem · full pills + stats",
  },
];

const sizeTabsBarStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: space(1),
  width: "100%",
  paddingBottom: space(1),
  borderBottom: `1px solid ${tokens.border}`,
});

const sizeTabListStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.1875rem",
  gap: "0.1875rem",
  background: tokens.canvas,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.control.radius,
});

const sizeTabButtonStyles = css({
  appearance: "none",
  border: 0,
  background: "transparent",
  color: tokens.muted,
  fontFamily: tokens.font.ui,
  fontSize: "0.8rem",
  fontWeight: 600,
  padding: "0.3rem 0.75rem",
  borderRadius: `calc(${tokens.control.radius} - 2px)`,
  cursor: "pointer",
  transition: "background 120ms ease, color 120ms ease",
  "&:hover": {
    color: tokens.ink,
  },
  "&[aria-selected=true]": {
    background: tokens.accent,
    color: tokens.onAccent,
  },
});

export const BaseballFieldDemoIsland = clientEntry(
  `${UI_ISLANDS_MODULE_URL}#BaseballFieldDemoIsland`,
  function BaseballFieldDemoIsland(
    handle: Handle<{
      label: string;
      players: readonly FieldPlayer[];
      initialSelectedId?: string;
    }>,
  ) {
    let selectedId = handle.props.initialSelectedId ?? "p5";
    let size: BaseballPreviewSize = "large";
    return () => {
      const selected = handle.props.players.find((p) => p.id === selectedId);
      const preset =
        BASEBALL_SIZE_PRESETS.find((p) => p.id === size) ??
        BASEBALL_SIZE_PRESETS[2]!;
      return (
        <div
          mix={css({
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: space(1.5),
            width: "100%",
          })}
        >
          <div mix={sizeTabsBarStyles}>
            <div
              role="tablist"
              aria-label="Field container size"
              mix={sizeTabListStyles}
            >
              {BASEBALL_SIZE_PRESETS.map((item) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={size === item.id}
                  mix={[
                    sizeTabButtonStyles,
                    on("click", () => {
                      size = item.id;
                      handle.update();
                    }),
                  ]}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span mix={feedbackMetaStyles}>{preset.note}</span>
          </div>
          <div
            style={`width:100%;max-width:${preset.maxWidth};transition:max-width 180ms ease`}
          >
            <BaseballField
              label={handle.props.label}
              players={handle.props.players}
              selectedId={selectedId}
              onSelect={(id) => {
                selectedId = id;
                handle.update();
              }}
            />
          </div>
          <span mix={feedbackMetaStyles}>
            {selected
              ? `Selected: ${selected.position} · ${selected.name}${selected.detail ? ` (${selected.detail})` : ""} — click any player on the diamond`
              : "Click any player on the diamond to inspect"}
          </span>
        </div>
      );
    };
  },
);
