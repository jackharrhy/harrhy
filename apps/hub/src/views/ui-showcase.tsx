import {
  renderAnalyticsBody,
  type AnalyticsSummaryData,
} from "@harrhy/ui/analytics";
import { CodeBlock } from "@harrhy/ui/code";
import {
  Badge,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  Breadcrumbs,
  BreadcrumbSeparator,
  Button,
  ButtonLink,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Field,
  Heading,
  Inline,
  Input,
  Notice,
  Panel,
  Progress,
  Range,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Textarea,
} from "@harrhy/ui/native";
import {
  CollectionToolbar,
  renderStudioShell,
  STUDIO_SIDEBAR_TOGGLE_SCRIPT,
  studioBodyStyles,
  studioFooterLinkStyles,
  studioSidebarFooterRowStyles,
  StudioSegmentedControl,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  StudioMainPane,
  StudioSidebarNav,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import {
  brutalistTheme,
  cleanTheme,
  composeTheme,
  densityOverrides,
  dialTheme,
  gardenTheme,
  graphiteTheme,
  harbourTheme,
  jelloTheme,
  themeRoot,
  themeStyles,
  tokens,
  type ThemeTokens,
} from "@harrhy/ui/theme";
import { css, type Handle, type RemixNode } from "remix/component";
import type { HarbourJobState } from "../orbs/harbour-job.machine.gen.ts";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
  HarbourActorCapabilities,
  HarbourCapability,
  HarbourManageSnapshot,
} from "../orbs/harbour-store.ts";
import {
  renderHarbourManagePage,
  resolveActiveManageTab,
} from "./harbour-manage.tsx";

export const SHOWCASE_THEMES = {
  clean: { label: "Clean", tokens: cleanTheme },
  harbour: { label: "Harbour", tokens: harbourTheme },
  garden: { label: "Garden", tokens: gardenTheme },
  graphite: { label: "Graphite", tokens: graphiteTheme },
  brutalist: { label: "Brutalist", tokens: brutalistTheme },
  dial: { label: "Dial", tokens: dialTheme },
  jello: { label: "Jello", tokens: jelloTheme },
} as const satisfies Record<
  string,
  { label: string; tokens: Readonly<ThemeTokens> }
>;

export type ShowcaseThemeId = keyof typeof SHOWCASE_THEMES;

export type PrimitiveStoryId =
  | "buttons"
  | "forms"
  | "feedback"
  | "tables"
  | "analytics"
  | "code";

export type HarbourProtoRole =
  | "superadmin"
  | "technl-admin"
  | "technl-coadmin"
  | "technl-mod";

const SAMPLE_ANALYTICS: AnalyticsSummaryData = {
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
    { host: "technl.ca", views: 610 },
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

const FIXTURE_ENTITIES = [
  {
    id: "technl",
    slug: "technl",
    name: "techNL",
    kind: "partner",
    website: "https://technl.ca",
    description: "Industry association for NL's technology sector.",
    affiliations: [] as string[],
    isTechNlMember: false,
  },
  {
    id: "genesis",
    slug: "genesis",
    name: "Genesis",
    kind: "partner",
    website: "https://genesiscentre.ca",
    description: "NL innovation hub for technology startups.",
    affiliations: [] as string[],
    isTechNlMember: false,
  },
  {
    id: "company-colab",
    slug: "colab",
    name: "CoLab Software",
    kind: "company",
    website: "https://colabsoftware.com",
    description: "Design review platform for mechanical engineering teams.",
    affiliations: ["technl", "genesis"],
    isTechNlMember: true,
  },
  {
    id: "company-spellbook",
    slug: "spellbook",
    name: "Spellbook",
    kind: "company",
    website: "https://spellbook.legal",
    description: "AI contract drafting built in St. John's.",
    affiliations: ["technl"],
    isTechNlMember: true,
  },
  {
    id: "company-mysa",
    slug: "mysa",
    name: "Mysa Smart Thermostats",
    kind: "company",
    website: "https://getmysa.com",
    description: "Smart energy products for electric heating & cooling.",
    affiliations: ["genesis"],
    isTechNlMember: false,
  },
  {
    id: "group-cts-nl",
    slug: "cts-nl",
    name: "Computer Technology Society NL",
    kind: "group",
    website: "https://ctsnl.ca",
    description: "Weekly Thursday tech meetups in St. John's.",
    affiliations: [],
    isTechNlMember: false,
  },
  {
    id: "person-jack-harrhy",
    slug: "jack-harrhy",
    name: "Jack Harrhy",
    kind: "person",
    website: "https://jackharrhy.com",
    description: "Software engineer & Silicon Harbour creator.",
    affiliations: [],
    isTechNlMember: false,
  },
  {
    id: "project-silicon-harbour",
    slug: "silicon-harbour",
    name: "Silicon Harbour",
    kind: "project",
    website: "https://siliconharbour.dev",
    description: "Open community directory for NL tech.",
    affiliations: ["jack-harrhy"],
    isTechNlMember: false,
  },
];

const FIXTURE_NOW = Date.parse("2026-12-05T14:00:00Z");

const FIXTURE_HARBOUR_ENTITIES: EnrichedHarbourEntity[] = FIXTURE_ENTITIES.map(
  (e) => ({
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
  }),
);

const FIXTURE_HARBOUR_RELATIONS = [
  {
    entity_id: "company-colab",
    related_entity_id: "technl",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 20,
    verified_by: "member-jack",
  },
  {
    entity_id: "company-colab",
    related_entity_id: "genesis",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 20,
    verified_by: "member-jack",
  },
  {
    entity_id: "company-spellbook",
    related_entity_id: "technl",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 15,
    verified_by: "member-alice",
  },
  {
    entity_id: "company-mysa",
    related_entity_id: "genesis",
    relation_kind: "member",
    verified_at: FIXTURE_NOW - 86_400_000 * 15,
    verified_by: "member-jack",
  },
];

const FIXTURE_HARBOUR_JOBS: EnrichedHarbourJob[] = [
  {
    job_id: "job-1",
    entity_id: "company-colab",
    job_title: "Staff Rust & Distributed Systems Engineer",
    job_url: "https://colabsoftware.com/careers/rust",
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
    affiliations: ["technl", "genesis"],
    tags: ["rust"],
  },
  {
    job_id: "job-2",
    entity_id: "company-spellbook",
    job_title: "Senior Product Designer (AI Workflows)",
    job_url: "https://spellbook.legal/careers/designer",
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
    affiliations: ["technl"],
    tags: ["design", "ai"],
  },
  {
    job_id: "job-3",
    entity_id: "company-mysa",
    job_title: "Embedded Firmware Engineer",
    job_url: "https://getmysa.com/careers/firmware",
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
    tags: ["embedded"],
  },
  {
    job_id: "job-4",
    entity_id: "company-colab",
    job_title: "Senior Frontend Engineer",
    job_url: "https://colabsoftware.com/careers/frontend",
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
    affiliations: ["technl", "genesis"],
    tags: ["typescript"],
  },
  {
    job_id: "job-5",
    entity_id: "company-spellbook",
    job_title: "Applied ML Engineer",
    job_url: "https://spellbook.legal/careers/ml",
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
    affiliations: ["technl"],
    tags: ["ai"],
  },
];

const FIXTURE_HARBOUR_EVENTS: EnrichedHarbourEvent[] = [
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
    event_id: "ev-technl-mixer",
    event_slug: "technl-winter-mixer",
    organizer_entity_id: "technl",
    organizer_name: "techNL",
    event_title: "techNL Winter Member Mixer",
    event_description: "Networking evening for techNL member teams.",
    event_location: "Battery Facility, St. John's",
    event_url: "https://technl.ca/events",
    cover_r2_key: null,
    icon_r2_key: null,
    recurrence_rule: null,
    starts_at: FIXTURE_NOW + 86_400_000 * 11,
    ends_at: FIXTURE_NOW + 86_400_000 * 11 + 10_800_000,
    event_status: "published",
    organizer_slug: "technl",
    tags: ["networking"],
  },
];

const FIXTURE_HARBOUR_NEWS: EnrichedHarbourNews[] = [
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

const FIXTURE_MEMBER_DIRECTORY: Record<
  string,
  { name: string; contact: string }
> = {
  "member-alice": { name: "Alice Chen", contact: "alice@technl.ca" },
  "member-bob": { name: "Bob Walsh", contact: "bob@technl.ca" },
  "member-jack": { name: "Jack Harrhy", contact: "jack@siliconharbour.dev" },
};

const compactGraphiteTheme = composeTheme(
  graphiteTheme,
  densityOverrides.compact,
);

const brandLinkStyles = css({
  color: tokens.ink,
  textDecoration: "none",
  fontFamily: tokens.font.display,
  fontWeight: 700,
  fontSize: "0.92rem",
  letterSpacing: "-0.02em",
  whiteSpace: "nowrap",
});

const sectionCardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.95rem 1.1rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
});

const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: "0.75rem",
});

const SHOWCASE_RESET_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
`;

function ShowcaseDocument(
  handle: Handle<{
    title: string;
    theme: Readonly<ThemeTokens>;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <html lang="en" {...themeRoot} mix={themeStyles(props.theme)}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{props.title}</title>
          <style>{SHOWCASE_RESET_CSS}</style>
        </head>
        <body mix={studioBodyStyles}>
          {props.children}
          <script>{STUDIO_SIDEBAR_TOGGLE_SCRIPT}</script>
        </body>
      </html>
    );
  };
}

function buildShowcaseNav(
  activeId: string,
  themeId: ShowcaseThemeId,
): StudioNavSection[] {
  const tq = `?theme=${themeId}`;
  return [
    {
      title: "In-Context Prototypes",
      items: [
        {
          id: "proto-harbour",
          label: "Silicon Harbour /manage",
          href: "/prototypes/harbour-manage",
          active: activeId === "proto-harbour",
          badge: "PR 2",
          badgeTone: "accent",
        },
        {
          id: "proto-teacms",
          label: "TeaCMS Studio",
          href: "/prototypes/teacms",
          active: activeId === "proto-teacms",
        },
        {
          id: "proto-telemetry",
          label: "Telemetry Studio",
          href: "/prototypes/telemetry",
          active: activeId === "proto-telemetry",
        },
      ],
    },
    {
      title: "@harrhy/ui Primitives",
      items: [
        {
          id: "buttons",
          label: "Buttons & Links",
          href: `/primitives/buttons${tq}`,
          active: activeId === "buttons",
        },
        {
          id: "forms",
          label: "Forms & Fields",
          href: `/primitives/forms${tq}`,
          active: activeId === "forms",
        },
        {
          id: "feedback",
          label: "Badges, Notices & Panels",
          href: `/primitives/feedback${tq}`,
          active: activeId === "feedback",
        },
        {
          id: "tables",
          label: "Tables & Disclosures",
          href: `/primitives/tables${tq}`,
          active: activeId === "tables",
        },
        {
          id: "analytics",
          label: "Analytics Dashboard",
          href: `/primitives/analytics${tq}`,
          active: activeId === "analytics",
        },
        {
          id: "code",
          label: "Code Blocks",
          href: `/primitives/code${tq}`,
          active: activeId === "code",
        },
      ],
    },
  ];
}

export function renderUiPrimitivesPage(props: {
  story: PrimitiveStoryId;
  themeId: ShowcaseThemeId;
}): RemixNode {
  const themeEntry = SHOWCASE_THEMES[props.themeId];
  const basePath = `/primitives/${props.story}`;

  const topRight = (
    <StudioSegmentedControl
      options={(Object.keys(SHOWCASE_THEMES) as ShowcaseThemeId[]).map(
        (tid) => ({
          label: tid,
          href: `${basePath}?theme=${tid}`,
          active: tid === props.themeId,
        }),
      )}
    />
  );

  let storyBody: RemixNode;
  switch (props.story) {
    case "buttons":
      storyBody = (
        <div mix={sectionCardStyles}>
          <Heading level={2}>Button Variants &amp; ButtonLink</Heading>
          <Text tone="muted">
            Rendered directly from <code>@harrhy/ui/native</code> under{" "}
            <code>{props.themeId}Theme</code>.
          </Text>
          <Inline>
            <Button variant="primary">Primary Action</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="quiet">Quiet</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
            <ButtonLink href="/prototypes/harbour-manage" variant="primary">
              Open Harbour Prototype →
            </ButtonLink>
          </Inline>
        </div>
      );
      break;
    case "forms":
      storyBody = (
        <div mix={sectionCardStyles}>
          <Heading level={2}>Fields, Inputs &amp; Controls</Heading>
          <div mix={formGridStyles}>
            <Field
              id="demo-name"
              label="Entity Name"
              description="Canonical public display name"
            >
              <Input id="demo-name" value="CoLab Software" />
            </Field>
            <Field
              id="demo-slug"
              label="Slug"
              error="Slug must be lowercase kebab-case"
            >
              <Input
                id="demo-slug"
                value="CoLab_Software"
                aria-invalid="true"
              />
            </Field>
          </div>
          <Field id="demo-bio" label="Description">
            <Textarea
              id="demo-bio"
              rows={3}
              value="Design review platform for mechanical engineering teams."
            />
          </Field>
          <Inline>
            <Checkbox id="demo-member" checked>
              Verified techNL member
            </Checkbox>
            <div style="min-width:12rem">
              <Range id="demo-range" min={0} max={100} value={65}>
                Rate limit threshold
              </Range>
            </div>
          </Inline>
        </div>
      );
      break;
    case "feedback":
      storyBody = (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Badges &amp; Progress</Heading>
            <Inline>
              <Badge>company</Badge>
              <Badge>partner</Badge>
              <Badge>person</Badge>
              <Badge>project</Badge>
              <Badge>technl</Badge>
            </Inline>
            <Progress value={72} max={100} />
          </div>
          <Notice tone="neutral">
            Neutral: Zanzibar ReBAC tuples are synced automatically on mutation.
          </Notice>
          <Notice tone="success">
            Success: Published job posting and emitted OTLP completion event.
          </Notice>
          <Notice tone="danger">
            Danger: Career-fair flood lever is paused — new jobs queue as
            pending.
          </Notice>
          <Panel>
            <Heading level={3}>Native Panel</Heading>
            <Text tone="muted">
              Clean surface container respecting active theme radius, border,
              and elevation tokens.
            </Text>
          </Panel>
        </Stack>
      );
      break;
    case "tables":
      storyBody = (
        <Stack>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Breadcrumbs &amp; Collapsible</Heading>
            <Breadcrumbs>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="/">@harrhy/ui</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator>/</BreadcrumbSeparator>
                <BreadcrumbItem>
                  <BreadcrumbPage>Tables &amp; Disclosures</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumbs>
            <Collapsible open>
              <CollapsibleTrigger>
                Inspect Zanzibar ReBAC Tuple Payload
              </CollapsibleTrigger>
              <CollapsibleContent>
                <Text tone="muted">
                  <code>
                    (system:harbour, manage_events, entity:technl#admin)
                  </code>
                </Text>
              </CollapsibleContent>
            </Collapsible>
          </div>
          <div mix={sectionCardStyles}>
            <Heading level={2}>Semantic Table</Heading>
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Entity</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Affiliations</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {FIXTURE_ENTITIES.slice(0, 5).map((e) => (
                    <TableRow key={e.id}>
                      <TableCell>
                        <strong>{e.name}</strong>
                      </TableCell>
                      <TableCell>
                        <Badge>{e.kind}</Badge>
                      </TableCell>
                      <TableCell>
                        {e.affiliations.length
                          ? e.affiliations.join(", ")
                          : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        </Stack>
      );
      break;
    case "analytics":
      storyBody = (
        <Stack>
          <CollectionToolbar
            title="Analytics Dashboard (@harrhy/ui/analytics)"
            description="Shared KPI strip, traffic series, and 6-panel breakdown used by Telemetry Studio, TeaCMS, and Silicon Harbour."
          />
          {renderAnalyticsBody(SAMPLE_ANALYTICS)}
        </Stack>
      );
      break;
    case "code":
      storyBody = (
        <div mix={sectionCardStyles}>
          <Heading level={2}>CodeBlock (@harrhy/ui/code)</Heading>
          <CodeBlock
            label="Zanzibar.lean"
            language="lean"
            source={`theorem harbour_no_superadmin_escalation (tuples : List Tuple) (sysId did : String)
    (hNoDirect : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "superadmin")) :
    ¬ Derives Data.Harbour.harbourModel tuples "system" sysId "superadmin" "did" did := by
  intro h; cases h with | step hlk hrw => ...`}
          />
        </div>
      );
      break;
  }

  return (
    <ShowcaseDocument
      title={`@harrhy/ui — ${props.story} (${themeEntry.label})`}
      theme={composeTheme(themeEntry.tokens, densityOverrides.compact)}
    >
      {renderStudioShell({
        topLeft: (
          <>
            <a href="/" mix={brandLinkStyles}>
              @harrhy/ui
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>{props.story}</span>
          </>
        ),
        topRight,
        sidebar: (
          <StudioSidebarNav
            sections={buildShowcaseNav(props.story, props.themeId)}
            footer={
              <div mix={studioSidebarFooterRowStyles}>
                <span style="font-family:var(--hui-font-mono);font-size:0.72rem;color:var(--hui-muted)">
                  theme: {props.themeId}
                </span>
                <a
                  href="/prototypes/harbour-manage"
                  mix={studioFooterLinkStyles}
                >
                  Harbour →
                </a>
              </div>
            }
          />
        ),
        main: <StudioMainPane>{storyBody}</StudioMainPane>,
      })}
    </ShowcaseDocument>
  );
}

function buildHarbourPrototypeSnapshot(
  role: HarbourProtoRole,
): HarbourManageSnapshot {
  const isSuperadmin = role === "superadmin";
  const isCoAdmin = role === "technl-coadmin";
  const isTechNlAdmin = isCoAdmin || role === "technl-admin";

  const systemCapabilities: HarbourCapability[] = isSuperadmin
    ? [
        "manage_entities",
        "manage_jobs",
        "manage_events",
        "manage_news",
        "manage_imports",
        "read_analytics",
      ]
    : isCoAdmin
      ? ["manage_entities", "manage_jobs", "manage_events", "read_analytics"]
      : [];

  const technlScopedEntityIds = [
    "technl",
    "company-colab",
    "company-spellbook",
  ];

  const capabilities: HarbourActorCapabilities = {
    isSuperadmin,
    systemCapabilities,
    canManageEntities: isSuperadmin || isCoAdmin,
    canManageJobs: isSuperadmin || isCoAdmin,
    canManageEvents: isSuperadmin || isCoAdmin,
    canManageNews: isSuperadmin,
    canManageImports: isSuperadmin,
    canReadAnalytics: isSuperadmin || isCoAdmin,
    adminEntityIds: isSuperadmin
      ? ["technl", "genesis"]
      : isTechNlAdmin
        ? ["technl"]
        : [],
    moderatorEntityIds: role === "technl-mod" ? ["technl"] : [],
    managedEntityIds: isSuperadmin
      ? FIXTURE_HARBOUR_ENTITIES.map((e) => e.entity_id)
      : isCoAdmin
        ? FIXTURE_HARBOUR_ENTITIES.map((e) => e.entity_id)
        : technlScopedEntityIds,
  };

  const managedSet = new Set(capabilities.managedEntityIds);
  const adminSet = new Set(capabilities.adminEntityIds);

  const allPolicies = [
    {
      partner_entity_id: "technl",
      flood_mode: "normal",
      updated_by: "member-jack",
      updated_at: FIXTURE_NOW - 3_600_000,
    },
    {
      partner_entity_id: "genesis",
      flood_mode: "throttle",
      updated_by: "member-jack",
      updated_at: FIXTURE_NOW - 86_400_000,
    },
  ];

  const allRoleTuples: HarbourManageSnapshot["roleTuples"] = [
    {
      entity_id: "technl",
      relation: "admin",
      subject_did: "member-alice",
    },
    {
      entity_id: "technl",
      relation: "moderator",
      subject_did: "member-bob",
    },
  ];

  const allCapabilityTuples: HarbourManageSnapshot["capabilityTuples"] = [
    {
      capability: "manage_entities",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    },
    {
      capability: "manage_jobs",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    },
    {
      capability: "manage_events",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    },
    {
      capability: "read_analytics",
      subject_type: "entity",
      subject_id: "technl",
      subject_relation: "admin",
    },
  ];

  return {
    capabilities,
    entities: capabilities.canManageEntities
      ? FIXTURE_HARBOUR_ENTITIES
      : FIXTURE_HARBOUR_ENTITIES.filter((e) => managedSet.has(e.entity_id)),
    relations: capabilities.canManageEntities
      ? FIXTURE_HARBOUR_RELATIONS
      : FIXTURE_HARBOUR_RELATIONS.filter(
          (r) =>
            managedSet.has(r.entity_id) || adminSet.has(r.related_entity_id),
        ),
    jobs: capabilities.canManageJobs
      ? FIXTURE_HARBOUR_JOBS
      : FIXTURE_HARBOUR_JOBS.filter((j) => managedSet.has(j.entity_id)),
    events: capabilities.canManageEvents
      ? FIXTURE_HARBOUR_EVENTS
      : FIXTURE_HARBOUR_EVENTS.filter(
          (ev) =>
            ev.organizer_entity_id !== null &&
            managedSet.has(ev.organizer_entity_id),
        ),
    news: capabilities.canManageNews
      ? FIXTURE_HARBOUR_NEWS
      : FIXTURE_HARBOUR_NEWS.filter(
          (n) => n.entity_id !== null && managedSet.has(n.entity_id),
        ),
    importSources: capabilities.canManageImports
      ? [
          {
            source_id: "greenhouse-colab",
            adapter: "greenhouse",
            entity_id: "company-colab",
            config_json: '{"board":"colab"}',
            enabled: 1,
            last_run_at: FIXTURE_NOW - 3_600_000,
            last_status: "ok",
            last_error: null,
          },
        ]
      : [],
    partnerPolicies: isSuperadmin
      ? allPolicies
      : allPolicies.filter((p) => adminSet.has(p.partner_entity_id)),
    roleTuples: isSuperadmin
      ? allRoleTuples
      : allRoleTuples.filter((t) => adminSet.has(t.entity_id)),
    capabilityTuples: isSuperadmin ? allCapabilityTuples : [],
    auditLog: [
      {
        audit_id: "audit-1",
        actor_did: "member-alice",
        action: "moderateJob",
        entity_kind: "job",
        entity_id: "job-4",
        scope_entity_id: "technl",
        before_json: null,
        after_json: null,
        reason: null,
        created_at: FIXTURE_NOW - 7_200_000,
      },
      {
        audit_id: "audit-2",
        actor_did: "member-jack",
        action: "setPartnerPolicy",
        entity_kind: "partner_policy",
        entity_id: "technl",
        scope_entity_id: "technl",
        before_json: null,
        after_json: null,
        reason: null,
        created_at: FIXTURE_NOW - 86_400_000,
      },
    ],
  };
}

export function renderHarbourManagePrototype(props: {
  role: HarbourProtoRole;
  tab: string;
  jobStatusFilter?: HarbourJobState | "all";
  q?: string;
  kind?: string;
  editId?: string;
  isNew?: boolean;
  partnerId?: string;
}): RemixNode {
  const snapshot = buildHarbourPrototypeSnapshot(props.role);
  const activeTab = resolveActiveManageTab(props.tab, snapshot.capabilities);

  const roleHref = (nextRole: HarbourProtoRole) => {
    const sp = new URLSearchParams();
    sp.set("role", nextRole);
    sp.set("tab", activeTab);
    if (props.partnerId) sp.set("partner", props.partnerId);
    return `/prototypes/harbour-manage?${sp.toString()}`;
  };

  const roleSwitcher = (
    <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
      <span style="font-size:0.7rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
        View as
      </span>
      <StudioSegmentedControl
        options={(
          [
            ["superadmin", "Admin"],
            ["technl-coadmin", "techNL Co-Admin"],
            ["technl-admin", "techNL Admin"],
            ["technl-mod", "techNL Moderator"],
          ] as const
        ).map(([id, label]) => ({
          label,
          href: roleHref(id),
          active: props.role === id,
        }))}
      />
    </div>
  );

  const actorDid =
    props.role === "superadmin"
      ? "member-jack"
      : props.role === "technl-mod"
        ? "member-bob"
        : "member-alice";

  return renderHarbourManagePage({
    actorDid,
    actorHandle: FIXTURE_MEMBER_DIRECTORY[actorDid]?.name,
    activeTab,
    jobStatusFilter: props.jobStatusFilter ?? "all",
    entityKindFilter: props.kind,
    searchQuery: props.q,
    editId: props.editId,
    isNew: props.isNew,
    selectedPartnerId: props.partnerId,
    snapshot,
    analytics: snapshot.capabilities.canReadAnalytics ? SAMPLE_ANALYTICS : null,
    basePath: "/prototypes/harbour-manage",
    actionPath: "/prototypes/harbour-manage",
    extraQueryParams: { role: props.role },
    topRightSlot: roleSwitcher,
    extraNavSections: [
      {
        title: "UI Showcase",
        items: [
          {
            id: "back-primitives",
            label: "← Component Library",
            href: "/primitives/buttons?theme=graphite",
          },
          {
            id: "proto-teacms",
            label: "TeaCMS Preview",
            href: "/prototypes/teacms",
          },
          {
            id: "proto-telemetry",
            label: "Telemetry Preview",
            href: "/prototypes/telemetry",
          },
        ],
      },
    ],
    footerLabel: "Preview mode",
    liveSiteHref: "http://siliconharbour.localhost:4200/",
    memberDirectory: FIXTURE_MEMBER_DIRECTORY,
  });
}

export function renderTeaCmsPrototype(): RemixNode {
  const sections: StudioNavSection[] = [
    {
      title: "Pages (jackharrhy.com)",
      items: [
        {
          id: "home",
          label: "/ (Home)",
          href: "/prototypes/teacms",
          active: true,
        },
        { id: "now", label: "/now", href: "/prototypes/teacms" },
        {
          id: "blog",
          label: "/blog/orbs",
          href: "/prototypes/teacms",
          badge: "public",
        },
        {
          id: "draft",
          label: "/drafts/artbin",
          href: "/prototypes/teacms",
          badge: "space",
        },
      ],
    },
    {
      title: "Site Plugins",
      items: [
        {
          id: "guestbook",
          label: "Guestbook",
          href: "/prototypes/teacms",
          badge: "12",
        },
        {
          id: "contact",
          label: "Contact Form",
          href: "/prototypes/teacms",
          badge: "2",
        },
        { id: "analytics", label: "Analytics", href: "/prototypes/teacms" },
      ],
    },
    {
      title: "UI Showcase",
      items: [
        {
          id: "back",
          label: "← All @harrhy/ui Stories",
          href: "/primitives/buttons",
        },
        {
          id: "harbour",
          label: "Harbour /manage Prototype",
          href: "/prototypes/harbour-manage",
        },
      ],
    },
  ];

  return (
    <ShowcaseDocument
      title="TeaCMS Prototype — @harrhy/ui"
      theme={compactGraphiteTheme}
    >
      {renderStudioShell({
        topLeft: (
          <>
            <a href="/prototypes/teacms" mix={brandLinkStyles}>
              TeaCMS
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>jackharrhy.com (graphite)</span>
          </>
        ),
        topRight: <Badge>graphiteTheme · compact</Badge>,
        sidebar: <StudioSidebarNav sections={sections} />,
        main: (
          <StudioMainPane>
            <CollectionToolbar
              title="TeaCMS Studio (cleanTheme)"
              description="Same @harrhy/ui/studio shell, clean paper palette, page tree + plugin tabs."
              rightSlot={<Button variant="primary">Publish to ATProto</Button>}
            />
            <div mix={sectionCardStyles}>
              <Field id="cms-title" label="Page Title">
                <Input id="cms-title" value="World of Orbs" />
              </Field>
              <Field id="cms-body" label="Markdown Body">
                <Textarea
                  id="cms-body"
                  rows={6}
                  value={`# World of Orbs\n\nOne canonical stack: Remix 3 + Pure Lean 4 Core + @harrhy/orbit + @harrhy/ui.`}
                />
              </Field>
            </div>
          </StudioMainPane>
        ),
      })}
    </ShowcaseDocument>
  );
}

export function renderTelemetryPrototype(): RemixNode {
  const sections: StudioNavSection[] = [
    {
      title: "Telemetry Studio",
      items: [
        {
          id: "analytics",
          label: "Analytics",
          href: "/prototypes/telemetry",
          active: true,
        },
        {
          id: "logs",
          label: "Live OTLP Logs",
          href: "/prototypes/telemetry",
          badge: "18ms",
        },
        {
          id: "topology",
          label: "Lean Topology",
          href: "/prototypes/telemetry",
        },
      ],
    },
    {
      title: "UI Showcase",
      items: [
        {
          id: "back",
          label: "← All @harrhy/ui Stories",
          href: "/primitives/buttons?theme=graphite",
        },
        {
          id: "harbour",
          label: "Harbour /manage Prototype",
          href: "/prototypes/harbour-manage",
        },
      ],
    },
  ];

  return (
    <ShowcaseDocument
      title="Telemetry Studio Prototype — @harrhy/ui"
      theme={compactGraphiteTheme}
    >
      {renderStudioShell({
        topLeft: (
          <>
            <a href="/prototypes/telemetry" mix={brandLinkStyles}>
              Telemetry Studio
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>graphiteTheme · compact</span>
          </>
        ),
        topRight: <Badge>OTLP Live</Badge>,
        sidebar: <StudioSidebarNav sections={sections} />,
        main: (
          <StudioMainPane>
            <CollectionToolbar
              title="Telemetry Studio (graphiteTheme)"
              description="Dark engineering theme over the exact same @harrhy/ui/studio + @harrhy/ui/analytics components."
            />
            {renderAnalyticsBody(SAMPLE_ANALYTICS)}
          </StudioMainPane>
        ),
      })}
    </ShowcaseDocument>
  );
}
