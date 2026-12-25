import type { AnalyticsSummaryData } from "@harrhy/ui/analytics";
import {
  brutalistTheme,
  cleanTheme,
  dialTheme,
  gardenTheme,
  graphiteTheme,
  harbourTheme,
  jelloTheme,
  type ThemeTokens,
} from "@harrhy/ui/theme";
import type {
  EnrichedHarbourEntity,
  EnrichedHarbourEvent,
  EnrichedHarbourJob,
  EnrichedHarbourNews,
} from "../../orbs/harbour/store/index.ts";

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

export const FIXTURE_ENTITIES = [
  {
    id: "technl",
    slug: "technl",
    name: "techNL",
    kind: "company",
    website: "https://technl.ca",
    description: "Industry association for NL's technology sector.",
    affiliations: [] as string[],
    isTechNlMember: false,
  },
  {
    id: "genesis",
    slug: "genesis",
    name: "Genesis",
    kind: "company",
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
    related_entity_id: "technl",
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
    related_entity_id: "technl",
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
    affiliations: ["technl", "genesis"],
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
    affiliations: ["technl"],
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
    affiliations: ["technl", "genesis"],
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
    affiliations: ["technl"],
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
  "member-alice": { name: "Alice Chen", contact: "alice@technl.ca" },
  "member-bob": { name: "Bob Walsh", contact: "bob@technl.ca" },
  "member-jack": { name: "Jack Harrhy", contact: "jack@siliconharbour.dev" },
};
