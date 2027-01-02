import Lean.Data.Json
import OrbitFormal.Types
import OrbitFormal.Semantics.Zanzibar
import OrbitFormal.Semantics.StateMachine
import OrbitFormal.Semantics.Operations
import OrbitFormal.Semantics.Topology

/-!
# Generic `Lean.ToJson` Intermediate Representation Serializer (`OrbitIrBundle`)

Serializes any verified `OrbitIrBundle` (schemas, relations, Orbs, Zanzibar ReBAC models,
finite state machines, mutation catalogs, read-policy catalogs, distributed topology, and
evaluated DRT oracle vectors) into canonical JSON consumed by `@harrhy/orbit/codegen`.
-/

namespace OrbitFormal.Codegen.Ir

open Lean
open OrbitFormal
open OrbitFormal.Semantics.Zanzibar
open OrbitFormal.Semantics.StateMachine
open OrbitFormal.Semantics.Operations

structure OrbitIrBundle where
  schemas : List DomainSchema
  orbs : List OrbSpec
  rebacModels : List (String × ModelSpec)
  extraRebacFields : List (String × Json) := []
  machines : List MachineSpec
  operations : List MutationCatalog
  readPolicies : List ReadPolicyCatalog
  nodes : List TopologyNode
  edges : List TopologyEdge
  crossDbRefs : List CrossDbRef
  buckets : List BucketSpec := []
  infraBuckets : List BucketSpec := []
  bucketPrefixes : List BucketPrefixSpec := []
  remoteDefaultS3Endpoint : String := ""
  rebacScenarios : List RebacScenario := []
  drtStore : Store := { model := [], tuples := [], systemId := "system" }
  rowTransitions : List RowTransitionCase := []
  parentMints : List ParentMintCase := []

instance : ToJson SqlType where
  toJson | .text => "text" | .integer => "integer" | .real => "real"

instance : ToJson Cardinality where
  toJson | .oneToMany => "oneToMany" | .oneToOne => "oneToOne" | .manyToMany => "manyToMany"

instance : ToJson ColumnSpec where
  toJson c := Json.mkObj
    [ ("name", toJson c.name), ("sqlType", toJson c.sqlType), ("notNull", toJson c.notNull)
    , ("defaultVal", toJson c.defaultVal), ("tsType", toJson c.tsType)
    , ("enumValues", toJson c.enumValues), ("notBlank", toJson c.notBlank) ]

instance : ToJson IndexSpec where
  toJson i := Json.mkObj [("name", toJson i.name), ("columns", toJson i.columns)]

instance : ToJson TableSpec where
  toJson t := Json.mkObj
    [ ("name", toJson t.name), ("tsIdent", toJson t.tsIdent), ("columns", toJson t.columns)
    , ("pk", toJson t.pk), ("uniqueCols", toJson t.uniqueCols), ("indexes", toJson t.indexes)
    , ("appendOnly", toJson t.appendOnly) ]

instance : ToJson TableRelSpec where
  toJson r := Json.mkObj
    [ ("fromTable", toJson r.fromTable), ("fromCol", toJson r.fromCol)
    , ("toTable", toJson r.toTable), ("toCol", toJson r.toCol), ("label", toJson r.label)
    , ("cardinality", toJson r.cardinality), ("enforcedFk", toJson r.enforcedFk)
    , ("onDelete", toJson r.onDelete) ]

instance : ToJson DomainSchema where
  toJson s := Json.mkObj
    [ ("id", toJson s.id), ("sourceModule", toJson s.sourceModule)
    , ("tables", toJson s.tables), ("relations", toJson s.relations) ]

partial def rewriteToJson : Rewrite → Json
  | .direct => Json.mkObj [("kind", "direct")]
  | .computed rel => Json.mkObj [("kind", "computed"), ("relation", toJson rel)]
  | .tupleToUserset tsRel compRel => Json.mkObj
      [("kind", "tupleToUserset"), ("tuplesetRelation", toJson tsRel), ("computedRelation", toJson compRel)]
  | .union rules => Json.mkObj [("kind", "union"), ("rules", Json.arr (rules.map rewriteToJson).toArray)]

def modelSpecToJson (model : ModelSpec) : Json :=
  Json.mkObj <| (model.map (·.objType)).eraseDups.map fun ot =>
    (ot, Json.mkObj <| (model.filter (·.objType == ot)).map fun r => (r.rel, rewriteToJson r.rewrite))

instance : ToJson Transition where
  toJson t := Json.mkObj [("fromState", toJson t.fromState), ("event", toJson t.event), ("toState", toJson t.toState)]

instance : ToJson MachineSpec where
  toJson m := Json.mkObj
    [ ("name", toJson m.name), ("tsPrefix", toJson m.tsPrefix), ("ownerOrb", toJson m.ownerOrb)
    , ("governsTable", toJson m.governsTable), ("initialState", toJson m.initialState)
    , ("states", toJson m.states), ("events", toJson m.events), ("transitions", toJson m.transitions) ]

instance : ToJson OwnerTupleSpec where
  toJson ot := Json.mkObj
    [ ("objectType", toJson ot.objType), ("relation", toJson ot.rel)
    , ("subjectType", toJson ot.subjectType), ("subjectCol", toJson ot.subjectCol) ]

def argRuleToJson : ArgRule → Json
  | .nonEmptyString => Json.mkObj [("kind", "nonEmptyString")]
  | .trimmedDid => Json.mkObj [("kind", "trimmedDid")]
  | .enumValues vals opt authErr =>
    Json.mkObj <|
      [("kind", toJson "enumValues"), ("values", toJson vals)] ++
      (if opt then [("optional", toJson true)] else []) ++
      (if authErr then [("authError", toJson true)] else [])

instance : ToJson ReadPolicy where
  toJson
    | .«public» => Json.mkObj [("kind", "public")]
    | .authenticated => Json.mkObj [("kind", "authenticated")]
    | .operator => Json.mkObj [("kind", "operator")]
    | .capability objType rel objIdOpt =>
      Json.mkObj <|
        [("kind", toJson "capability"), ("objectType", toJson objType), ("relation", toJson rel)] ++
        match objIdOpt with | some oid => [("objectId", toJson oid)] | none => []

instance : ToJson ViewPolicySpec where
  toJson vp := Json.mkObj [("name", toJson vp.name), ("policy", toJson vp.policy)]

instance : ToJson ReadPolicyCatalog where
  toJson c := Json.mkObj
    [ ("id", toJson c.id), ("orbNodeId", toJson c.orbNodeId), ("systemId", toJson c.systemId)
    , ("viewPolicies", toJson c.viewPolicies), ("queryPolicies", toJson c.queryPolicies) ]

instance : ToJson MutationSpec where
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

instance : ToJson MutationCatalog where
  toJson c := Json.mkObj
    [ ("id", toJson c.id), ("orbNodeId", toJson c.orbNodeId), ("title", toJson c.title)
    , ("summary", toJson c.summary), ("mutations", toJson c.mutations) ]

instance : ToJson OrbInstancing where
  toJson
    | .singleton name => Json.mkObj [("kind", "singleton"), ("name", toJson name)]
    | .keyed pfx param => Json.mkObj [("kind", "keyed"), ("prefix", toJson pfx), ("param", toJson param)]
    | .custom => Json.mkObj [("kind", "custom")]

instance : ToJson JobSpec where
  toJson j := Json.mkObj
    [("name", toJson j.name), ("everyMs", toJson j.everyMs), ("calls", toJson j.calls), ("minIntervalMs", toJson j.minIntervalMs)]

instance : ToJson OrbSpec where
  toJson o :=
    let schedStr := match o.schedule with | .none => "none" | .custom => "custom" | .jobs _ => "jobs"
    Json.mkObj
      [ ("nodeId", toJson o.nodeId), ("label", toJson o.label), ("className", toJson o.className)
      , ("binding", toJson o.binding), ("worker", toJson o.worker)
      , ("tsModule", toJson o.tsModule), ("instancing", toJson o.instancing), ("stubFn", toJson o.stubFn)
      , ("sqliteScope", toJson o.sqliteScope), ("telemetryId", toJson o.telemetryId), ("pluginId", toJson o.pluginId)
      , ("callable", toJson o.callable), ("cliCommand", toJson o.cliCommand), ("cliAliases", toJson o.cliAliases)
      , ("doc", toJson o.doc), ("schedule", toJson schedStr), ("watchdog", toJson o.watchdog)
      , ("tickMs", toJson o.tickMs), ("tables", toJson o.tables), ("relations", toJson o.relations), ("jobs", toJson o.jobs) ]

instance : ToJson TopologyNode where
  toJson n := Json.mkObj
    [("id", toJson n.id), ("label", toJson n.label), ("tier", toJson n.tier.label), ("sqliteScope", toJson n.sqliteScope)]

instance : ToJson TopologyEdge where
  toJson e := Json.mkObj [("from", toJson e.fromId), ("to", toJson e.toId), ("protocol", toJson e.protocol), ("label", toJson e.label)]

instance : ToJson CrossDbRef where
  toJson r := Json.mkObj
    [ ("fromOrb", toJson r.fromOrb), ("fromTable", toJson r.fromTable), ("fromCol", toJson r.fromCol)
    , ("toNodeId", toJson r.toNodeId), ("toDetail", toJson r.toDetail), ("note", toJson r.note) ]

instance : ToJson BucketSpec where
  toJson b := Json.mkObj
    [("binding", toJson b.binding), ("bucketName", toJson b.bucketName), ("nodeId", toJson b.nodeId), ("tier", toJson b.tier.label)]

instance : ToJson KeyTransform where
  toJson
    | .identity => Json.mkObj [("kind", "identity")]
    | .rewritePrefix fromP toP => Json.mkObj [("kind", "rewritePrefix"), ("fromPrefix", toJson fromP), ("toPrefix", toJson toP)]

instance : ToJson OrbTarget where
  toJson
    | .single name => Json.mkObj [("kind", "instance"), ("name", toJson name)]
    | .allInstances => Json.mkObj [("kind", "allInstances")]

instance : ToJson BlobColumnSource where
  toJson s := Json.mkObj
    [ ("orbNodeId", toJson s.orbNodeId), ("target", toJson s.target)
    , ("tableName", toJson s.tableName), ("colName", toJson s.colName)
    , ("transform", toJson s.transform) ]

instance : ToJson SidecarRule where
  toJson
    | .appendSuffix sfx => Json.mkObj [("kind", "appendSuffix"), ("suffix", toJson sfx)]
    | .replaceExt f t => Json.mkObj [("kind", "replaceExt"), ("fromExt", toJson f), ("toExt", toJson t)]

instance : ToJson PrefixSegmentRef where
  toJson sr := Json.mkObj
    [ ("orbNodeId", toJson sr.orbNodeId), ("target", toJson sr.target)
    , ("tableName", toJson sr.tableName), ("colName", toJson sr.colName) ]

instance : ToJson BlobOwnership where
  toJson
    | .tracked sources sidecars segRef => Json.mkObj
        [ ("kind", "tracked"), ("sources", toJson sources)
        , ("sidecars", toJson sidecars), ("segmentRef", toJson segRef) ]
    | .timeSeriesArchive sources coldBucket => Json.mkObj
        [ ("kind", "timeSeriesArchive"), ("sources", toJson sources)
        , ("coldBucket", toJson coldBucket) ]
    | .staticAssets => Json.mkObj [("kind", "staticAssets")]

instance : ToJson ContentExtractor where
  toJson
    | .teacmsMarkdown siteId => Json.mkObj [("kind", "teacmsMarkdown"), ("siteId", toJson siteId)]
    | .teacmsChromeJson siteId => Json.mkObj [("kind", "teacmsChromeJson"), ("siteId", toJson siteId)]
    | .refBoardUrls siteId => Json.mkObj [("kind", "refBoardUrls"), ("siteId", toJson siteId)]

instance : ToJson ContentUrlRule where
  toJson cr := Json.mkObj
    [ ("orbNodeId", toJson cr.orbNodeId), ("target", toJson cr.target)
    , ("tableName", toJson cr.tableName), ("columns", toJson cr.columns)
    , ("extractor", toJson cr.extractor), ("canonicalPrefix", toJson cr.canonicalPrefix)
    , ("forbiddenLegacyPrefixes", toJson cr.forbiddenLegacyPrefixes) ]

instance : ToJson CapabilityTarget where
  toJson
    | .systemOrStatic oid => Json.mkObj [("kind", "systemOrStatic"), ("objectId", toJson oid)]
    | .fromLeadingSegment => Json.mkObj [("kind", "fromLeadingSegment")]
    | .anyInstance => Json.mkObj [("kind", "anyInstance")]

instance : ToJson WritePolicy where
  toJson
    | .orbInternal => Json.mkObj [("kind", "orbInternal")]
    | .operator => Json.mkObj [("kind", "operator")]
    | .authenticated isScoped => Json.mkObj [("kind", "authenticated"), ("scopedToActor", toJson isScoped)]
    | .capability modelId objType rel target => Json.mkObj
        [ ("kind", "capability"), ("modelId", toJson modelId)
        , ("objectType", toJson objType), ("relation", toJson rel)
        , ("target", toJson target) ]

instance : ToJson BlobKeyShape where
  toJson
    | .flatFile => Json.mkObj [("kind", "flatFile")]
    | .nestedPath => Json.mkObj [("kind", "nestedPath")]
    | .scopedSegment seg => Json.mkObj [("kind", "scopedSegment"), ("segmentName", toJson seg)]
    | .timePartitioned scopeSeg style => Json.mkObj
        [ ("kind", "timePartitioned"), ("scopeSegment", toJson scopeSeg)
        , ("style", toJson style.label) ]

instance : ToJson BucketPrefixSpec where
  toJson bp := Json.mkObj
    [ ("id", toJson bp.id), ("bucketName", toJson bp.bucketName)
    , ("prefix", toJson bp.keyPrefix), ("parentRuleId", toJson bp.parentRuleId)
    , ("ownership", toJson bp.ownership), ("contentRules", toJson bp.contentRules)
    , ("graceHours", toJson bp.graceHours), ("auditSchedule", toJson bp.auditSchedule.label)
    , ("writePolicy", toJson bp.writePolicy), ("readPolicy", toJson bp.readPolicy.label)
    , ("keyShape", toJson bp.keyShape), ("publicUrlPrefix", toJson bp.publicUrlPrefix)
    , ("allowActiveContent", toJson bp.allowActiveContent)
    , ("maxBytes", toJson bp.maxBytes), ("immutable", toJson bp.immutable)
    , ("allowedContentTypes", toJson bp.allowedContentTypes), ("allowedExtensions", toJson bp.allowedExtensions) ]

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

private def evalRowTransitionJson (store : Store) (c : RowTransitionCase) : Json :=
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

private def evalParentMintJson (store : Store) (c : ParentMintCase) : Json :=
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

private def evalStorageDrtJson (specs : List BucketPrefixSpec) : Json :=
  let matchInputs : List (String × String) :=
    specs.flatMap fun s =>
      [ (s.bucketName, s.keyPrefix ++ "sample.png")
      , (s.bucketName, s.keyPrefix ++ "nested/sub/item.webp") ]
  let matchCases := matchInputs.map fun (b, k) =>
    let expected := (OrbitFormal.Semantics.Topology.matchPrefixRule specs b k).map (·.id)
    Json.mkObj [("bucketName", toJson b), ("key", toJson k), ("expectedRuleId", toJson expected)]
  let transformCases : List Json :=
    [ ("identity", KeyTransform.identity, "jack/photo.png")
    , ("rewrite-harbour", KeyTransform.rewritePrefix "/media/" "harbour/", "/media/logos/acme.webp")
    , ("rewrite-passthru", KeyTransform.rewritePrefix "/media/" "harbour/", "harbour/logos/acme.webp")
    ].map fun (label, t, raw) =>
      let applied := String.ofList (OrbitFormal.Semantics.Topology.applyKeyTransformChars t raw.toList)
      let inverted := String.ofList (OrbitFormal.Semantics.Topology.invertKeyTransformChars t applied.toList)
      Json.mkObj
        [ ("label", toJson label), ("transform", toJson t), ("raw", toJson raw)
        , ("expectedApplied", toJson applied), ("expectedInverted", toJson inverted) ]
  let activeAssetCases : List Json :=
    [ ("photo.png", some "image/png")
    , ("xss.svg", some "image/png")
    , ("image.png.svg", some "image/png")
    , ("doc.html", some "application/octet-stream")
    , ("feed.rss", some "application/octet-stream")
    , ("transform.xslt", some "application/octet-stream")
    , ("math.mml", some "application/octet-stream")
    , ("notes.txt", some "text/plain; charset=utf-8")
    , ("custom.bin", some "application/vnd.foo+xml")
    , ("script.bin", some "text/javascript")
    , ("script.mjs", none)
    , ("resume.pdf", some "application/pdf")
    , ("archive.ndjson.gz", some "application/x-ndjson")
    ].map fun (filename, ct) =>
      let expected :=
        OrbitFormal.Semantics.Topology.isForbiddenActiveExt filename ||
        (match ct with | some c => OrbitFormal.Semantics.Topology.isActiveMimeEssence c | none => false)
      Json.mkObj
        [ ("filename", toJson filename), ("contentType", toJson ct), ("expectedActive", toJson expected) ]
  Json.mkObj
    [ ("matchPrefixCases", Json.arr matchCases.toArray)
    , ("transformCases", Json.arr transformCases.toArray)
    , ("activeAssetCases", Json.arr activeAssetCases.toArray) ]

def buildIrJson (bundle : OrbitIrBundle) : Json :=
  let allTables := bundle.schemas.flatMap (·.tables)
  let allRelations := bundle.schemas.flatMap (·.relations)
  Json.mkObj
    [ ("schemas", toJson bundle.schemas)
    , ("tables", toJson allTables)
    , ("relations", toJson allRelations)
    , ("orbs", toJson bundle.orbs)
    , ("rebacModels", Json.mkObj
        ([ ("models", Json.mkObj <| bundle.rebacModels.map fun (name, m) => (name, modelSpecToJson m)) ]
         ++ bundle.extraRebacFields))
    , ("machines", toJson bundle.machines)
    , ("operations", toJson bundle.operations)
    , ("readPolicies", toJson bundle.readPolicies)
    , ("topology", Json.mkObj
        [ ("nodes", toJson bundle.nodes)
        , ("edges", toJson bundle.edges)
        , ("crossDbRefs", toJson bundle.crossDbRefs)
        , ("buckets", toJson bundle.buckets)
        , ("infraBuckets", toJson bundle.infraBuckets)
        , ("bucketPrefixes", toJson bundle.bucketPrefixes)
        , ("remoteDefaultS3Endpoint", toJson bundle.remoteDefaultS3Endpoint) ])
    , ("drt", Json.mkObj
        [ ("rebacScenarios", Json.arr (bundle.rebacScenarios.map evalScenarioJson).toArray)
        , ("machineSuites", Json.arr (bundle.machines.map evalMachineSuiteJson).toArray)
        , ("rowTransitions", Json.arr (bundle.rowTransitions.map (evalRowTransitionJson bundle.drtStore)).toArray)
        , ("parentMints", Json.arr (bundle.parentMints.map (evalParentMintJson bundle.drtStore)).toArray)
        , ("storageVectors", evalStorageDrtJson bundle.bucketPrefixes) ]) ]

def emitIrBundle (bundle : OrbitIrBundle) : String :=
  Json.pretty (buildIrJson bundle) ++ "\n"

end OrbitFormal.Codegen.Ir
