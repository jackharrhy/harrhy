import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import {
  brutalistTheme,
  cleanTheme,
  dialTheme,
  gardenTheme,
  graphiteTheme,
  harbourTheme,
  jelloTheme,
  sluggersTheme,
  type ThemeTokens,
} from "@harrhy/ui/theme";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";
import type { UiCatalogGroupId } from "./ui-catalog.gen.ts";

export const SHOWCASE_THEMES = {
  clean: {
    label: "Clean",
    tagline: "Editorial",
    description:
      "Neutral editorial light theme — default base for docs and forms.",
    tokens: cleanTheme,
  },
  harbour: {
    label: "Harbour",
    tagline: "Silicon Harbour",
    description: "Coastal slate & maritime teal theme for Silicon Harbour.",
    tokens: harbourTheme,
  },
  garden: {
    label: "Garden",
    tagline: "Warm paper",
    description: "Warm organic paper & botanical green theme.",
    tokens: gardenTheme,
  },
  graphite: {
    label: "Graphite",
    tagline: "Studio",
    description:
      "Neutral high-contrast studio theme for Infra, TeaCMS, and Telemetry.",
    tokens: graphiteTheme,
  },
  brutalist: {
    label: "Brutalist",
    tagline: "Artbin",
    description: "Hard borders, sharp corners, and stark monochrome contrast.",
    tokens: brutalistTheme,
  },
  dial: {
    label: "Dial",
    tagline: "Radio",
    description: "Radio-room utility aesthetic with fine desktop list rules.",
    tokens: dialTheme,
  },
  jello: {
    label: "Jello",
    tagline: "Playful",
    description: "Playful rounded surfaces and expressive accent saturation.",
    tokens: jelloTheme,
  },
  sluggers: {
    label: "Sluggers",
    tagline: "Ballpark",
    description: "Ballpark scorebook theme crafted for Sluggers baseball UI.",
    tokens: sluggersTheme,
  },
} as const satisfies Record<
  string,
  {
    label: string;
    tagline: string;
    description: string;
    tokens: Readonly<ThemeTokens>;
  }
>;

export type ShowcaseThemeId = keyof typeof SHOWCASE_THEMES;

export type ShowcaseDensity = "standard" | "compact";

export type ComponentGroupId = Exclude<UiCatalogGroupId, "tokens">;

export interface ComponentGroupMeta {
  readonly id: ComponentGroupId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const COMPONENT_GROUPS: readonly ComponentGroupMeta[] = [
  {
    id: "actions",
    label: "Actions & Navigation",
    shortLabel: "Actions",
    description:
      "Buttons, links, clipboard copy islands, and offset pagination controls.",
  },
  {
    id: "forms",
    label: "Forms & Inputs",
    shortLabel: "Forms",
    description:
      "Accessible fields, inputs, textareas, checkboxes, custom selects, and searchable comboboxes.",
  },
  {
    id: "overlays",
    label: "Overlays & Disclosures",
    shortLabel: "Overlays",
    description:
      "Composable @remix-run/ui 0.16 primitives: DialogRoot, Popover, Tooltip, Menu, Accordion, and Tabs.",
  },
  {
    id: "feedback",
    label: "Feedback & Status",
    shortLabel: "Feedback",
    description:
      "Toast & Toaster notifications, notices, badges, progress bars, and surface panels.",
  },
  {
    id: "layout",
    label: "Layout & Studio Chrome",
    shortLabel: "Layout",
    description:
      "StudioShell, CollectionToolbar, semantic tables, breadcrumbs, collapsibles, and brand tiles.",
  },
  {
    id: "data",
    label: "Data, Code & Domain",
    shortLabel: "Data & Code",
    description:
      "Syntax-highlighted CodeBlock, AnalyticsBody dashboards, inline SVG icons, and Baseball scorebook.",
  },
] as const;

export type ShowcaseComponentSectionId =
  | "actions"
  | "forms"
  | "overlays"
  | "feedback"
  | "data-layout";

export interface ShowcaseComponentSectionMeta {
  readonly id: ShowcaseComponentSectionId;
  readonly title: string;
}

export const SHOWCASE_COMPONENT_SECTIONS: readonly ShowcaseComponentSectionMeta[] =
  [
    { id: "actions", title: "Actions" },
    { id: "forms", title: "Forms" },
    { id: "overlays", title: "Overlays" },
    { id: "feedback", title: "Feedback" },
    { id: "data-layout", title: "Data & Layout" },
  ] as const;

export type ShowcaseComponentSlug =
  | "button"
  | "copy-button"
  | "pagination"
  | "input"
  | "textarea"
  | "checkbox"
  | "range"
  | "select"
  | "combobox"
  | "dialog"
  | "popover"
  | "tooltip"
  | "menu"
  | "accordion"
  | "tabs"
  | "badge"
  | "notice"
  | "toast"
  | "panel"
  | "table"
  | "code-block"
  | "analytics"
  | "icons"
  | "studio"
  | "baseball";

export interface ShowcaseComponentMeta {
  readonly slug: ShowcaseComponentSlug;
  readonly title: string;
  readonly sidebarLabel: string;
  readonly section: ShowcaseComponentSectionId;
  readonly summary: string;
  readonly catalogIds: readonly string[];
  readonly usageSnippet: string;
}

export const SHOWCASE_COMPONENTS: readonly ShowcaseComponentMeta[] = [
  // Actions
  {
    slug: "button",
    title: "Button",
    sidebarLabel: "Button",
    section: "actions",
    summary:
      "Native button and link triggers with primary, secondary, quiet, and danger variants.",
    catalogIds: ["native"],
    usageSnippet: `import { Button, ButtonLink } from "@harrhy/ui/native";

<Button variant="primary">Save changes</Button>
<Button variant="secondary">Cancel</Button>
<ButtonLink href="/tokens" variant="quiet">View tokens</ButtonLink>`,
  },
  {
    slug: "copy-button",
    title: "Copy Button",
    sidebarLabel: "Copy Button",
    section: "actions",
    summary:
      "Clipboard button island with automatic copied confirmation state.",
    catalogIds: ["copy-button"],
    usageSnippet: `import { CopyButtonIsland } from "./client/ui-islands.tsx";

<CopyButtonIsland
  value="pnpm add @harrhy/ui"
  label="Copy command"
  copiedLabel="Copied!"
  variant="secondary"
/>`,
  },
  {
    slug: "pagination",
    title: "Pagination",
    sidebarLabel: "Pagination",
    section: "actions",
    summary:
      "Link-based offset pagination with range summary and previous/next navigation.",
    catalogIds: ["pagination"],
    usageSnippet: `import { Pagination } from "@harrhy/ui/pagination";

<Pagination
  total={142}
  limit={20}
  offset={40}
  itemLabel="entries"
  buildHref={(page) => \`/items?page=\${page}\`}
/>`,
  },

  // Forms
  {
    slug: "input",
    title: "Input & Field",
    sidebarLabel: "Input & Field",
    section: "forms",
    summary:
      "Accessible form fields that automatically wire labels, descriptions, and validation errors to inputs.",
    catalogIds: ["native"],
    usageSnippet: `import { Field, Input } from "@harrhy/ui/native";

<Field
  id="workspace-name"
  label="Workspace name"
  description="Shown in the studio header and navigation."
>
  <Input id="workspace-name" defaultValue="Silicon Harbour" />
</Field>`,
  },
  {
    slug: "textarea",
    title: "Textarea",
    sidebarLabel: "Textarea",
    section: "forms",
    summary:
      "Multi-line text input styled with control tokens and Field ARIA context.",
    catalogIds: ["native"],
    usageSnippet: `import { Field, Textarea } from "@harrhy/ui/native";

<Field id="bio" label="Description" description="Markdown supported.">
  <Textarea id="bio" rows={4} placeholder="Write a short summary..." />
</Field>`,
  },
  {
    slug: "checkbox",
    title: "Checkbox",
    sidebarLabel: "Checkbox",
    section: "forms",
    summary:
      "Themed native checkbox control paired with explicit <label> associations.",
    catalogIds: ["native"],
    usageSnippet: `import { Checkbox } from "@harrhy/ui/native";

<label style="display:inline-flex;align-items:center;gap:0.5rem">
  <Checkbox id="verified" defaultChecked />
  <span>Verified organization member</span>
</label>`,
  },
  {
    slug: "range",
    title: "Range",
    sidebarLabel: "Range",
    section: "forms",
    summary:
      "Native slider control with theme accent styling and live output readouts.",
    catalogIds: ["native"],
    usageSnippet: `import { Range } from "@harrhy/ui/native";
import { on, type Handle } from "remix/component";

function RateLimitSlider(handle: Handle) {
  let value = 65;
  return () => (
    <>
      <label for="limit">Rate limit ({value}%)</label>
      <Range
        id="limit"
        min={0}
        max={100}
        value={value}
        mix={on("input", (e) => {
          value = Number(e.currentTarget.value);
          handle.update();
        })}
      />
    </>
  );
}`,
  },
  {
    slug: "select",
    title: "Select",
    sidebarLabel: "Select",
    section: "forms",
    summary:
      "Keyboard-navigable custom dropdown listbox backed by @remix-run/ui/select.",
    catalogIds: ["select"],
    usageSnippet: `import { Field } from "@harrhy/ui/native";
import { Select } from "@harrhy/ui/select";

<Field id="preset" label="Theme preset">
  <Select
    id="preset"
    name="preset"
    defaultValue="harbour"
    options={[
      { value: "clean", label: "Clean" },
      { value: "harbour", label: "Harbour" },
    ]}
  />
</Field>`,
  },
  {
    slug: "combobox",
    title: "Combobox",
    sidebarLabel: "Combobox",
    section: "forms",
    summary:
      "Searchable single-select picker and multi-tag input with live filtering and typeahead.",
    catalogIds: ["combobox"],
    usageSnippet: `import { SearchableSelect, TagCombobox } from "@harrhy/ui/combobox";

<SearchableSelect
  name="entity"
  defaultValue="company-colab"
  fallbackMonogram
  options={[{ value: "company-colab", label: "CoLab Software", badge: "company" }]}
/>

<TagCombobox name="tags" defaultTags={["remix"]} suggestions={["remix", "lean"]} />`,
  },

  // Overlays
  {
    slug: "dialog",
    title: "Dialog",
    sidebarLabel: "Dialog",
    section: "overlays",
    summary:
      "Composable modal dialog with focus trapping, backdrop, and portal support via @remix-run/ui/dialog.",
    catalogIds: ["dialog"],
    usageSnippet: `import {
  DialogClose, DialogDescription, DialogRoot,
  DialogSurface, DialogTitle, DialogTrigger,
} from "@harrhy/ui/dialog";

<DialogRoot>
  <DialogTrigger variant="primary">Open Dialog</DialogTrigger>
  <DialogSurface backdrop portal>
    <DialogTitle>Confirm action</DialogTitle>
    <DialogDescription>This publishes your changes.</DialogDescription>
    <DialogClose variant="primary">Confirm</DialogClose>
  </DialogSurface>
</DialogRoot>`,
  },
  {
    slug: "popover",
    title: "Popover",
    sidebarLabel: "Popover",
    section: "overlays",
    summary:
      "Anchored floating surface with automatic collision handling and focus restoration.",
    catalogIds: ["popover"],
    usageSnippet: `import { Popover, PopoverContent, PopoverTrigger } from "@harrhy/ui/popover";
import { on, type Handle } from "remix/component";

function FilterPopover(handle: Handle) {
  let open = false;
  return () => (
    <Popover>
      <PopoverTrigger
        variant="secondary"
        mix={on("click", () => {
          open = !open;
          handle.update();
        })}
      >
        Open Popover
      </PopoverTrigger>
      <PopoverContent
        open={open}
        onHide={() => {
          open = false;
          handle.update();
        }}
      >
        Anchored popover content
      </PopoverContent>
    </Popover>
  );
}`,
  },
  {
    slug: "tooltip",
    title: "Tooltip",
    sidebarLabel: "Tooltip",
    section: "overlays",
    summary:
      "Hover and keyboard-focus hint popups coordinated through TooltipGroup.",
    catalogIds: ["tooltip"],
    usageSnippet: `import {
  Tooltip, TooltipContent, TooltipGroup, TooltipTrigger,
} from "@harrhy/ui/tooltip";

<TooltipGroup>
  <Tooltip>
    <TooltipTrigger variant="secondary">Hover me</TooltipTrigger>
    <TooltipContent placement="top" arrow>Helpful context</TooltipContent>
  </Tooltip>
</TooltipGroup>`,
  },
  {
    slug: "menu",
    title: "Menu",
    sidebarLabel: "Menu",
    section: "overlays",
    summary:
      "Action dropdown menu with keyboard roving focus and selection callbacks.",
    catalogIds: ["menu"],
    usageSnippet: `import { Menu, MenuContent, MenuItem, MenuTrigger } from "@harrhy/ui/menu";

<Menu>
  <MenuTrigger variant="secondary">Actions</MenuTrigger>
  <MenuContent onSelect={(item) => console.log("Selected:", item.name)}>
    <MenuItem name="edit">Edit entry</MenuItem>
    <MenuItem name="archive">Archive</MenuItem>
  </MenuContent>
</Menu>`,
  },
  {
    slug: "accordion",
    title: "Accordion",
    sidebarLabel: "Accordion",
    section: "overlays",
    summary:
      "Expandable disclosure sections backed by @remix-run/ui/accordion.",
    catalogIds: ["accordion"],
    usageSnippet: `import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@harrhy/ui/accordion";

<Accordion defaultValue="item-1">
  <AccordionItem value="item-1">
    <AccordionTrigger>How do theme tokens work?</AccordionTrigger>
    <AccordionContent>Tokens map to CSS custom properties.</AccordionContent>
  </AccordionItem>
</Accordion>`,
  },
  {
    slug: "tabs",
    title: "Tabs",
    sidebarLabel: "Tabs",
    section: "overlays",
    summary: "Keyboard-navigable tabbed panels with automatic ARIA wiring.",
    catalogIds: ["tabs"],
    usageSnippet: `import { Tab, TabList, TabPanel, Tabs } from "@harrhy/ui/tabs";

<Tabs defaultActiveTab="overview">
  <TabList aria-label="Details">
    <Tab name="overview">Overview</Tab>
    <Tab name="specs">Specs</Tab>
  </TabList>
  <TabPanel name="overview">Overview panel</TabPanel>
  <TabPanel name="specs">Specs panel</TabPanel>
</Tabs>`,
  },

  // Feedback
  {
    slug: "badge",
    title: "Badge",
    sidebarLabel: "Badge",
    section: "feedback",
    summary:
      "Compact metadata labels, studio status pills, and determinate progress indicators.",
    catalogIds: ["native", "primitives"],
    usageSnippet: `import { Badge, Progress } from "@harrhy/ui/native";
import { StudioStatusPill } from "@harrhy/ui/studio";

<Badge>company</Badge>
<StudioStatusPill status="published" label="healthy" />
<Progress value={72} max={100} />`,
  },
  {
    slug: "notice",
    title: "Notice",
    sidebarLabel: "Notice",
    section: "feedback",
    summary:
      "Inline callout banners with neutral, success, and danger semantic tones.",
    catalogIds: ["native"],
    usageSnippet: `import { Notice } from "@harrhy/ui/native";

<Notice tone="neutral">Changes sync automatically.</Notice>
<Notice tone="success">Published job posting.</Notice>
<Notice tone="danger">Rate limit exceeded.</Notice>`,
  },
  {
    slug: "toast",
    title: "Toast",
    sidebarLabel: "Toast",
    section: "feedback",
    summary:
      "Transient notification stack managed by createToastManager and Toaster.",
    catalogIds: ["toast"],
    usageSnippet: `import { createToastManager, Toaster, type ToastData } from "@harrhy/ui/toast";

const manager = createToastManager<ToastData>();
manager.add({ title: "Saved", data: { tone: "success" } });

<Toaster manager={manager} label="Notifications" />`,
  },
  {
    slug: "panel",
    title: "Panel",
    sidebarLabel: "Panel",
    section: "feedback",
    summary:
      "Elevated surface containers, collapsible disclosures, and breadcrumb trails.",
    catalogIds: ["native"],
    usageSnippet: `import { Collapsible, CollapsibleContent, CollapsibleTrigger, Heading, Panel } from "@harrhy/ui/native";

<Panel>
  <Heading level={3}>Workspace details</Heading>
  <Collapsible>
    <CollapsibleTrigger>Show metadata</CollapsibleTrigger>
    <CollapsibleContent>Additional details here.</CollapsibleContent>
  </Collapsible>
</Panel>`,
  },

  // Data & Layout
  {
    slug: "table",
    title: "Table",
    sidebarLabel: "Table",
    section: "data-layout",
    summary:
      "Semantic data table with responsive scroll container and theme-driven density.",
    catalogIds: ["native"],
    usageSnippet: `import {
  Table, TableBody, TableCell, TableContainer,
  TableHead, TableHeader, TableRow,
} from "@harrhy/ui/native";

<TableContainer>
  <Table>
    <TableHeader>
      <TableRow><TableHead>Name</TableHead><TableHead>Kind</TableHead></TableRow>
    </TableHeader>
    <TableBody>
      <TableRow><TableCell>CoLab</TableCell><TableCell>company</TableCell></TableRow>
    </TableBody>
  </Table>
</TableContainer>`,
  },
  {
    slug: "code-block",
    title: "Code Block",
    sidebarLabel: "Code Block",
    section: "data-layout",
    summary:
      "Syntax-highlighted code blocks powered by @harrhy/ui/code and @harrhy/ui/highlight.",
    catalogIds: ["code", "highlight", "rehype-highlight"],
    usageSnippet: `import { CodeBlock } from "@harrhy/ui/code";
import { highlightCode } from "@harrhy/ui/highlight";

const source = \`export const port = 4200;\n\`;
const tokens = highlightCode(source, { language: "ts", theme: "github-light" });

<CodeBlock label="example.ts" language="ts" source={source} tokens={tokens} />`,
  },
  {
    slug: "analytics",
    title: "Analytics",
    sidebarLabel: "Analytics",
    section: "data-layout",
    summary:
      "Traffic summary cards, time-series chart, and top-pages breakdown for OTLP dashboards.",
    catalogIds: ["analytics"],
    usageSnippet: `import { AnalyticsBody, type AnalyticsSummaryData } from "@harrhy/ui/analytics";

const summaryData: AnalyticsSummaryData = {
  days: 7,
  totals: {
    views: 4820,
    uniqueVisitors: 1940,
    avgDurationMs: 18,
    lcpAvgMs: 410,
    inpAvgMs: 24,
    clsAvg: 0.01,
  },
  series: [
    { ts: 1, label: "Nov 22", views: 240, uniqueVisitors: 112 },
    { ts: 2, label: "Nov 23", views: 360, uniqueVisitors: 164 },
  ],
  topPages: [
    { path: "/", views: 1620, avgMs: 14 },
    { path: "/jobs", views: 1180, avgMs: 21 },
  ],
};

<AnalyticsBody data={summaryData} />`,
  },
  {
    slug: "icons",
    title: "Icons",
    sidebarLabel: "Icons",
    section: "data-layout",
    summary:
      "Crisp inline SVG icons sized and colored automatically with design tokens.",
    catalogIds: ["icons"],
    usageSnippet: `import { Icon } from "@harrhy/ui/icons";

<Icon name="play" />
<Icon name="sync" />`,
  },
  {
    slug: "studio",
    title: "Studio Chrome",
    sidebarLabel: "Studio Chrome",
    section: "data-layout",
    summary:
      "App shell, sidebar navigation, segmented controls, toolbars, and brand tiles for studio apps.",
    catalogIds: ["studio", "brand-tile"],
    usageSnippet: `import {
  StudioDocument,
  StudioMainPane,
  StudioShell,
  StudioSidebarNav,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import { cleanTheme } from "@harrhy/ui/theme";

const sections: readonly StudioNavSection[] = [
  {
    title: "Workspace",
    items: [
      { id: "overview", label: "Overview", href: "/", active: true },
      { id: "jobs", label: "Jobs", href: "/jobs", badge: 4, badgeTone: "accent" },
    ],
  },
];

<StudioDocument title="Studio" theme={cleanTheme}>
  <StudioShell
    topLeft={<strong>Studio</strong>}
    sidebar={<StudioSidebarNav sections={sections} />}
  >
    <StudioMainPane>
      <h1>Overview</h1>
    </StudioMainPane>
  </StudioShell>
</StudioDocument>`,
  },
  {
    slug: "baseball",
    title: "Baseball Field",
    sidebarLabel: "Baseball Field",
    section: "data-layout",
    summary:
      "Interactive ballpark diamond and lineup position display for Sluggers scorebooks.",
    catalogIds: ["baseball"],
    usageSnippet: `import {
  BaseballField,
  BaseballScoreboard,
  type FieldPlayer,
  type ScoreboardTeam,
} from "@harrhy/ui/baseball";

const players: readonly FieldPlayer[] = [
  { id: "p1", name: "R. Mercer", position: "P", detail: "ERA 2.41" },
  { id: "p2", name: "C. Walsh", position: "C", detail: ".298" },
  { id: "p3", name: "J. Power", position: "1B", detail: ".312" },
  { id: "p4", name: "D. Noseworthy", position: "2B", detail: ".284" },
  { id: "p5", name: "T. Kavanagh", position: "SS", detail: ".305" },
  { id: "p6", name: "M. Hickey", position: "3B", detail: ".276" },
  { id: "p7", name: "K. Byrne", position: "LF", detail: ".291" },
  { id: "p8", name: "S. Collins", position: "CF", detail: ".319" },
  { id: "p9", name: "A. Pike", position: "RF", detail: ".268" },
];

<BaseballField
  label="St. John's Nine"
  players={players}
  selectedId="p5"
  onSelect={(id) => console.log("Selected player:", id)}
/>

const teams: readonly ScoreboardTeam[] = [
  { id: "shamrocks", name: "Shamrocks", innings: [0, 1, 2], runs: 3, hits: 6, errors: 1 },
  { id: "guards", name: "Guards", innings: [1, 0, null], runs: 1, hits: 4, errors: 0 },
];

<BaseballScoreboard
  label="Box Score"
  innings={["1", "2", "3"]}
  teams={teams}
/>`,
  },
] as const;

export const SHOWCASE_COMPONENT_BY_SLUG: Readonly<
  Record<ShowcaseComponentSlug, ShowcaseComponentMeta>
> = Object.fromEntries(SHOWCASE_COMPONENTS.map((c) => [c.slug, c])) as Record<
  ShowcaseComponentSlug,
  ShowcaseComponentMeta
>;

export const LEGACY_GROUP_TO_COMPONENT: Readonly<
  Record<ComponentGroupId, ShowcaseComponentSlug>
> = {
  actions: "button",
  forms: "input",
  overlays: "dialog",
  feedback: "badge",
  layout: "table",
  data: "code-block",
};

export type PrimitiveStoryId =
  | "buttons"
  | "forms"
  | "feedback"
  | "tables"
  | "analytics"
  | "code";

export const LEGACY_PRIMITIVE_TO_COMPONENT: Readonly<
  Record<PrimitiveStoryId, ShowcaseComponentSlug>
> = {
  buttons: "button",
  forms: "input",
  feedback: "badge",
  tables: "table",
  analytics: "analytics",
  code: "code-block",
};

export const LEGACY_PRIMITIVE_TO_GROUP: Readonly<
  Record<PrimitiveStoryId, ComponentGroupId>
> = {
  buttons: "actions",
  forms: "forms",
  feedback: "feedback",
  tables: "layout",
  analytics: "data",
  code: "data",
};

export type HarbourProtoRole =
  | "superadmin"
  | "org-admin"
  | "org-coadmin"
  | "org-mod";

export const SAMPLE_ANALYTICS: AnalyticsSummaryData = {
  days: 14,
  totals: {
    views: 4820,
    uniqueVisitors: 1940,
    avgDurationMs: 18,
    lcpAvgMs: 410,
    inpAvgMs: 24,
    clsAvg: 0.01,
  },
  series: [
    { ts: 1, label: "Nov 22", views: 240, uniqueVisitors: 112 },
    { ts: 2, label: "Nov 23", views: 295, uniqueVisitors: 138 },
    { ts: 3, label: "Nov 24", views: 360, uniqueVisitors: 164 },
    { ts: 4, label: "Nov 25", views: 412, uniqueVisitors: 182 },
    { ts: 5, label: "Nov 26", views: 380, uniqueVisitors: 171 },
    { ts: 6, label: "Nov 27", views: 490, uniqueVisitors: 210 },
    { ts: 7, label: "Nov 28", views: 545, uniqueVisitors: 235 },
  ],
  topPages: [
    { path: "/", views: 1620, avgMs: 14 },
    { path: "/jobs", views: 1180, avgMs: 21 },
    { path: "/events", views: 840, avgMs: 16 },
    { path: "/directory", views: 615, avgMs: 19 },
    { path: "/directory/colab", views: 310, avgMs: 12 },
  ],
  topReferrers: [
    { host: "example.org", views: 610 },
    { host: "bsky.app", views: 440 },
    { host: "github.com", views: 215 },
  ],
  topCountries: [
    { country: "CA", views: 4210 },
    { country: "US", views: 420 },
    { country: "GB", views: 110 },
  ],
  topBrowsers: [
    { browser: "Chrome", views: 2410 },
    { browser: "Safari", views: 1480 },
    { browser: "Firefox", views: 930 },
  ],
  topDevices: [
    { device: "desktop", views: 3120 },
    { device: "mobile", views: 1580 },
    { device: "tablet", views: 120 },
  ],
  topViewports: [
    { bucket: "desktop", views: 2210 },
    { bucket: "wide", views: 910 },
    { bucket: "mobile", views: 1580 },
  ],
};

export const FIXTURE_ENTITIES = [
  {
    id: "acme-org",
    slug: "acme-org",
    name: "Acme Org",
    kind: "company",
    website: "https://acme.example",
    description: "Regional industry association.",
    affiliations: [] as string[],
    isOrgMember: false,
  },
  {
    id: "genesis",
    slug: "genesis",
    name: "Genesis",
    kind: "company",
    website: "https://genesiscentre.ca",
    description: "NL innovation hub for technology startups.",
    affiliations: [] as string[],
    isOrgMember: false,
  },
  {
    id: "company-colab",
    slug: "colab",
    name: "CoLab Software",
    kind: "company",
    website: "https://colabsoftware.com",
    description: "Design review platform for mechanical engineering teams.",
    affiliations: ["acme-org", "genesis"],
    isOrgMember: true,
  },
  {
    id: "company-spellbook",
    slug: "spellbook",
    name: "Spellbook",
    kind: "company",
    website: "https://spellbook.legal",
    description: "AI contract drafting built in St. John's.",
    affiliations: ["acme-org"],
    isOrgMember: true,
  },
  {
    id: "company-mysa",
    slug: "mysa",
    name: "Mysa Smart Thermostats",
    kind: "company",
    website: "https://getmysa.com",
    description: "Smart energy products for electric heating & cooling.",
    affiliations: ["genesis"],
    isOrgMember: false,
  },
  {
    id: "group-cts-nl",
    slug: "cts-nl",
    name: "Computer Technology Society NL",
    kind: "group",
    website: "https://ctsnl.ca",
    description: "Weekly Thursday tech meetups in St. John's.",
    affiliations: [],
    isOrgMember: false,
  },
  {
    id: "person-jack-harrhy",
    slug: "jack-harrhy",
    name: "Jack Harrhy",
    kind: "person",
    website: "https://jackharrhy.com",
    description: "Software engineer & Silicon Harbour creator.",
    affiliations: [],
    isOrgMember: false,
  },
  {
    id: "project-silicon-harbour",
    slug: "silicon-harbour",
    name: "Silicon Harbour",
    kind: "project",
    website: "https://siliconharbour.dev",
    description: "Open community directory for NL tech.",
    affiliations: ["jack-harrhy"],
    isOrgMember: false,
  },
];

export const FIXTURE_NOW = Date.parse("2026-12-05T14:00:00Z");

export const FIXTURE_HARBOUR_ENTITIES: EnrichedHarbourEntity[] =
  FIXTURE_ENTITIES.map((e) => ({
    entity_id: e.id,
    entity_slug: e.slug,
    entity_name: e.name,
    entity_kind: e.kind,
    entity_description: e.description,
    entity_website: e.website,
    entity_logo_r2_key: null,
    entity_created_at: FIXTURE_NOW - 86_400_000 * 30,
    affiliations: e.affiliations,
    tags: [],
  }));

export const FIXTURE_HARBOUR_RELATIONS = [
  {
    entity_id: "company-colab",
    related_entity_id: "acme-org",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 20,
    verified_by: "member-jack",
    evidence_json: null,
  },
  {
    entity_id: "company-colab",
    related_entity_id: "genesis",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 20,
    verified_by: "member-jack",
    evidence_json: null,
  },
  {
    entity_id: "company-spellbook",
    related_entity_id: "acme-org",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 15,
    verified_by: "member-alice",
    evidence_json: null,
  },
  {
    entity_id: "company-mysa",
    related_entity_id: "genesis",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 15,
    verified_by: "member-jack",
    evidence_json: null,
  },
];

export const FIXTURE_HARBOUR_JOBS: EnrichedHarbourJob[] = [
  {
    job_id: "job-1",
    entity_id: "company-colab",
    job_title: "Staff Rust & Distributed Systems Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
    job_location: "St. John's, NL",
    job_description: null,
    apply_instructions: null,
    workplace_type: "Hybrid · St. John's",
    department: "Platform",
    pdf_r2_key: null,
    job_status: "pending",
    posted_at: FIXTURE_NOW - 7_200_000,
    expires_at: null,
    archived_at: null,
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_logo_r2_key: null,
    affiliations: ["acme-org", "genesis"],
    entity_tags: [],
    tags: ["rust"],
  },
  {
    job_id: "job-2",
    entity_id: "company-spellbook",
    job_title: "Senior Product Designer (AI Workflows)",
    job_url: "https://spellbook.legal/careers/designer",
    job_location: "St. John's, NL",
    job_description: null,
    apply_instructions: null,
    workplace_type: "Remote / Hybrid",
    department: "Design",
    pdf_r2_key: null,
    job_status: "pending",
    posted_at: FIXTURE_NOW - 18_000_000,
    expires_at: null,
    archived_at: null,
    entity_slug: "spellbook",
    entity_name: "Spellbook",
    entity_logo_r2_key: null,
    affiliations: ["acme-org"],
    entity_tags: [],
    tags: ["design", "ai"],
  },
  {
    job_id: "job-3",
    entity_id: "company-mysa",
    job_title: "Embedded Firmware Engineer",
    job_url: "https://getmysa.com/careers/firmware",
    job_location: "St. John's, NL",
    job_description: null,
    apply_instructions: null,
    workplace_type: "On-site · St. John's",
    department: "Hardware",
    pdf_r2_key: null,
    job_status: "pending",
    posted_at: FIXTURE_NOW - 86_400_000,
    expires_at: null,
    archived_at: null,
    entity_slug: "mysa",
    entity_name: "Mysa Smart Thermostats",
    entity_logo_r2_key: null,
    affiliations: ["genesis"],
    entity_tags: [],
    tags: ["embedded"],
  },
  {
    job_id: "job-4",
    entity_id: "company-colab",
    job_title: "Senior Frontend Engineer",
    job_url: "https://colabsoftware.com/careers/frontend",
    job_location: "St. John's, NL",
    job_description: null,
    apply_instructions: null,
    workplace_type: "Hybrid · St. John's",
    department: "Product",
    pdf_r2_key: null,
    job_status: "published",
    posted_at: FIXTURE_NOW - 86_400_000 * 3,
    expires_at: null,
    archived_at: null,
    entity_slug: "colab",
    entity_name: "CoLab Software",
    entity_logo_r2_key: null,
    affiliations: ["acme-org", "genesis"],
    entity_tags: [],
    tags: ["typescript"],
  },
  {
    job_id: "job-5",
    entity_id: "company-spellbook",
    job_title: "Applied ML Engineer",
    job_url: "https://spellbook.legal/careers/ml",
    job_location: "Remote",
    job_description: null,
    apply_instructions: null,
    workplace_type: "Remote",
    department: "AI",
    pdf_r2_key: null,
    job_status: "published",
    posted_at: FIXTURE_NOW - 86_400_000 * 4,
    expires_at: null,
    archived_at: null,
    entity_slug: "spellbook",
    entity_name: "Spellbook",
    entity_logo_r2_key: null,
    affiliations: ["acme-org"],
    entity_tags: [],
    tags: ["ai"],
  },
];

export const FIXTURE_HARBOUR_EVENTS: EnrichedHarbourEvent[] = [
  {
    event_id: "ev-cts-thursday",
    event_slug: "cts-nl-meetup",
    organizer_entity_id: "group-cts-nl",
    organizer_name: "Computer Technology Society NL",
    event_title: "CTS-NL Weekly Tech Meetup",
    event_description: "Informal weekly meetup for NL software developers.",
    event_location: "St. John's, NL",
    event_url: "https://ctsnl.ca",
    cover_r2_key: null,
    icon_r2_key: null,
    recurrence_rule: "WEEKLY",
    starts_at: FIXTURE_NOW + 86_400_000 * 4,
    ends_at: FIXTURE_NOW + 86_400_000 * 4 + 7_200_000,
    event_status: "published",
    organizer_slug: "cts-nl",
    tags: ["meetup"],
  },
  {
    event_id: "ev-org-mixer",
    event_slug: "org-winter-mixer",
    organizer_entity_id: "acme-org",
    organizer_name: "Acme Org",
    event_title: "Acme Org Winter Member Mixer",
    event_description: "Networking evening for member teams.",
    event_location: "Battery Facility, St. John's",
    event_url: "https://acme.example/events",
    cover_r2_key: null,
    icon_r2_key: null,
    recurrence_rule: null,
    starts_at: FIXTURE_NOW + 86_400_000 * 11,
    ends_at: FIXTURE_NOW + 86_400_000 * 11 + 10_800_000,
    event_status: "published",
    organizer_slug: "acme-org",
    tags: ["networking"],
  },
];

export const FIXTURE_HARBOUR_NEWS: EnrichedHarbourNews[] = [
  {
    news_id: "news-1",
    news_slug: "colab-series-b-growth",
    entity_id: "company-colab",
    news_title: "CoLab expands St. John's engineering team",
    news_excerpt: "CoLab is hiring across platform, product, and design.",
    news_url: "https://colabsoftware.com/blog",
    cover_r2_key: null,
    news_kind: "announcement",
    published_at: FIXTURE_NOW - 86_400_000 * 2,
    news_status: "published",
    entity_slug: "colab",
    entity_name: "CoLab Software",
    tags: [],
  },
];

export const FIXTURE_MEMBER_DIRECTORY: Record<
  string,
  { name: string; contact: string }
> = {
  "member-alice": { name: "Alice Chen", contact: "alice@acme.example" },
  "member-bob": { name: "Bob Walsh", contact: "bob@acme.example" },
  "member-jack": { name: "Jack Harrhy", contact: "jack@siliconharbour.dev" },
};
