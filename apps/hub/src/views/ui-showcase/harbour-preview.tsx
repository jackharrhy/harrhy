import { StudioSegmentedControl } from "@harrhy/ui/studio";
import type { Handle, RemixNode } from "remix/component";
import type { HarbourJobState } from "../../orbs/harbour-job.machine.gen.ts";
import type {
  HarbourActorCapabilities,
  HarbourCapability,
  HarbourManageSnapshot,
} from "../../orbs/harbour/store/index.ts";
import {
  HarbourManagePage,
  resolveActiveManageTab,
  resolveActivePortalTab,
} from "../harbour-manage.tsx";
import {
  FIXTURE_HARBOUR_ENTITIES,
  FIXTURE_HARBOUR_EVENTS,
  FIXTURE_HARBOUR_JOBS,
  FIXTURE_HARBOUR_NEWS,
  FIXTURE_HARBOUR_RELATIONS,
  FIXTURE_MEMBER_DIRECTORY,
  FIXTURE_NOW,
  SAMPLE_ANALYTICS,
  type HarbourProtoRole,
} from "./fixtures.ts";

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

  const allCapabilityTuples: HarbourManageSnapshot["capabilityTuples"] =
    isCoAdmin
      ? [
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
        ]
      : [];

  return {
    capabilities,
    entities: capabilities.canManageEntities
      ? FIXTURE_HARBOUR_ENTITIES
      : FIXTURE_HARBOUR_ENTITIES.filter((e) => managedSet.has(e.entity_id)),
    publicCompanies: FIXTURE_HARBOUR_ENTITIES.filter(
      (e) => e.entity_kind === "company",
    ),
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
        action: "grantRole",
        entity_kind: "entity",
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

const roleHref = (nextRole: HarbourProtoRole) => {
  const sp = new URLSearchParams();
  sp.set("role", nextRole);
  return `/prototypes/harbour-manage?${sp.toString()}`;
};

export interface HarbourManagePrototypeProps {
  role: HarbourProtoRole;
  tab?: string;
  jobStatusFilter?: HarbourJobState;
  memberFilter?: "members" | "non-members" | "all";
  q?: string;
  kind?: string;
  editId?: string;
  isNew?: boolean;
  entityId?: string;
}

export function HarbourManagePrototype(
  handle: Handle<HarbourManagePrototypeProps>,
) {
  return () => {
    const props = handle.props;
    const snapshot = buildHarbourPrototypeSnapshot(props.role);
    const isPortalRole =
      props.role === "technl-admin" || props.role === "technl-mod";
    const portalEntity = isPortalRole
      ? snapshot.entities.find((e) => e.entity_id === "technl")
      : undefined;
    const activeTab = portalEntity
      ? resolveActivePortalTab(props.tab, portalEntity, snapshot)
      : resolveActiveManageTab(props.tab, snapshot.capabilities);

    const roleSwitcher = (
      <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
        <span style="font-size:0.7rem;color:var(--hui-muted);font-family:var(--hui-font-mono)">
          View as
        </span>
        <StudioSegmentedControl
          options={(
            [
              ["superadmin", "Admin"],
              ["technl-admin", "techNL Portal"],
              ["technl-mod", "techNL Mod"],
              ["technl-coadmin", "Co-Admin"],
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

    return (
      <HarbourManagePage
        actorDid={actorDid}
        actorHandle={FIXTURE_MEMBER_DIRECTORY[actorDid]?.name}
        activeTab={activeTab}
        portalEntity={portalEntity}
        jobStatusFilter={props.jobStatusFilter ?? "pending"}
        memberFilter={props.memberFilter ?? "members"}
        entityKindFilter={props.kind}
        searchQuery={props.q}
        editId={props.editId}
        isNew={props.isNew}
        selectedEntityId={props.entityId}
        snapshot={snapshot}
        analytics={
          snapshot.capabilities.canReadAnalytics ? SAMPLE_ANALYTICS : null
        }
        basePath="/prototypes/harbour-manage"
        adminBasePath="/prototypes/harbour-manage?role=superadmin"
        actionPath="/prototypes/harbour-manage"
        portalHrefForEntity={() =>
          "/prototypes/harbour-manage?role=technl-admin"
        }
        extraQueryParams={{ role: props.role }}
        topRightSlot={roleSwitcher}
        extraNavSections={[
          {
            title: "@harrhy/ui",
            items: [
              {
                id: "back-primitives",
                label: "Component Library",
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
        ]}
        footerLabel="Preview mode"
        liveSiteHref="http://siliconharbour.localhost:4200/"
        memberDirectory={FIXTURE_MEMBER_DIRECTORY}
      />
    );
  };
}
