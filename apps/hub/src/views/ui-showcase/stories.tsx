import { AnalyticsBody } from "@harrhy/ui/analytics";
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
  studioFooterLinkStyles,
  StudioMainPane,
  StudioSegmentedControl,
  StudioShell,
  studioSidebarFooterRowStyles,
  StudioSidebarNav,
  studioTopCrumbStyles,
  studioTopSlashStyles,
  type StudioNavSection,
} from "@harrhy/ui/studio";
import { composeTheme, densityOverrides } from "@harrhy/ui/theme";
import type { Handle, RemixNode } from "remix/component";
import { DomainSwitcher } from "../domain-switcher.tsx";
import {
  FIXTURE_ENTITIES,
  SAMPLE_ANALYTICS,
  SHOWCASE_THEMES,
  type PrimitiveStoryId,
  type ShowcaseThemeId,
} from "./fixtures.ts";
import {
  brandLinkStyles,
  buildShowcaseNav,
  compactGraphiteTheme,
  formGridStyles,
  sectionCardStyles,
  ShowcaseDocument,
} from "./shell.tsx";

export function UiPrimitivesPage(
  handle: Handle<{
    story: PrimitiveStoryId;
    themeId: ShowcaseThemeId;
    isOperator?: boolean;
    requestUrl?: string;
  }>,
) {
  return () => {
    const props = handle.props;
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
                Open Harbour Prototype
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
                <Input id="demo-name" defaultValue="CoLab Software" />
              </Field>
              <Field
                id="demo-slug"
                label="Slug"
                error="Slug must be lowercase kebab-case"
              >
                <Input
                  id="demo-slug"
                  defaultValue="CoLab_Software"
                  aria-invalid="true"
                />
              </Field>
            </div>
            <Field id="demo-bio" label="Description">
              <Textarea
                id="demo-bio"
                rows={3}
                defaultValue="Design review platform for mechanical engineering teams."
              />
            </Field>
            <Inline>
              <Checkbox id="demo-member" defaultChecked>
                Verified member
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
                <Badge>group</Badge>
                <Badge>person</Badge>
                <Badge>project</Badge>
                <Badge>member</Badge>
              </Inline>
              <Progress value={72} max={100} />
            </div>
            <Notice tone="neutral">
              Neutral: Zanzibar ReBAC tuples are synced automatically on
              mutation.
            </Notice>
            <Notice tone="success">
              Success: Published job posting and emitted OTLP completion event.
            </Notice>
            <Notice tone="danger">
              Danger: Career-fair flood lever is paused. New jobs queue as
              pending.
            </Notice>
            <Panel>
              <Heading level={3}>Native Panel</Heading>
              <Text tone="muted">
                Surface container using the active theme&apos;s radius, border,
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
                      (system:harbour, manage_events, entity:acme-org#admin)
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
                            : "-"}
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
            <AnalyticsBody data={SAMPLE_ANALYTICS} />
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
        title={`@harrhy/ui | ${props.story} (${themeEntry.label})`}
        theme={composeTheme(themeEntry.tokens, densityOverrides.compact)}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref="/"
                />
              ) : (
                <a href="/" mix={brandLinkStyles}>
                  @harrhy/ui
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>{props.story}</span>
            </>
          }
          topRight={topRight}
          sidebar={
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
                    Harbour
                  </a>
                </div>
              }
            />
          }
        >
          <StudioMainPane>{storyBody}</StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}

export function TeaCmsPrototype(
  handle: Handle<{ isOperator?: boolean; requestUrl?: string }>,
) {
  return () => {
    const props = handle.props;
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
        title: "@harrhy/ui",
        items: [
          {
            id: "back",
            label: "All @harrhy/ui Stories",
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
        title="TeaCMS Prototype | @harrhy/ui"
        theme={compactGraphiteTheme}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref="/prototypes/teacms"
                />
              ) : (
                <a href="/prototypes/teacms" mix={brandLinkStyles}>
                  TeaCMS
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>jackharrhy.com (graphite)</span>
            </>
          }
          topRight={<Badge>graphiteTheme · compact</Badge>}
          sidebar={<StudioSidebarNav sections={sections} />}
        >
          <StudioMainPane>
            <CollectionToolbar
              title="TeaCMS Studio (cleanTheme)"
              description="Uses @harrhy/ui/studio with a page tree and plugin tabs."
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
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}

export function TelemetryPrototype(
  handle: Handle<{ isOperator?: boolean; requestUrl?: string }>,
) {
  return () => {
    const props = handle.props;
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
        title: "@harrhy/ui",
        items: [
          {
            id: "back",
            label: "All @harrhy/ui Stories",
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
        title="Telemetry Studio Prototype | @harrhy/ui"
        theme={compactGraphiteTheme}
      >
        <StudioShell
          topLeft={
            <>
              {props.isOperator ? (
                <DomainSwitcher
                  currentId="app:ui"
                  requestUrl={props.requestUrl ?? "https://ui.harrhy.xyz/"}
                  enabled
                  homeHref="/prototypes/telemetry"
                />
              ) : (
                <a href="/prototypes/telemetry" mix={brandLinkStyles}>
                  Telemetry Studio
                </a>
              )}
              <span mix={studioTopSlashStyles}>/</span>
              <span mix={studioTopCrumbStyles}>graphiteTheme · compact</span>
            </>
          }
          topRight={<Badge>OTLP Live</Badge>}
          sidebar={<StudioSidebarNav sections={sections} />}
        >
          <StudioMainPane>
            <CollectionToolbar
              title="Telemetry Studio (graphiteTheme)"
              description="Dark theme using @harrhy/ui/studio and @harrhy/ui/analytics."
            />
            <AnalyticsBody data={SAMPLE_ANALYTICS} />
          </StudioMainPane>
        </StudioShell>
      </ShowcaseDocument>
    );
  };
}
