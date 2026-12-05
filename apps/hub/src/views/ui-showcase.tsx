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
  CollectionJumpGrid,
  CollectionToolbar,
  RecordEditorPanel,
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

export type HarbourProtoTab =
  | "overview"
  | "jobs"
  | "entities"
  | "partners"
  | "analytics";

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

const FIXTURE_PENDING_JOBS = [
  {
    id: "job-1",
    title: "Staff Rust & Distributed Systems Engineer",
    entity: "CoLab Software",
    affiliation: "technl",
    workplace: "Hybrid · St. John's",
    posted: "2h ago",
  },
  {
    id: "job-2",
    title: "Senior Product Designer (AI Workflows)",
    entity: "Spellbook",
    affiliation: "technl",
    workplace: "Remote / Hybrid",
    posted: "5h ago",
  },
  {
    id: "job-3",
    title: "Embedded Firmware Engineer",
    entity: "Mysa Smart Thermostats",
    affiliation: "genesis",
    workplace: "On-site · St. John's",
    posted: "1d ago",
  },
];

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

const kpiStripStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))",
  gap: "0.65rem",
});

const kpiTileStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  padding: "0.65rem 0.85rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.18rem",
});

const kpiLabelStyles = css({
  fontSize: "0.68rem",
  fontFamily: tokens.font.mono,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: tokens.muted,
});

const kpiValueStyles = css({
  fontSize: "1.25rem",
  fontWeight: 700,
  fontFamily: tokens.font.display,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
});

const formGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(13rem, 1fr))",
  gap: "0.75rem",
});

const reviewRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.75rem",
  padding: "0.65rem 0.8rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
});

const monogramStyles = css({
  width: "1.9rem",
  height: "1.9rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: tokens.font.mono,
  fontSize: "0.72rem",
  fontWeight: 700,
  color: tokens.ink,
  flexShrink: 0,
});

const capGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(12.5rem, 1fr))",
  gap: "0.55rem",
});

const capTileStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.5rem 0.65rem",
  borderRadius: "5px",
  border: `1px solid ${tokens.border}`,
  background: tokens.canvas,
  fontSize: "0.75rem",
  fontFamily: tokens.font.mono,
  "&[data-enabled='true']": {
    borderColor: tokens.ink,
    background: tokens.surface,
    fontWeight: 600,
  },
});

const grantedPillStyles = css({
  fontSize: "0.66rem",
  fontFamily: tokens.font.mono,
  padding: "0.08rem 0.4rem",
  borderRadius: "4px",
  background: "#e6f4ea",
  color: "#137333",
  border: "1px solid #b7dfc4",
});

const scopedPillStyles = css({
  fontSize: "0.66rem",
  fontFamily: tokens.font.mono,
  padding: "0.08rem 0.4rem",
  borderRadius: "4px",
  background: tokens.canvas,
  color: tokens.muted,
  border: `1px solid ${tokens.border}`,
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

const ENTITY_KIND_LABELS: Record<string, string> = {
  company: "Company",
  partner: "Partner",
  group: "Group",
  education: "Education",
  person: "Person",
  project: "Project",
};

const PARTNER_LABELS: Record<string, string> = {
  technl: "techNL",
  genesis: "Genesis",
  bounce: "Bounce",
  "jack-harrhy": "Jack Harrhy",
};

function formatEntityKind(kind: string): string {
  return ENTITY_KIND_LABELS[kind] ?? kind;
}

function formatPartnerLabel(slug: string): string {
  return PARTNER_LABELS[slug] ?? slug;
}

export function renderHarbourManagePrototype(props: {
  role: HarbourProtoRole;
  tab: HarbourProtoTab;
  q?: string;
  kind?: string;
  editId?: string;
  isNew?: boolean;
  partnerId?: string;
}): RemixNode {
  const isSuperadmin = props.role === "superadmin";
  const isCoAdmin = props.role === "technl-coadmin";
  const isPartnerAdmin =
    isSuperadmin || isCoAdmin || props.role === "technl-admin";
  const canManageEntities = isSuperadmin || isCoAdmin;
  const canEditScopedEntities = isPartnerAdmin;
  const canReadAnalytics = isSuperadmin || isCoAdmin;

  const allowedTabs = new Set<HarbourProtoTab>([
    "overview",
    "jobs",
    "entities",
  ]);
  if (isPartnerAdmin) allowedTabs.add("partners");
  if (canReadAnalytics) allowedTabs.add("analytics");
  const activeTab: HarbourProtoTab = allowedTabs.has(props.tab)
    ? props.tab
    : "overview";

  const baseQs = (overrides: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    sp.set("role", overrides.role ?? props.role);
    const tab = overrides.tab ?? activeTab;
    if (tab) sp.set("tab", tab);
    if (overrides.kind) sp.set("kind", overrides.kind);
    if (overrides.q) sp.set("q", overrides.q);
    if (overrides.edit) sp.set("edit", overrides.edit);
    if (overrides.new) sp.set("new", overrides.new);
    if (overrides.partner) sp.set("partner", overrides.partner);
    return `/prototypes/harbour-manage?${sp.toString()}`;
  };

  const pendingJobs = isSuperadmin
    ? FIXTURE_PENDING_JOBS
    : FIXTURE_PENDING_JOBS.filter((j) => j.affiliation === "technl");

  const visibleEntities = FIXTURE_ENTITIES.filter((e) => {
    if (
      !canManageEntities &&
      e.id !== "technl" &&
      !e.affiliations.includes("technl")
    ) {
      return false;
    }
    if (props.kind && e.kind !== props.kind) return false;
    if (props.q) {
      const needle = props.q.toLowerCase();
      return (
        e.name.toLowerCase().includes(needle) ||
        e.slug.toLowerCase().includes(needle) ||
        e.description.toLowerCase().includes(needle)
      );
    }
    return true;
  });

  const sections: StudioNavSection[] = [
    {
      title: "Home",
      items: [
        {
          id: "overview",
          label: "Dashboard",
          href: baseQs({ tab: "overview" }),
          active: activeTab === "overview",
          badge:
            pendingJobs.length > 0 ? `${pendingJobs.length} to review` : null,
          badgeTone: "accent",
        },
        {
          id: "jobs",
          label: "Job Review",
          href: baseQs({ tab: "jobs" }),
          active: activeTab === "jobs",
          badge: pendingJobs.length,
        },
      ],
    },
    {
      title: "Directory",
      items: [
        {
          id: "entities",
          label: "Listings",
          href: baseQs({ tab: "entities" }),
          active: activeTab === "entities",
          badge: visibleEntities.length,
        },
      ],
    },
    ...(isPartnerAdmin || canReadAnalytics
      ? [
          {
            title: isSuperadmin ? "Partners & Insights" : "Organization",
            items: [
              ...(isPartnerAdmin
                ? [
                    {
                      id: "partners",
                      label: isSuperadmin ? "Partners" : "techNL Settings",
                      href: baseQs({ tab: "partners", partner: "technl" }),
                      active: activeTab === "partners",
                      badge: isSuperadmin ? "2" : null,
                    },
                  ]
                : []),
              ...(canReadAnalytics
                ? [
                    {
                      id: "analytics",
                      label: "Analytics",
                      href: baseQs({ tab: "analytics" }),
                      active: activeTab === "analytics",
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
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
  ];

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
          href: baseQs({ role: id }),
          active: props.role === id,
        }))}
      />
    </div>
  );

  let mainBody: RemixNode;
  if (activeTab === "overview") {
    mainBody = (
      <>
        <div mix={kpiStripStyles}>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Needs Review</span>
            <strong mix={kpiValueStyles}>{pendingJobs.length}</strong>
          </div>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Active Jobs</span>
            <strong mix={kpiValueStyles}>{isSuperadmin ? "105" : "42"}</strong>
          </div>
          <div mix={kpiTileStyles}>
            <span mix={kpiLabelStyles}>Directory Listings</span>
            <strong mix={kpiValueStyles}>{visibleEntities.length}</strong>
          </div>
          {canReadAnalytics && (
            <div mix={kpiTileStyles}>
              <span mix={kpiLabelStyles}>14-Day Views</span>
              <strong mix={kpiValueStyles}>4,820</strong>
            </div>
          )}
        </div>

        <div mix={sectionCardStyles}>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:0.5rem">
              <Heading level={2} style="font-size:0.96rem">
                Jobs Waiting for Review
              </Heading>
              <Badge>{pendingJobs.length} waiting</Badge>
            </div>
            <ButtonLink href={baseQs({ tab: "jobs" })} variant="quiet">
              View all →
            </ButtonLink>
          </div>
          {pendingJobs.map((job) => (
            <div key={job.id} mix={reviewRowStyles}>
              <div style="display:flex;align-items:center;gap:0.65rem;min-width:0">
                <span mix={monogramStyles}>
                  {job.entity.slice(0, 2).toUpperCase()}
                </span>
                <div style="display:flex;flex-direction:column;gap:0.1rem;min-width:0">
                  <strong style="font-size:0.86rem">{job.title}</strong>
                  <span style="font-size:0.76rem;color:var(--hui-muted)">
                    {job.entity} · {job.workplace} · {job.posted}
                  </span>
                </div>
              </div>
              <Inline>
                <Badge>{formatPartnerLabel(job.affiliation)}</Badge>
                <Button variant="primary">Approve</Button>
                <Button variant="secondary">Hide</Button>
                <Button variant="danger">Block</Button>
              </Inline>
            </div>
          ))}
        </div>

        <Stack>
          <Heading level={3}>Jump to Section</Heading>
          <CollectionJumpGrid
            cards={[
              {
                id: "entities",
                title: "Directory Listings",
                count: visibleEntities.length,
                description:
                  "Companies, groups, schools, people, and projects across Newfoundland and Labrador.",
                href: baseQs({ tab: "entities" }),
                createHref: canManageEntities
                  ? baseQs({ tab: "entities", new: "1" })
                  : undefined,
              },
              {
                id: "jobs",
                title: "Job Review",
                count: pendingJobs.length,
                description:
                  "Approve, hide, or block newly submitted and imported job postings.",
                href: baseQs({ tab: "jobs" }),
              },
              ...(isPartnerAdmin
                ? [
                    {
                      id: "partners",
                      title: isSuperadmin ? "Partners" : "techNL Settings",
                      count: isSuperadmin ? "2 partners" : undefined,
                      description: isSuperadmin
                        ? "Manage partner access, job posting controls, team members, and member directories."
                        : "Manage job posting controls, your techNL team, and verified member companies.",
                      href: baseQs({ tab: "partners", partner: "technl" }),
                    },
                  ]
                : []),
              ...(canReadAnalytics
                ? [
                    {
                      id: "analytics",
                      title: "Site Analytics",
                      count: "4.8k views",
                      description:
                        "Traffic trends, popular pages, and visitor insights for Silicon Harbour.",
                      href: baseQs({ tab: "analytics" }),
                    },
                  ]
                : []),
            ]}
          />
        </Stack>
      </>
    );
  } else if (activeTab === "entities") {
    const editing =
      canEditScopedEntities && props.editId
        ? visibleEntities.find((e) => e.id === props.editId)
        : undefined;
    const showNewForm = canManageEntities && Boolean(props.isNew);
    const kinds = [
      ["", "All"],
      ["company", "Companies"],
      ["partner", "Partners"],
      ["group", "Groups"],
      ["person", "People"],
      ["project", "Projects"],
    ] as const;

    mainBody = (
      <>
        <CollectionToolbar
          title="Directory Listings"
          count={visibleEntities.length}
          description={
            canManageEntities
              ? "Search, filter, update existing profiles, or add a new listing."
              : "Browse listings affiliated with techNL."
          }
          searchAction="/prototypes/harbour-manage"
          searchQuery={props.q}
          searchPlaceholder="Search listings..."
          hiddenFields={{
            role: props.role,
            tab: "entities",
            kind: props.kind,
          }}
          pills={kinds.map(([k, label]) => ({
            label,
            href: baseQs({ tab: "entities", kind: k || undefined, q: props.q }),
            active: (props.kind ?? "") === k,
          }))}
          createHref={
            canManageEntities
              ? baseQs({ tab: "entities", new: "1", kind: props.kind })
              : undefined
          }
          createLabel="+ New Listing"
        />

        {(editing || showNewForm) && (
          <RecordEditorPanel
            title={editing ? `Edit ${editing.name}` : "New Directory Listing"}
            subtitle={
              editing
                ? `siliconharbour.dev/directory/${editing.slug}`
                : "Add a company, group, person, or project"
            }
            closeHref={baseQs({
              tab: "entities",
              kind: props.kind,
              q: props.q,
            })}
          >
            <div mix={formGridStyles}>
              <Field id="e-name" label="Name">
                <Input
                  id="e-name"
                  value={editing?.name ?? ""}
                  placeholder="CoLab Software"
                />
              </Field>
              <Field id="e-slug" label="URL Path">
                <Input
                  id="e-slug"
                  value={editing?.slug ?? ""}
                  placeholder="colab"
                />
              </Field>
              <Field id="e-website" label="Website">
                <Input
                  id="e-website"
                  value={editing?.website ?? ""}
                  placeholder="https://..."
                />
              </Field>
            </div>
            <Field id="e-desc" label="Description">
              <Textarea
                id="e-desc"
                rows={2}
                value={editing?.description ?? ""}
              />
            </Field>
            <Inline>
              <Button variant="primary">Save Changes</Button>
              {editing && isSuperadmin && (
                <Button variant="danger">Delete Listing</Button>
              )}
            </Inline>
          </RecordEditorPanel>
        )}

        <div mix={sectionCardStyles}>
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Member Of</TableHead>
                  {canEditScopedEntities && <TableHead>Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleEntities.map((entity) => (
                  <TableRow key={entity.id}>
                    <TableCell>
                      <div>
                        <strong>{entity.name}</strong>
                      </div>
                      <div style="font-size:0.76rem;color:var(--hui-muted)">
                        {entity.website.replace(/^https?:\/\//, "")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge>{formatEntityKind(entity.kind)}</Badge>
                    </TableCell>
                    <TableCell>
                      {entity.affiliations.length > 0 ? (
                        <Inline>
                          {entity.affiliations.map((a) => (
                            <Badge key={a}>{formatPartnerLabel(a)}</Badge>
                          ))}
                        </Inline>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    {canEditScopedEntities && (
                      <TableCell>
                        <ButtonLink
                          href={baseQs({
                            tab: "entities",
                            edit: entity.id,
                            kind: props.kind,
                            q: props.q,
                          })}
                          variant="secondary"
                        >
                          Edit
                        </ButtonLink>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      </>
    );
  } else if (activeTab === "partners") {
    const companies = FIXTURE_ENTITIES.filter((e) => e.kind === "company");
    const partnerPermissions = [
      { label: "Directory & Listings", granted: true },
      { label: "All Job Postings", granted: true },
      { label: "Community Events", granted: true },
      { label: "News & Announcements", granted: false },
      { label: "Automated Imports", granted: false },
      { label: "Site Analytics", granted: true },
    ] as const;

    mainBody = (
      <>
        <CollectionToolbar
          title={isSuperadmin ? "Partner Setup — techNL" : "techNL Settings"}
          description="Control how new job postings are reviewed, manage your team, and keep the techNL member list up to date."
        />

        <div mix={sectionCardStyles}>
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.75rem">
            <div>
              <Heading level={3}>Job Intake Mode</Heading>
              <Text tone="muted">
                Choose whether new jobs from techNL members publish right away
                or wait for review first.
              </Text>
            </div>
            <Inline>
              <Button variant="primary">Publish Immediately</Button>
              <Button variant="secondary">Review First</Button>
              <Button variant="danger">Pause New Jobs</Button>
            </Inline>
          </div>
        </div>

        {isSuperadmin && (
          <div mix={sectionCardStyles}>
            <Heading level={3}>Site-Wide Access for techNL Admins</Heading>
            <Text tone="muted">
              Grant techNL admins extra access beyond their own member
              companies.
            </Text>
            <div mix={capGridStyles}>
              {partnerPermissions.map((perm) => (
                <div
                  key={perm.label}
                  data-enabled={perm.granted ? "true" : undefined}
                  mix={capTileStyles}
                >
                  <span style="font-family:var(--hui-font-ui)">
                    {perm.label}
                  </span>
                  <span
                    mix={perm.granted ? grantedPillStyles : scopedPillStyles}
                  >
                    {perm.granted ? "Enabled" : "Off"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div mix={sectionCardStyles}>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap">
            <Heading level={3}>techNL Team</Heading>
            <Badge>2 people</Badge>
          </div>
          {[
            {
              name: "Alice Chen",
              contact: "alice@technl.ca",
              role: "Partner Admin",
              canRemove: isSuperadmin,
            },
            {
              name: "Bob Walsh",
              contact: "bob@technl.ca",
              role: "Moderator",
              canRemove: isPartnerAdmin,
            },
          ].map((member) => (
            <div key={member.contact} mix={reviewRowStyles}>
              <div style="display:flex;flex-direction:column;gap:0.1rem">
                <strong style="font-size:0.84rem">{member.name}</strong>
                <span style="font-size:0.76rem;color:var(--hui-muted)">
                  {member.contact}
                </span>
              </div>
              <Inline>
                <Badge>{member.role}</Badge>
                {member.canRemove && <Button variant="quiet">Remove</Button>}
              </Inline>
            </div>
          ))}
        </div>

        <div mix={sectionCardStyles}>
          <Heading level={3}>techNL Member Companies</Heading>
          <Text tone="muted">
            Mark which companies belong to techNL so their jobs and events
            appear in the techNL feed and review queue.
          </Text>
          {companies.map((c) => (
            <div key={c.id} mix={reviewRowStyles}>
              <div>
                <strong>{c.name}</strong>
                <div style="font-size:0.78rem;color:var(--hui-muted)">
                  {c.description}
                </div>
              </div>
              <Button variant={c.isTechNlMember ? "primary" : "secondary"}>
                {c.isTechNlMember ? "✓ Member" : "+ Add as Member"}
              </Button>
            </div>
          ))}
        </div>
      </>
    );
  } else if (activeTab === "analytics") {
    mainBody = (
      <>
        <CollectionToolbar
          title="Site Analytics"
          description="Pageviews, visitors, and popular content across Silicon Harbour."
        />
        {renderAnalyticsBody(SAMPLE_ANALYTICS)}
      </>
    );
  } else {
    mainBody = (
      <>
        <CollectionToolbar
          title="Job Review"
          count={pendingJobs.length}
          description="Review newly submitted and imported job postings before they appear on the site."
        />
        <div mix={sectionCardStyles}>
          {pendingJobs.map((job) => (
            <div key={job.id} mix={reviewRowStyles}>
              <div style="display:flex;align-items:center;gap:0.65rem;min-width:0">
                <span mix={monogramStyles}>
                  {job.entity.slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <strong style="font-size:0.86rem">{job.title}</strong>
                  <div style="font-size:0.76rem;color:var(--hui-muted)">
                    {job.entity} · {job.workplace} · {job.posted}
                  </div>
                </div>
              </div>
              <Inline>
                <Badge>{formatPartnerLabel(job.affiliation)}</Badge>
                <Button variant="primary">Approve</Button>
                <Button variant="secondary">Hide</Button>
                <Button variant="secondary">Reject</Button>
                <Button variant="danger">Block</Button>
              </Inline>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <ShowcaseDocument
      title="Silicon Harbour Manage — @harrhy/ui"
      theme={compactGraphiteTheme}
    >
      {renderStudioShell({
        topLeft: (
          <>
            <a href={baseQs({ tab: "overview" })} mix={brandLinkStyles}>
              Silicon Harbour
            </a>
            <span mix={studioTopSlashStyles}>/</span>
            <span mix={studioTopCrumbStyles}>Manage</span>
          </>
        ),
        topRight: roleSwitcher,
        sidebar: (
          <StudioSidebarNav
            sections={sections}
            footer={
              <div mix={studioSidebarFooterRowStyles}>
                <span style="font-size:0.74rem;color:var(--hui-muted)">
                  Preview mode
                </span>
                <a
                  href="http://siliconharbour.localhost:4200/"
                  mix={studioFooterLinkStyles}
                >
                  Live site ↗
                </a>
              </div>
            }
          />
        ),
        main: <StudioMainPane>{mainBody}</StudioMainPane>,
      })}
    </ShowcaseDocument>
  );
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
