import OrbitFormal.Types
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Lists
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Sluggers

/-!
# Cedar-Style Differential Regression Testing (DRT) Scenario Definitions

Pure declarative ReBAC, row-transition, and parent-minting test fixtures
evaluated by `HarrhyFormal.Codegen.Ir` against Lean's exact mathematical semantics.
-/

namespace HarrhyFormal.Data.Drt

open OrbitFormal

def harbourScenario : RebacScenario :=
  { name := "harbour_multi_partner_delegation"
    modelName := "harbour"
    model := Harbour.harbourModel
    tuples :=
      [ { objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "system", objId := "harbour", rel := "manage_events", subjType := "entity", subjId := "technl", subjRel := some "admin" }
      , { objType := "entity", objId := "technl", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "genesis", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "acme", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "beta", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "acme", rel := "parent", subjType := "entity", subjId := "technl" }
      , { objType := "entity", objId := "beta", rel := "parent", subjType := "entity", subjId := "genesis" }
      , { objType := "entity", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
      , { objType := "entity", objId := "technl", rel := "moderator", subjType := "did", subjId := "did:plc:bob" }
      , { objType := "entity", objId := "genesis", rel := "admin", subjType := "did", subjId := "did:plc:carol" }
      , { objType := "job", objId := "job-acme-1", rel := "entity", subjType := "entity", subjId := "acme" }
      , { objType := "job", objId := "job-beta-1", rel := "entity", subjType := "entity", subjId := "beta" }
      , { objType := "audit", objId := "aud-1", rel := "scope_entity", subjType := "entity", subjId := "acme" }
      , { objType := "audit", objId := "aud-1", rel := "system", subjType := "system", subjId := "harbour" }
      ]
    queries :=
      [ { label := "superadmin holds entity#admin via system"
          objType := "entity", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:jack" }
      , { label := "superadmin moderates affiliate job"
          objType := "job", objId := "job-acme-1", rel := "moderate", subjType := "did", subjId := "did:plc:jack" }
      , { label := "partner admin can_grant_moderator on own entity"
          objType := "entity", objId := "technl", rel := "can_grant_moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner admin inherits moderator on affiliate entity"
          objType := "entity", objId := "acme", rel := "moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner admin inherits manage_entities on affiliate entity"
          objType := "entity", objId := "acme", rel := "manage_entities", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner admin inherits site-wide manage_events via userset grant"
          objType := "system", objId := "harbour", rel := "manage_events", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner admin can manage_events on another partner entity when granted"
          objType := "entity", objId := "beta", rel := "manage_events", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner mod moderates affiliate job"
          objType := "job", objId := "job-acme-1", rel := "moderate", subjType := "did", subjId := "did:plc:bob" }
      , { label := "adversarial: partner admin CANNOT escalate to superadmin"
          objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: partner mod CANNOT grant moderator"
          objType := "entity", objId := "technl", rel := "can_grant_moderator", subjType := "did", subjId := "did:plc:bob" }
      , { label := "adversarial: partner mod does NOT inherit admin userset grant"
          objType := "system", objId := "harbour", rel := "manage_events", subjType := "did", subjId := "did:plc:bob" }
      , { label := "adversarial: partner admin CANNOT moderate other partner job without manage_jobs grant"
          objType := "job", objId := "job-beta-1", rel := "moderate", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: partner admin CANNOT edit other partner entity without manage_entities grant"
          objType := "entity", objId := "beta", rel := "manage_entities", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: genesis admin CANNOT read technl affiliate audit"
          objType := "audit", objId := "aud-1", rel := "read", subjType := "did", subjId := "did:plc:carol" }
      , { label := "adversarial: outsider denied everything"
          objType := "job", objId := "job-acme-1", rel := "moderate", subjType := "did", subjId := "did:plc:mallory" }
      ] }

def teacmsScenario : RebacScenario :=
  { name := "teacms_site_folder_plugin_isolation"
    modelName := "teacms"
    model := TeaCMS.teacmsModel
    tuples :=
      [ { objType := "system", objId := "teacms", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "site", objId := "site-a", rel := "system", subjType := "system", subjId := "teacms" }
      , { objType := "site", objId := "site-a", rel := "owner", subjType := "did", subjId := "did:plc:andrew" }
      , { objType := "folder", objId := "folder-root", rel := "site", subjType := "site", subjId := "site-a" }
      , { objType := "folder", objId := "folder-sub", rel := "parent", subjType := "folder", subjId := "folder-root" }
      , { objType := "plugin", objId := "plugin-guestbook", rel := "site", subjType := "site", subjId := "site-a" }
      , { objType := "plugin", objId := "plugin-guestbook", rel := "viewer", subjType := "did", subjId := "did:plc:viewer" }
      ]
    queries :=
      [ { label := "site owner edits nested folder"
          objType := "folder", objId := "folder-sub", rel := "editor", subjType := "did", subjId := "did:plc:andrew" }
      , { label := "site owner views plugin"
          objType := "plugin", objId := "plugin-guestbook", rel := "viewer", subjType := "did", subjId := "did:plc:andrew" }
      , { label := "plugin viewer views plugin"
          objType := "plugin", objId := "plugin-guestbook", rel := "viewer", subjType := "did", subjId := "did:plc:viewer" }
      , { label := "adversarial: plugin viewer CANNOT edit site"
          objType := "site", objId := "site-a", rel := "editor", subjType := "did", subjId := "did:plc:viewer" }
      , { label := "adversarial: plugin viewer CANNOT edit folder"
          objType := "folder", objId := "folder-sub", rel := "editor", subjType := "did", subjId := "did:plc:viewer" }
      , { label := "superadmin owns site via system"
          objType := "site", objId := "site-a", rel := "owner", subjType := "did", subjId := "did:plc:jack" }
      ] }

def plowScenario : RebacScenario :=
  { name := "plow_owner_delegates_and_ingest_isolation"
    modelName := "plow"
    model := Plow.plowModel
    tuples :=
      [ { objType := "system", objId := "plow", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "system", objId := "plow", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:helper" }
      , { objType := "system", objId := "plow", rel := "ingest_live", subjType := "did", subjId := "did:web:plow-source" }
      ]
    queries :=
      [ { label := "owner sends campaigns via superadmin"
          objType := "system", objId := "plow", rel := "send_campaigns", subjType := "did", subjId := "did:plc:jack" }
      , { label := "delegate manages subscribers"
          objType := "system", objId := "plow", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:helper" }
      , { label := "adversarial: subscriber delegate CANNOT send campaigns"
          objType := "system", objId := "plow", rel := "send_campaigns", subjType := "did", subjId := "did:plc:helper" }
      , { label := "adversarial: source poller CANNOT manage subscribers"
          objType := "system", objId := "plow", rel := "manage_subscribers", subjType := "did", subjId := "did:web:plow-source" }
      , { label := "adversarial: owner is not implicitly a live ingester"
          objType := "system", objId := "plow", rel := "ingest_live", subjType := "did", subjId := "did:plc:jack" }
      , { label := "source poller ingests live snapshots"
          objType := "system", objId := "plow", rel := "ingest_live", subjType := "did", subjId := "did:web:plow-source" }
      ] }

def harbourCyclicParentScenario : RebacScenario :=
  { name := "harbour_cyclic_parent_termination"
    modelName := "harbour"
    model := Harbour.harbourModel
    tuples :=
      [ { objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "entity", objId := "a", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "b", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "a", rel := "parent", subjType := "entity", subjId := "b" }
      , { objType := "entity", objId := "b", rel := "parent", subjType := "entity", subjId := "a" }
      , { objType := "entity", objId := "b", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
      , { objType := "entity", objId := "b", rel := "moderator", subjType := "did", subjId := "did:plc:bob" }
      , { objType := "job", objId := "job-a", rel := "entity", subjType := "entity", subjId := "a" }
      , { objType := "entity", objId := "cycle-x", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "cycle-y", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "entity", objId := "cycle-x", rel := "parent", subjType := "entity", subjId := "cycle-y" }
      , { objType := "entity", objId := "cycle-y", rel := "parent", subjType := "entity", subjId := "cycle-x" }
      , { objType := "job", objId := "job-cycle-x", rel := "entity", subjType := "entity", subjId := "cycle-x" }
      ]
    queries :=
      [ { label := "cycle: entity:b admin inherits entity:a moderator across a<->b parent cycle"
          objType := "entity", objId := "a", rel := "moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "cycle: entity:b admin inherits entity:a manage_entities across a->b parent edge"
          objType := "entity", objId := "a", rel := "manage_entities", subjType := "did", subjId := "did:plc:alice" }
      , { label := "cycle: entity:b moderator moderates job on entity:a across a<->b parent cycle"
          objType := "job", objId := "job-a", rel := "moderate", subjType := "did", subjId := "did:plc:bob" }
      , { label := "cycle adversarial: entity:b admin does NOT escalate to entity:a admin across cycle"
          objType := "entity", objId := "a", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
      , { label := "cycle adversarial: entity:b admin does NOT escalate to superadmin across cycle"
          objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:alice" }
      , { label := "cycle adversarial: entity:b moderator does NOT escalate to entity:a manage_entities"
          objType := "entity", objId := "a", rel := "manage_entities", subjType := "did", subjId := "did:plc:bob" }
      , { label := "cycle adversarial: unprivileged cycle-x<->cycle-y terminates false for alice"
          objType := "entity", objId := "cycle-x", rel := "moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "cycle adversarial: unprivileged cycle-x<->cycle-y job moderate terminates false"
          objType := "job", objId := "job-cycle-x", rel := "moderate", subjType := "did", subjId := "did:plc:bob" }
      , { label := "cycle adversarial: outsider terminates false on a<->b parent cycle"
          objType := "entity", objId := "a", rel := "moderator", subjType := "did", subjId := "did:plc:mallory" }
      ] }

def listsScenario : RebacScenario :=
  { name := "lists_per_list_delegation_and_isolation"
    modelName := "lists"
    model := Lists.listsModel
    tuples :=
      [ { objType := "system", objId := "lists", rel := "admin", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "list", objId := "plow-alerts", rel := "system", subjType := "system", subjId := "lists" }
      , { objType := "list", objId := "harbour-weekly", rel := "system", subjType := "system", subjId := "lists" }
      , { objType := "system", objId := "lists", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:sys-helper" }
      , { objType := "list", objId := "harbour-weekly", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:harbour-sub-mgr" }
      , { objType := "list", objId := "harbour-weekly", rel := "send_campaigns", subjType := "did", subjId := "did:plc:harbour-sender" }
      ]
    queries :=
      [ { label := "system admin derives superadmin"
          objType := "system", objId := "lists", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
      , { label := "system admin sends campaigns on plow-alerts via list#system"
          objType := "list", objId := "plow-alerts", rel := "send_campaigns", subjType := "did", subjId := "did:plc:jack" }
      , { label := "system admin manages subscribers on harbour-weekly via list#system"
          objType := "list", objId := "harbour-weekly", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:jack" }
      , { label := "system manage_subscribers delegate inherits manage_subscribers on every list"
          objType := "list", objId := "plow-alerts", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:sys-helper" }
      , { label := "adversarial: system manage_subscribers delegate CANNOT send campaigns"
          objType := "list", objId := "plow-alerts", rel := "send_campaigns", subjType := "did", subjId := "did:plc:sys-helper" }
      , { label := "adversarial: system manage_subscribers delegate CANNOT escalate to superadmin"
          objType := "system", objId := "lists", rel := "superadmin", subjType := "did", subjId := "did:plc:sys-helper" }
      , { label := "per-list subscriber manager manages own list"
          objType := "list", objId := "harbour-weekly", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:harbour-sub-mgr" }
      , { label := "adversarial: per-list subscriber manager CANNOT manage distinct list (L1 != L2)"
          objType := "list", objId := "plow-alerts", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:harbour-sub-mgr" }
      , { label := "adversarial: per-list subscriber manager CANNOT send campaigns on own list"
          objType := "list", objId := "harbour-weekly", rel := "send_campaigns", subjType := "did", subjId := "did:plc:harbour-sub-mgr" }
      , { label := "per-list campaign sender sends on own list"
          objType := "list", objId := "harbour-weekly", rel := "send_campaigns", subjType := "did", subjId := "did:plc:harbour-sender" }
      , { label := "adversarial: per-list campaign sender CANNOT send on distinct list (L1 != L2)"
          objType := "list", objId := "plow-alerts", rel := "send_campaigns", subjType := "did", subjId := "did:plc:harbour-sender" }
      , { label := "adversarial: per-list campaign sender CANNOT manage subscribers on own list"
          objType := "list", objId := "harbour-weekly", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:harbour-sender" }
      , { label := "adversarial: outsider denied everything"
          objType := "list", objId := "harbour-weekly", rel := "manage_subscribers", subjType := "did", subjId := "did:plc:mallory" }
      ] }

def sluggersScenario : RebacScenario :=
  { name := "sluggers_app_admin_commissioner_and_team_isolation"
    modelName := "sluggers"
    model := Sluggers.sluggersModel
    tuples :=
      [ { objType := "system", objId := "sluggers", rel := "operator", subjType := "did", subjId := "did:plc:jack" }
      , { objType := "system", objId := "sluggers", rel := "app_admin", subjType := "did", subjId := "did:plc:michael" }
      , { objType := "league", objId := "lil-slug-crew", rel := "system", subjType := "system", subjId := "sluggers" }
      , { objType := "league", objId := "lil-slug-crew", rel := "commissioner", subjType := "did", subjId := "did:plc:commish" }
      , { objType := "league", objId := "lil-slug-crew", rel := "manager", subjType := "did", subjId := "did:plc:alice" }
      , { objType := "league", objId := "lil-slug-crew", rel := "manager", subjType := "did", subjId := "did:plc:bob" }
      , { objType := "team", objId := "1", rel := "league", subjType := "league", subjId := "lil-slug-crew" }
      , { objType := "team", objId := "2", rel := "league", subjType := "league", subjId := "lil-slug-crew" }
      , { objType := "team", objId := "1", rel := "manager", subjType := "did", subjId := "did:plc:alice" }
      , { objType := "team", objId := "2", rel := "manager", subjType := "did", subjId := "did:plc:bob" }
      ]
    queries :=
      [ { label := "operator holds app_admin and league commissioner"
          objType := "league", objId := "lil-slug-crew", rel := "commissioner", subjType := "did", subjId := "did:plc:jack" }
      , { label := "delegated app_admin holds league commissioner and team edit_lineup"
          objType := "team", objId := "1", rel := "edit_lineup", subjType := "did", subjId := "did:plc:michael" }
      , { label := "adversarial: delegated app_admin CANNOT escalate to operator"
          objType := "system", objId := "sluggers", rel := "operator", subjType := "did", subjId := "did:plc:michael" }
      , { label := "league commissioner edits any team lineup in league"
          objType := "team", objId := "2", rel := "edit_lineup", subjType := "did", subjId := "did:plc:commish" }
      , { label := "adversarial: league commissioner CANNOT escalate to app_admin"
          objType := "system", objId := "sluggers", rel := "app_admin", subjType := "did", subjId := "did:plc:commish" }
      , { label := "team 1 manager edits team 1 lineup"
          objType := "team", objId := "1", rel := "edit_lineup", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: team 1 manager CANNOT edit team 2 lineup"
          objType := "team", objId := "2", rel := "edit_lineup", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: outsider CANNOT view private league"
          objType := "league", objId := "lil-slug-crew", rel := "viewer", subjType := "did", subjId := "did:plc:mallory" }
      ] }

def allRebacScenarios : List RebacScenario :=
  [harbourScenario, harbourCyclicParentScenario, teacmsScenario, plowScenario, listsScenario, sluggersScenario]

def rowTransitionCases : List RowTransitionCase :=
  [ { label := "insert into authorized tenant scope"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-new-1", dbHasRow := false, dbScope := none, existingScope := none, inputScope := some "acme" }
  , { label := "adversarial: insert into foreign tenant scope denied"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-new-2", dbHasRow := false, dbScope := none, existingScope := none, inputScope := some "beta" }
  , { label := "insert global null-scope row by superadmin allowed"
      kind := "upsert", actorDid := "did:plc:jack", guardObjType := "entity", guardRel := "manage_events"
      pk := "ev-global-1", dbHasRow := false, dbScope := none, existingScope := none, inputScope := none }
  , { label := "adversarial: insert global null-scope row by tenant mod denied"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-global-1", dbHasRow := false, dbScope := none, existingScope := none, inputScope := none }
  , { label := "update existing row in authorized scope"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := some "acme" }
  , { label := "adversarial: cross-tenant PK overwrite with attacker inputScope denied"
      kind := "upsert", actorDid := "did:plc:carol", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := some "beta" }
  , { label := "adversarial: cross-tenant reparenting to unauthorized target scope denied"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := some "beta" }
  , { label := "legitimate bilateral reparenting across two authorized scopes"
      kind := "upsert", actorDid := "did:plc:alice", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := some "technl" }
  , { label := "adversarial: tenant mod cannot hijack existing global null-scope row"
      kind := "upsert", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "ev-global-1", dbHasRow := true, dbScope := none, existingScope := none, inputScope := some "acme" }
  , { label := "adversarial: cross-tenant delete with spoofed inputScope denied"
      kind := "delete", actorDid := "did:plc:carol", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := some "beta" }
  , { label := "authorized scoped delete omitting inputScope succeeds via existingScope"
      kind := "delete", actorDid := "did:plc:bob", guardObjType := "entity", guardRel := "moderator"
      pk := "job-acme-1", dbHasRow := true, dbScope := some "acme", existingScope := some "acme", inputScope := none }
  ]

def parentMintCases : List ParentMintCase :=
  [ { label := "superadmin may link company under company"
      actorDid := "did:plc:jack", entityId := "acme", entityKind := "company"
      relatedEntityId := "technl", relatedEntityKind := "company"
      probeEntityId := "beta", probeRel := "moderator" }
  , { label := "umbrella admin managing both child company and umbrella may mint parent"
      actorDid := "did:plc:alice", entityId := "acme", entityKind := "company"
      relatedEntityId := "technl", relatedEntityKind := "umbrella"
      probeEntityId := "beta", probeRel := "manage_entities" }
  , { label := "adversarial: unilateral parent hijack of foreign company denied"
      actorDid := "did:plc:alice", entityId := "beta", entityKind := "company"
      relatedEntityId := "technl", relatedEntityKind := "umbrella"
      probeEntityId := "beta", probeRel := "manage_entities" }
  , { label := "adversarial: non-system admin linking two non-umbrella companies denied parent tuple"
      actorDid := "did:plc:alice", entityId := "acme", entityKind := "company"
      relatedEntityId := "technl", relatedEntityKind := "company"
      probeEntityId := "beta", probeRel := "moderator" }
  , { label := "adversarial: self-parent cycle denied"
      actorDid := "did:plc:alice", entityId := "technl", entityKind := "company"
      relatedEntityId := "technl", relatedEntityKind := "umbrella"
      probeEntityId := "beta", probeRel := "moderator" }
  ]

end HarrhyFormal.Data.Drt
