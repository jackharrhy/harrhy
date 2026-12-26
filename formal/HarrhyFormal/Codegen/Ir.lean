import Lean.Data.Json
import HarrhyFormal.Data.Types
import HarrhyFormal.Data.Orbs
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Machines
import HarrhyFormal.Data.Operations
import HarrhyFormal.Data.Topology
import HarrhyFormal.Data.Drt
import HarrhyFormal.Semantics.Zanzibar
import HarrhyFormal.Semantics.StateMachine
import HarrhyFormal.Semantics.Operations

/-!
# Canonical `Lean.ToJson` Intermediate Representation (`formal/ir.gen.json`)

Serializes all verified schemas, relations, Orbs, Zanzibar ReBAC models, finite state
machines, mutation catalogs, system topology, and evaluated DRT oracle vectors into a
single properly JSON-escaped IR consumed by `scripts/emit-formal.ts`.
-/

namespace HarrhyFormal.Codegen.Ir

open Lean
open HarrhyFormal.Data
open HarrhyFormal.Data.Orbs
open HarrhyFormal.Data.Operations
open HarrhyFormal.Data.Topology
open HarrhyFormal.Data.Drt
open HarrhyFormal.Semantics.Zanzibar
open HarrhyFormal.Semantics.StateMachine
open HarrhyFormal.Semantics.Operations

private instance : ToJson SqlType where
  toJson | .text => "text" | .integer => "integer" | .real => "real"

private instance : ToJson Cardinality where
  toJson | .oneToMany => "oneToMany" | .oneToOne => "oneToOne" | .manyToMany => "manyToMany"

private instance : ToJson ColumnSpec where
  toJson c := Json.mkObj
    [ ("name", toJson c.name), ("sqlType", toJson c.sqlType), ("notNull", toJson c.notNull)
    , ("defaultVal", toJson c.defaultVal), ("tsType", toJson c.tsType) ]

private instance : ToJson IndexSpec where
  toJson i := Json.mkObj [("name", toJson i.name), ("columns", toJson i.columns)]

private instance : ToJson TableSpec where
  toJson t := Json.mkObj
    [ ("name", toJson t.name), ("tsIdent", toJson t.tsIdent), ("columns", toJson t.columns)
    , ("pk", toJson t.pk), ("uniqueCols", toJson t.uniqueCols), ("indexes", toJson t.indexes) ]

private instance : ToJson TableRelSpec where
  toJson r := Json.mkObj
    [ ("fromTable", toJson r.fromTable), ("fromCol", toJson r.fromCol)
    , ("toTable", toJson r.toTable), ("toCol", toJson r.toCol), ("label", toJson r.label)
    , ("cardinality", toJson r.cardinality), ("enforcedFk", toJson r.enforcedFk) ]

private instance : ToJson DomainSchema where
  toJson s := Json.mkObj
    [ ("id", toJson s.id), ("sourceModule", toJson s.sourceModule)
    , ("tables", toJson s.tables), ("relations", toJson s.relations) ]

private partial def rewriteToJson : Rewrite → Json
  | .direct => Json.mkObj [("kind", "direct")]
  | .computed rel => Json.mkObj [("kind", "computed"), ("relation", toJson rel)]
  | .tupleToUserset tsRel compRel => Json.mkObj
      [("kind", "tupleToUserset"), ("tuplesetRelation", toJson tsRel), ("computedRelation", toJson compRel)]
  | .union rules => Json.mkObj [("kind", "union"), ("rules", Json.arr (rules.map rewriteToJson).toArray)]

private def modelSpecToJson (model : ModelSpec) : Json :=
  Json.mkObj <| (model.map (·.objType)).eraseDups.map fun ot =>
    (ot, Json.mkObj <| (model.filter (·.objType == ot)).map fun r => (r.rel, rewriteToJson r.rewrite))

private instance : ToJson Harbour.EntityAccessPolicy where
  toJson p := Json.mkObj
    [ ("kind", toJson p.slug), ("label", toJson p.label)
    , ("editSelf", toJson p.editSelf), ("directPublish", toJson p.directPublish)
    , ("manageJobs", toJson p.manageJobs), ("manageEvents", toJson p.manageEvents)
    , ("manageNews", toJson p.manageNews), ("manageAffiliations", toJson p.manageAffiliations)
    , ("manageCompanies", toJson p.manageCompanies), ("reviewMemberJobs", toJson p.reviewMemberJobs)
    , ("manageTeam", toJson p.manageTeam) ]

private instance : ToJson Transition where
  toJson t := Json.mkObj [("fromState", toJson t.fromState), ("event", toJson t.event), ("toState", toJson t.toState)]

private instance : ToJson MachineSpec where
  toJson m := Json.mkObj
    [ ("name", toJson m.name), ("tsPrefix", toJson m.tsPrefix), ("ownerOrb", toJson m.ownerOrb)
    , ("governsTable", toJson m.governsTable), ("initialState", toJson m.initialState)
    , ("states", toJson m.states), ("events", toJson m.events), ("transitions", toJson m.transitions) ]

private instance : ToJson OwnerTupleSpec where
  toJson ot := Json.mkObj
    [ ("objectType", toJson ot.objType), ("relation", toJson ot.rel)
    , ("subjectType", toJson ot.subjectType), ("subjectCol", toJson ot.subjectCol) ]

private def argRuleToJson : ArgRule → Json
  | .nonEmptyString => Json.mkObj [("kind", "nonEmptyString")]
  | .trimmedDid => Json.mkObj [("kind", "trimmedDid")]
  | .enumValues vals opt authErr =>
    Json.mkObj <|
      [("kind", toJson "enumValues"), ("values", toJson vals)] ++
      (if opt then [("optional", toJson true)] else []) ++
      (if authErr then [("authError", toJson true)] else [])

private instance : ToJson ReadPolicy where
  toJson
    | .«public» => Json.mkObj [("kind", "public")]
    | .authenticated => Json.mkObj [("kind", "authenticated")]
    | .operator => Json.mkObj [("kind", "operator")]
    | .capability objType rel objIdOpt =>
      Json.mkObj <|
        [("kind", toJson "capability"), ("objectType", toJson objType), ("relation", toJson rel)] ++
        match objIdOpt with | some oid => [("objectId", toJson oid)] | none => []

private instance : ToJson ViewPolicySpec where
  toJson vp := Json.mkObj [("name", toJson vp.name), ("policy", toJson vp.policy)]

private instance : ToJson ReadPolicyCatalog where
  toJson c := Json.mkObj
    [ ("id", toJson c.id), ("orbNodeId", toJson c.orbNodeId), ("systemId", toJson c.systemId)
    , ("viewPolicies", toJson c.viewPolicies), ("queryPolicies", toJson c.queryPolicies) ]

private instance : ToJson MutationSpec where
  toJson op :=
    let kindFields : List (String × Json) := match op.kind with
      | .upsert tbl pk locked => [("kind", "upsert"), ("table", toJson tbl), ("pk", toJson pk), ("lockedCols", toJson locked)]
      | .delete tbl pk => [("kind", "delete"), ("table", toJson tbl), ("pk", toJson pk)]
      | .custom => [("kind", "custom")]
    let scopeFields := match op.scopeCol with | some sc => [("scopeCol", toJson sc)] | none => []
    let ownerFields := match op.ownerTuple with | some ot => [("ownerTuple", toJson ot)] | none => []
    let argRuleFields :=
      if op.argRules.isEmpty then []
      else [("argRules", Json.arr (op.argRules.map fun (col, r) =>
        Json.mkObj [("field", toJson col), ("rule", argRuleToJson r)]).toArray)]
    Json.mkObj <|
      [("name", toJson op.name), ("group", toJson op.group), ("description", toJson op.description)] ++
      kindFields ++ scopeFields ++ ownerFields ++ argRuleFields ++
      [ ("guard", Json.mkObj [("objectType", toJson op.guardObjType), ("relation", toJson op.guardRel)])
      , ("writes", toJson (op.writes.map (·.tableName))), ("invalidates", toJson op.invalidates), ("audits", toJson op.audits) ]

private instance : ToJson MutationCatalog where
  toJson c := Json.mkObj
    [ ("id", toJson c.id), ("orbNodeId", toJson c.orbNodeId), ("title", toJson c.title)
    , ("summary", toJson c.summary), ("mutations", toJson c.mutations) ]

private instance : ToJson OrbInstancing where
  toJson
    | .singleton name => Json.mkObj [("kind", "singleton"), ("name", toJson name)]
    | .keyed pfx param => Json.mkObj [("kind", "keyed"), ("prefix", toJson pfx), ("param", toJson param)]
    | .custom => Json.mkObj [("kind", "custom")]

private instance : ToJson JobSpec where
  toJson j := Json.mkObj
    [("name", toJson j.name), ("everyMs", toJson j.everyMs), ("calls", toJson j.calls), ("minIntervalMs", toJson j.minIntervalMs)]

private instance : ToJson OrbSpec where
  toJson o :=
    let schedStr := match o.schedule with | .none => "none" | .custom => "custom" | .jobs _ => "jobs"
    Json.mkObj
      [ ("nodeId", toJson o.nodeId), ("label", toJson o.label), ("className", toJson o.className)
      , ("binding", toJson o.binding), ("worker", toJson (match o.worker with | .hub => "hub" | .infra => "infra"))
      , ("tsModule", toJson o.tsModule), ("instancing", toJson o.instancing), ("stubFn", toJson o.stubFn)
      , ("sqliteScope", toJson o.sqliteScope), ("telemetryId", toJson o.telemetryId), ("pluginId", toJson o.pluginId)
      , ("callable", toJson o.callable), ("cliCommand", toJson o.cliCommand), ("cliAliases", toJson o.cliAliases)
      , ("doc", toJson o.doc), ("schedule", toJson schedStr), ("watchdog", toJson o.watchdog)
      , ("tickMs", toJson o.tickMs), ("tables", toJson o.tables), ("relations", toJson o.relations), ("jobs", toJson o.jobs) ]

private instance : ToJson ServiceNode where
  toJson n := Json.mkObj
    [("id", toJson n.id), ("label", toJson n.label), ("tier", toJson n.tier.label), ("sqliteScope", toJson n.sqliteScope)]

private instance : ToJson ServiceEdge where
  toJson e := Json.mkObj [("from", toJson e.fromId), ("to", toJson e.toId), ("protocol", toJson e.protocol), ("label", toJson e.label)]

private instance : ToJson CrossDbRef where
  toJson r := Json.mkObj
    [ ("fromOrb", toJson r.fromOrb), ("fromTable", toJson r.fromTable), ("fromCol", toJson r.fromCol)
    , ("toNodeId", toJson r.toNodeId), ("toDetail", toJson r.toDetail), ("note", toJson r.note) ]

private instance : ToJson BucketSpec where
  toJson b := Json.mkObj
    [("binding", toJson b.binding), ("bucketName", toJson b.bucketName), ("nodeId", toJson b.nodeId), ("tier", toJson b.tier.label)]

private def tupleToJson (t : Tuple) : Json :=
  Json.mkObj <|
    [ ("objectType", toJson t.objType), ("objectId", toJson t.objId), ("relation", toJson t.rel)
    , ("subjectType", toJson t.subjType), ("subjectId", toJson t.subjId) ] ++
    match t.subjRel with | some sr => [("subjectRelation", toJson sr)] | none => []

private def evalScenarioJson (sc : RebacScenario) : Json :=
  let queries := sc.queries.map fun q =>
    Json.mkObj
      [ ("label", toJson q.label), ("objectType", toJson q.objType), ("objectId", toJson q.objId)
      , ("relation", toJson q.rel), ("subjectType", toJson q.subjType), ("subjectId", toJson q.subjId)
      , ("expected", toJson (evalRebac 16 sc.model sc.tuples q.objType q.objId q.rel q.subjType q.subjId)) ]
  Json.mkObj
    [ ("name", toJson sc.name), ("model", toJson sc.modelName)
    , ("tuples", Json.arr (sc.tuples.map tupleToJson).toArray), ("queries", Json.arr queries.toArray) ]

private def evalMachineSuiteJson (m : MachineSpec) : Json :=
  let vectors := m.states.flatMap fun st => m.events.map fun ev =>
    Json.mkObj [("state", toJson st), ("event", toJson ev), ("expected", toJson (step m st ev))]
  Json.mkObj [("machine", toJson m.tsPrefix), ("vectors", Json.arr vectors.toArray)]

private def evalRowTransitionJson (c : RowTransitionCase) : Json :=
  let store : Store := { model := harbourScenario.model, tuples := harbourScenario.tuples, systemId := "harbour" }
  let db : RowStore := if c.dbHasRow then [{ pk := c.pk, scope := c.dbScope, rev := 1 }] else []
  let actor : Subject := { subjType := "did", subjId := c.actorDid }
  let op : MutationSpec :=
    { name := s!"test_{c.kind}", group := "DRT", description := c.label
      guardObjType := c.guardObjType, guardRel := c.guardRel, scopeCol := some "scope_id", writes := [] }
  let (allowed, nextScope) :=
    if c.kind == "upsert" then
      match stepUpsert store db actor op c.pk c.existingScope c.inputScope with
      | none => (false, none) | some db' => (true, (db'.lookup c.pk).bind (·.scope))
    else
      match stepDelete store db actor op c.pk c.existingScope c.inputScope with
      | none => (false, none) | some _ => (true, none)
  Json.mkObj
    [ ("label", toJson c.label), ("kind", toJson c.kind), ("actorDid", toJson c.actorDid)
    , ("guardObjType", toJson c.guardObjType), ("guardRel", toJson c.guardRel), ("pk", toJson c.pk)
    , ("dbHasRow", toJson c.dbHasRow), ("dbScope", toJson c.dbScope), ("existingScope", toJson c.existingScope)
    , ("inputScope", toJson c.inputScope), ("expectedAllowed", toJson allowed), ("expectedNextScope", toJson nextScope) ]

private def evalParentMintJson (c : ParentMintCase) : Json :=
  let store : Store := { model := harbourScenario.model, tuples := harbourScenario.tuples, systemId := "harbour" }
  let actor : Subject := { subjType := "did", subjId := c.actorDid }
  let allowed := canGrantParentTuple store actor c.entityId c.entityKind c.relatedEntityId c.relatedEntityKind
  let probeBefore := check store actor c.probeRel { objType := "entity", objId := c.probeEntityId }
  let probeAfter := match stepGrantParentTuple store actor c.entityId c.entityKind c.relatedEntityId c.relatedEntityKind with
    | none => probeBefore | some store' => check store' actor c.probeRel { objType := "entity", objId := c.probeEntityId }
  Json.mkObj
    [ ("label", toJson c.label), ("actorDid", toJson c.actorDid)
    , ("entityId", toJson c.entityId), ("entityKind", toJson c.entityKind)
    , ("relatedEntityId", toJson c.relatedEntityId), ("relatedEntityKind", toJson c.relatedEntityKind)
    , ("expectedAllowed", toJson allowed), ("probeEntityId", toJson c.probeEntityId)
    , ("probeRel", toJson c.probeRel), ("probeBefore", toJson probeBefore), ("probeAfter", toJson probeAfter) ]

def buildIrJson : Json :=
  Json.mkObj
    [ ("schemas", toJson allSchemas), ("tables", toJson allTables), ("relations", toJson allRelations), ("orbs", toJson allOrbs)
    , ("rebacModels", Json.mkObj
        [ ("models", Json.mkObj <| allRebacModels.map fun (name, m) => (name, modelSpecToJson m))
        , ("entityKinds", toJson (Harbour.allEntityKinds.map (·.slug)))
        , ("entityAccessPolicies", toJson Harbour.entityAccessPolicies) ])
    , ("machines", toJson Machines.allMachines)
    , ("operations", toJson allMutationCatalogs)
    , ("readPolicies", toJson allReadPolicyCatalogs)
    , ("topology", Json.mkObj
        [ ("nodes", toJson harrhyNodes), ("edges", toJson harrhyEdges), ("crossDbRefs", toJson harrhyCrossDbRefs)
        , ("hubBuckets", toJson hubBuckets), ("remoteDefaultS3Endpoint", toJson remoteDefaultS3Endpoint) ])
    , ("drt", Json.mkObj
        [ ("rebacScenarios", Json.arr (allRebacScenarios.map evalScenarioJson).toArray)
        , ("machineSuites", Json.arr (Machines.allMachines.map evalMachineSuiteJson).toArray)
        , ("rowTransitions", Json.arr (rowTransitionCases.map evalRowTransitionJson).toArray)
        , ("parentMints", Json.arr (parentMintCases.map evalParentMintJson).toArray) ]) ]

def emitIrJsonString : String :=
  Json.pretty buildIrJson ++ "\n"

end HarrhyFormal.Codegen.Ir
