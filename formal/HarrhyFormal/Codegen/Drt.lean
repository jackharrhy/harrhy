import HarrhyFormal.Data.Types
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Machines
import HarrhyFormal.Data.Operations
import HarrhyFormal.Semantics.Zanzibar
import HarrhyFormal.Semantics.Operations
import HarrhyFormal.Semantics.StateMachine

/-!
# Cedar-Style Differential Regression Testing (DRT) Vector Codegen

Evaluates canonical ReBAC queries (positive, inherited, delegated, and adversarial
escalation / cross-tenant isolation cases) and full state-machine transition matrices
inside Lean 4, emitting `packages/orbit/src/drt-vectors.gen.ts` so the TypeScript
runtime is differentially tested against Lean's exact mathematical semantics.
-/

namespace HarrhyFormal.Codegen.Drt

open HarrhyFormal.Data
open HarrhyFormal.Data.Operations
open HarrhyFormal.Semantics.Zanzibar
open HarrhyFormal.Semantics.Operations
open HarrhyFormal.Semantics.StateMachine

private structure RebacQuery where
  label : String
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String

private structure RebacScenario where
  name : String
  modelName : String
  model : ModelSpec
  tuples : List Tuple
  queries : List RebacQuery

private def harbourScenario : RebacScenario :=
  { name := "harbour_multi_partner_delegation"
    modelName := "harbour"
    model := Data.Harbour.harbourModel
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

private def teacmsScenario : RebacScenario :=
  { name := "teacms_site_folder_plugin_isolation"
    modelName := "teacms"
    model := Data.TeaCMS.teacmsModel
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

private def plowScenario : RebacScenario :=
  { name := "plow_owner_delegates_and_ingest_isolation"
    modelName := "plow"
    model := Data.Plow.plowModel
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

private def renderTuple (t : Tuple) : String :=
  let subjRelPart := match t.subjRel with
    | none => ""
    | some sr => s!", subjectRelation: \"{sr}\""
  s!"      \{ objectType: \"{t.objType}\", objectId: \"{t.objId}\", relation: \"{t.rel}\", subjectType: \"{t.subjType}\", subjectId: \"{t.subjId}\"{subjRelPart} },"

private def renderQuery (sc : RebacScenario) (q : RebacQuery) : String :=
  let expected := evalRebac 16 sc.model sc.tuples q.objType q.objId q.rel q.subjType q.subjId
  s!"      \{ label: \"{q.label}\", objectType: \"{q.objType}\", objectId: \"{q.objId}\", relation: \"{q.rel}\", subjectType: \"{q.subjType}\", subjectId: \"{q.subjId}\", expected: {expected} },"

private def renderScenario (sc : RebacScenario) : String :=
  let tuplesStr := String.intercalate "\n" (sc.tuples.map renderTuple)
  let queriesStr := String.intercalate "\n" (sc.queries.map (renderQuery sc))
  String.intercalate "\n"
    [ "  {"
    , s!"    name: \"{sc.name}\","
    , s!"    model: \"{sc.modelName}\","
    , "    tuples: ["
    , tuplesStr
    , "    ],"
    , "    queries: ["
    , queriesStr
    , "    ],"
    , "  },"
    ]

private def renderMachineVectors (m : MachineSpec) : String :=
  let pairs := m.states.flatMap fun st =>
    m.events.map fun ev =>
      let res := match step m st ev with
        | some next => s!"\"{next}\""
        | none => "null"
      s!"      \{ state: \"{st}\", event: \"{ev}\", expected: {res} },"
  String.intercalate "\n"
    [ "  {"
    , s!"    machine: \"{m.tsPrefix}\","
    , "    vectors: ["
    , String.intercalate "\n" pairs
    , "    ],"
    , "  },"
    ]

private structure RowTransitionCase where
  label : String
  kind : String -- "upsert" | "delete"
  actorDid : String
  guardObjType : String
  guardRel : String
  pk : String
  dbHasRow : Bool
  dbScope : Option String
  existingScope : Option String
  inputScope : Option String

private def rowTransitionCases : List RowTransitionCase :=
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

private def renderOptStr : Option String → String
  | none => "null"
  | some s => s!"\"{s}\""

private def renderRowTransitionVector (c : RowTransitionCase) : String :=
  let store : Store := { model := harbourScenario.model, tuples := harbourScenario.tuples, systemId := "harbour" }
  let db : RowStore := if c.dbHasRow then [{ pk := c.pk, scope := c.dbScope, rev := 1 }] else []
  let actor : Subject := { subjType := "did", subjId := c.actorDid }
  let op : MutationSpec :=
    { name := s!"test_{c.kind}"
      group := "DRT"
      description := c.label
      guardObjType := c.guardObjType
      guardRel := c.guardRel
      scopeCol := some "scope_id"
      writes := [] }
  let (allowed, nextScope) :=
    if c.kind == "upsert" then
      match stepUpsert store db actor op c.pk c.existingScope c.inputScope with
      | none => (false, none)
      | some db' => (true, (db'.lookup c.pk).bind (·.scope))
    else
      match stepDelete store db actor op c.pk c.existingScope c.inputScope with
      | none => (false, none)
      | some _ => (true, none)
  s!"  \{ label: \"{c.label}\", kind: \"{c.kind}\", actorDid: \"{c.actorDid}\", guardObjType: \"{c.guardObjType}\", guardRel: \"{c.guardRel}\", pk: \"{c.pk}\", dbHasRow: {c.dbHasRow}, dbScope: {renderOptStr c.dbScope}, existingScope: {renderOptStr c.existingScope}, inputScope: {renderOptStr c.inputScope}, expectedAllowed: {allowed}, expectedNextScope: {renderOptStr nextScope} },"

private structure ParentMintCase where
  label : String
  actorDid : String
  entityId : String
  entityKind : String
  relatedEntityId : String
  relatedEntityKind : String
  probeEntityId : String
  probeRel : String

private def parentMintCases : List ParentMintCase :=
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

private def renderParentMintVector (c : ParentMintCase) : String :=
  let store : Store := { model := harbourScenario.model, tuples := harbourScenario.tuples, systemId := "harbour" }
  let actor : Subject := { subjType := "did", subjId := c.actorDid }
  let allowed := canGrantParentTuple store actor c.entityId c.entityKind c.relatedEntityId c.relatedEntityKind
  let probeBefore := check store actor c.probeRel { objType := "entity", objId := c.probeEntityId }
  let probeAfter := match stepGrantParentTuple store actor c.entityId c.entityKind c.relatedEntityId c.relatedEntityKind with
    | none => probeBefore
    | some store' => check store' actor c.probeRel { objType := "entity", objId := c.probeEntityId }
  s!"  \{ label: \"{c.label}\", actorDid: \"{c.actorDid}\", entityId: \"{c.entityId}\", entityKind: \"{c.entityKind}\", relatedEntityId: \"{c.relatedEntityId}\", relatedEntityKind: \"{c.relatedEntityKind}\", expectedAllowed: {allowed}, probeEntityId: \"{c.probeEntityId}\", probeRel: \"{c.probeRel}\", probeBefore: {probeBefore}, probeAfter: {probeAfter} },"

def emitDrtVectorsTs : String :=
  let rebacScenarios := [harbourScenario, teacmsScenario, plowScenario]
  let rebacBody := String.intercalate "\n" (rebacScenarios.map renderScenario)
  let machineBody := String.intercalate "\n" (Data.Machines.allMachines.map renderMachineVectors)
  let rowTransBody := String.intercalate "\n" (rowTransitionCases.map renderRowTransitionVector)
  let parentMintBody := String.intercalate "\n" (parentMintCases.map renderParentMintVector)
  String.intercalate "\n"
    [ "// AUTO-GENERATED by `mise run formal` from `formal/HarrhyFormal/Codegen/Drt.lean`."
    , "// Cedar-style Differential Regression Testing (DRT) oracle vectors evaluated in Lean 4."
    , ""
    , "interface RebacDrtTuple {"
    , "  readonly objectType: string;"
    , "  readonly objectId: string;"
    , "  readonly relation: string;"
    , "  readonly subjectType: string;"
    , "  readonly subjectId: string;"
    , "  readonly subjectRelation?: string;"
    , "}"
    , ""
    , "interface RebacDrtQuery {"
    , "  readonly label: string;"
    , "  readonly objectType: string;"
    , "  readonly objectId: string;"
    , "  readonly relation: string;"
    , "  readonly subjectType: string;"
    , "  readonly subjectId: string;"
    , "  readonly expected: boolean;"
    , "}"
    , ""
    , "export interface RebacDrtScenario {"
    , "  readonly name: string;"
    , "  readonly model: \"harbour\" | \"teacms\" | \"plow\";"
    , "  readonly tuples: readonly RebacDrtTuple[];"
    , "  readonly queries: readonly RebacDrtQuery[];"
    , "}"
    , ""
    , "interface MachineDrtVector {"
    , "  readonly state: string;"
    , "  readonly event: string;"
    , "  readonly expected: string | null;"
    , "}"
    , ""
    , "export interface MachineDrtSuite {"
    , "  readonly machine: " ++ String.intercalate " | " (Data.Machines.allMachines.map fun m => s!"\"{m.tsPrefix}\"") ++ ";"
    , "  readonly vectors: readonly MachineDrtVector[];"
    , "}"
    , ""
    , "export interface RowTransitionDrtVector {"
    , "  readonly label: string;"
    , "  readonly kind: \"upsert\" | \"delete\";"
    , "  readonly actorDid: string;"
    , "  readonly guardObjType: string;"
    , "  readonly guardRel: string;"
    , "  readonly pk: string;"
    , "  readonly dbHasRow: boolean;"
    , "  readonly dbScope: string | null;"
    , "  readonly existingScope: string | null;"
    , "  readonly inputScope: string | null;"
    , "  readonly expectedAllowed: boolean;"
    , "  readonly expectedNextScope: string | null;"
    , "}"
    , ""
    , "export interface ParentMintDrtVector {"
    , "  readonly label: string;"
    , "  readonly actorDid: string;"
    , "  readonly entityId: string;"
    , "  readonly entityKind: string;"
    , "  readonly relatedEntityId: string;"
    , "  readonly relatedEntityKind: string;"
    , "  readonly expectedAllowed: boolean;"
    , "  readonly probeEntityId: string;"
    , "  readonly probeRel: string;"
    , "  readonly probeBefore: boolean;"
    , "  readonly probeAfter: boolean;"
    , "}"
    , ""
    , "export const REBAC_DRT_SCENARIOS: readonly RebacDrtScenario[] = ["
    , rebacBody
    , "];"
    , ""
    , "export const MACHINE_DRT_SUITES: readonly MachineDrtSuite[] = ["
    , machineBody
    , "];"
    , ""
    , "export const ROW_TRANSITION_DRT_VECTORS: readonly RowTransitionDrtVector[] = ["
    , rowTransBody
    , "];"
    , ""
    , "export const PARENT_MINT_DRT_VECTORS: readonly ParentMintDrtVector[] = ["
    , parentMintBody
    , "];"
    , ""
    ]

end HarrhyFormal.Codegen.Drt
