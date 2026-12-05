import HarrhyFormal.Data.Types
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Machines
import HarrhyFormal.Semantics.Zanzibar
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
open HarrhyFormal.Semantics.Zanzibar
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
      , { objType := "org", objId := "technl", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "org", objId := "genesis", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "org", objId := "acme", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "org", objId := "beta", rel := "system", subjType := "system", subjId := "harbour" }
      , { objType := "org", objId := "acme", rel := "parent", subjType := "org", subjId := "technl" }
      , { objType := "org", objId := "beta", rel := "parent", subjType := "org", subjId := "genesis" }
      , { objType := "org", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
      , { objType := "org", objId := "technl", rel := "moderator", subjType := "did", subjId := "did:plc:bob" }
      , { objType := "org", objId := "genesis", rel := "admin", subjType := "did", subjId := "did:plc:carol" }
      , { objType := "job", objId := "job-acme-1", rel := "org", subjType := "org", subjId := "acme" }
      , { objType := "job", objId := "job-beta-1", rel := "org", subjType := "org", subjId := "beta" }
      , { objType := "audit", objId := "aud-1", rel := "scope_org", subjType := "org", subjId := "acme" }
      , { objType := "audit", objId := "aud-1", rel := "system", subjType := "system", subjId := "harbour" }
      ]
    queries :=
      [ { label := "superadmin holds org#admin via system"
          objType := "org", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:jack" }
      , { label := "superadmin moderates affiliate job"
          objType := "job", objId := "job-acme-1", rel := "moderate", subjType := "did", subjId := "did:plc:jack" }
      , { label := "partner admin can_grant_moderator on own org"
          objType := "org", objId := "technl", rel := "can_grant_moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner admin inherits moderator on affiliate org"
          objType := "org", objId := "acme", rel := "moderator", subjType := "did", subjId := "did:plc:alice" }
      , { label := "partner mod moderates affiliate job"
          objType := "job", objId := "job-acme-1", rel := "moderate", subjType := "did", subjId := "did:plc:bob" }
      , { label := "adversarial: partner admin CANNOT escalate to superadmin"
          objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:alice" }
      , { label := "adversarial: partner mod CANNOT grant moderator"
          objType := "org", objId := "technl", rel := "can_grant_moderator", subjType := "did", subjId := "did:plc:bob" }
      , { label := "adversarial: partner admin CANNOT moderate other partner job"
          objType := "job", objId := "job-beta-1", rel := "moderate", subjType := "did", subjId := "did:plc:alice" }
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

def emitDrtVectorsTs : String :=
  let rebacScenarios := [harbourScenario, teacmsScenario]
  let rebacBody := String.intercalate "\n" (rebacScenarios.map renderScenario)
  let machineBody := String.intercalate "\n" (Data.Machines.allMachines.map renderMachineVectors)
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
    , "  readonly model: \"harbour\" | \"teacms\";"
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
    , "  readonly machine: \"HarbourJob\" | \"TeaCMSPage\" | \"TelemetryGear\";"
    , "  readonly vectors: readonly MachineDrtVector[];"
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
    ]

end HarrhyFormal.Codegen.Drt
