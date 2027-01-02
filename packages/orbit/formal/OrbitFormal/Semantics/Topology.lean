import OrbitFormal.Types

/-!
# Distributed Topology Semantics (Transitive Reachability & Orb Ownership)

1. `noTelemetryFeedbackLoop` checks **transitive reachability** across arbitrary hop counts.
2. `crossDbRefsValid` verifies **explicit Orb → Table ownership**, not just global table existence.
-/

namespace OrbitFormal.Semantics.Topology

open OrbitFormal

def hasNode (nodes : List TopologyNode) (id : String) : Bool :=
  nodes.any (·.id == id)

def edgesValid (nodes : List TopologyNode) (edges : List TopologyEdge) : Bool :=
  edges.all fun e => e.fromId != e.toId && hasNode nodes e.fromId && hasNode nodes e.toId

/-- Deduplicated transitive reachability over the directed service graph. -/
def reachesAux (edges : List TopologyEdge) : Nat → List String → String → Bool
  | 0, _, _ => false
  | fuel + 1, visited, target =>
    if visited.contains target then
      true
    else
      let next := visited.flatMap fun u =>
        (edges.filter (·.fromId == u)).map (·.toId)
      let added := next.filter fun v => !visited.contains v
      if added.isEmpty then false
      else reachesAux edges fuel (visited ++ added.eraseDups) target

def reaches (nodes : List TopologyNode) (edges : List TopologyEdge) (src dst : String) : Bool :=
  let firstHops := (edges.filter (·.fromId == src)).map (·.toId)
  reachesAux edges (nodes.length + 1) firstHops.eraseDups dst

/-- Edges that carry no telemetry back (`inspect` calls do not emit traced events). -/
def tracedEdges (edges : List TopologyEdge) : List TopologyEdge :=
  edges.filter (·.protocol != "inspect")

/-- Transitive zero-feedback-loop check: over traced edges, no collector node in `collectorIds`
    can reach any entry node in `entryIds` in ANY number of hops. -/
def noTelemetryFeedbackLoop
    (nodes : List TopologyNode)
    (edges : List TopologyEdge)
    (collectorIds entryIds : List String) : Bool :=
  let traced := tracedEdges edges
  collectorIds.all fun src =>
    entryIds.all fun dst =>
      !reaches nodes traced src dst

/-- Ownership-aware cross-SQLite reference check:
    - `fromOrb` must own `fromTable` in `ownership`.
    - `fromCol` must exist in `fromTable`.
    - `toNodeId` must be a declared system node. -/
def crossDbRefsValid
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (refs : List CrossDbRef) : Bool :=
  refs.all fun r =>
    hasNode nodes r.fromOrb &&
    hasNode nodes r.toNodeId &&
    match ownership.find? (·.1 == r.fromOrb) with
    | some (_, ownedTables) =>
      match ownedTables.find? (·.name == r.fromTable) with
      | some tbl => tbl.columns.any (·.name == r.fromCol)
      | none => false
    | none => false

/-! ## Bucket Prefix Ownership Proofs -/

def orbOwnsCol
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (orbNodeId tableName colName : String) : Bool :=
  hasNode nodes orbNodeId &&
  match ownership.find? (·.1 == orbNodeId) with
  | some (_, ownedTables) =>
    match ownedTables.find? (·.name == tableName) with
    | some tbl => tbl.columns.any (·.name == colName)
    | none => false
  | none => false

def hasBucket (buckets : List BucketSpec) (name : String) : Bool :=
  buckets.any (·.bucketName == name)

def isStringPrefix (p s : String) : Bool :=
  p.toList.isPrefixOf s.toList

def splitCharsAux (sep : Char) : List Char → List Char → List (List Char)
  | [], cur => [cur.reverse]
  | c :: rest, cur =>
    if c == sep then cur.reverse :: splitCharsAux sep rest []
    else splitCharsAux sep rest (c :: cur)

def splitChars (sep : Char) (cs : List Char) : List (List Char) :=
  splitCharsAux sep cs []

def validPrefixBoundary (p : String) : Bool :=
  if p.isEmpty then true
  else
    let cs := p.toList
    match cs, cs.reverse with
    | '/' :: _, _ => false
    | _, '/' :: _ =>
      let body := cs.take (cs.length - 1)
      let segs := splitChars '/' body
      !segs.isEmpty && segs.all fun seg => !seg.isEmpty && seg != ['.'] && seg != ['.', '.']
    | _, _ => false

def bucketPrefixIdsUnique (specs : List BucketPrefixSpec) : Bool :=
  let ids := specs.map (·.id)
  ids.eraseDups.length == ids.length

/-- Transitive parent-chain check with fuel (prevents cycles). -/
def chainsToParent (specs : List BucketPrefixSpec) : Nat → String → String → Bool
  | 0, _, _ => false
  | fuel + 1, curId, targetId =>
    match specs.find? (·.id == curId) with
    | none => false
    | some cur =>
      match cur.parentRuleId with
      | none => false
      | some pid =>
        if pid == targetId then true
        else chainsToParent specs fuel pid targetId

/-- Every `BucketPrefixSpec` references declared buckets, valid owned Orb/table/columns,
    valid prefix boundaries, and acyclic strictly-refining parent links. -/
def bucketPrefixesValid
    (nodes : List TopologyNode)
    (ownership : List (String × List TableSpec))
    (buckets : List BucketSpec)
    (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun s =>
    hasBucket buckets s.bucketName &&
    validPrefixBoundary s.keyPrefix &&
    (match s.parentRuleId with
     | none => true
     | some pid =>
       pid != s.id &&
       !chainsToParent specs (specs.length + 1) pid s.id &&
       match specs.find? (·.id == pid) with
       | some parent =>
         parent.bucketName == s.bucketName &&
         isStringPrefix parent.keyPrefix s.keyPrefix &&
         parent.keyPrefix.length < s.keyPrefix.length
       | none => false) &&
    (match s.ownership with
     | .tracked sources _ segRef =>
       !sources.isEmpty &&
       sources.all (fun src => orbOwnsCol nodes ownership src.orbNodeId src.tableName src.colName) &&
       match segRef with
       | none => true
       | some sr => orbOwnsCol nodes ownership sr.orbNodeId sr.tableName sr.colName
     | .timeSeriesArchive sources coldOpt =>
       !sources.isEmpty &&
       sources.all (fun src => orbOwnsCol nodes ownership src.orbNodeId src.tableName src.colName) &&
       match coldOpt with
       | none => true
       | some cb => hasBucket buckets cb
     | .staticAssets => true) &&
    s.contentRules.all fun cr =>
      !cr.columns.isEmpty &&
      cr.columns.all fun col => orbOwnsCol nodes ownership cr.orbNodeId cr.tableName col

/-- Within each bucket, no two distinct rules may have overlapping prefixes unless
    one strictly refines the other via an explicit `parentRuleId` chain. -/
def bucketPrefixesDisjoint (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun a =>
    specs.all fun b =>
      if a.id == b.id || a.bucketName != b.bucketName then true
      else if isStringPrefix a.keyPrefix b.keyPrefix then
        a.keyPrefix.length < b.keyPrefix.length && chainsToParent specs (specs.length + 1) b.id a.id
      else true

/-- Every declared bucket has at least one `BucketPrefixSpec`. -/
def allBucketsCovered (buckets : List BucketSpec) (specs : List BucketPrefixSpec) : Bool :=
  buckets.all fun b => specs.any (·.bucketName == b.bucketName)

def specSources (s : BucketPrefixSpec) : List BlobColumnSource :=
  match s.ownership with
  | .tracked sources _ _ => sources
  | .timeSeriesArchive sources _ => sources
  | .staticAssets => []

/-- Every `CrossDbRef` targeting a `.storage` node is backed by a `BucketPrefixSpec`
    (either as a tracked/archive column source or a content-URL rule). -/
def allStorageCrossDbRefsCovered
    (nodes : List TopologyNode)
    (refs : List CrossDbRef)
    (specs : List BucketPrefixSpec) : Bool :=
  let storageNodeIds := (nodes.filter (·.tier == .storage)).map (·.id)
  let storageRefs := refs.filter fun r => storageNodeIds.contains r.toNodeId
  storageRefs.all fun r =>
    specs.any fun s =>
      (specSources s).any (fun src =>
        src.orbNodeId == r.fromOrb && src.tableName == r.fromTable && src.colName == r.fromCol) ||
      s.contentRules.any (fun cr =>
        cr.orbNodeId == r.fromOrb && cr.tableName == r.fromTable && cr.columns.contains r.fromCol)

/-! ## Bucket Write-Contract Semantics (KeyTransform, WritePolicy & URL Alignment) -/

def validUrlPrefix (p : String) : Bool :=
  match p.toList, p.toList.reverse with
  | '/' :: _, '/' :: _ => true
  | _, _ => false

def keyTransformValidForPrefix (keyPrefix : String) : KeyTransform → Bool
  | .identity => true
  | .rewritePrefix fromP toP =>
    !fromP.isEmpty && !toP.isEmpty && isStringPrefix toP keyPrefix

def applyKeyTransformChars (t : KeyTransform) (raw : List Char) : List Char :=
  match t with
  | .identity => raw
  | .rewritePrefix fromP toP =>
    let f := fromP.toList
    if f.isPrefixOf raw then toP.toList ++ raw.drop f.length else raw

def invertKeyTransformChars (t : KeyTransform) (r2Key : List Char) : List Char :=
  match t with
  | .identity => r2Key
  | .rewritePrefix fromP toP =>
    let tp := toP.toList
    if tp.isPrefixOf r2Key then fromP.toList ++ r2Key.drop tp.length else r2Key

def modelHasRelation (rebacModels : List (String × ModelSpec)) (modelId objType rel : String) : Bool :=
  match rebacModels.find? (·.1 == modelId) with
  | none => false
  | some (_, model) => model.any fun r => r.objType == objType && r.rel == rel

def writePolicyValid (rebacModels : List (String × ModelSpec)) : WritePolicy → Bool
  | .orbInternal => true
  | .operator => true
  | .authenticated _ => true
  | .capability modelId objType rel _ => modelHasRelation rebacModels modelId objType rel

def isScopedSegmentShape : BlobKeyShape → Bool
  | .scopedSegment _ => true
  | _ => false

def isTimePartitionedShape : BlobKeyShape → Bool
  | .timePartitioned _ _ => true
  | _ => false

def isLowerAlphaNum (c : Char) : Bool :=
  ('a' ≤ c && c ≤ 'z') || ('0' ≤ c && c ≤ '9')

def isLowerMimeChar (c : Char) : Bool :=
  isLowerAlphaNum c || c == '-' || c == '.' || c == '+' || c == '_'

def trailingExt (s : String) : String :=
  let trimmed := s.toList.reverse.dropWhile (fun c => c == '.' || c == ' ' || c == '/' || c == '\\')
  let revExt := trimmed.takeWhile (· != '.')
  if revExt.length == trimmed.length then ""
  else String.ofList ('.' :: revExt.reverse)

def isActiveMimeEssence (ct : String) : Bool :=
  let lower := String.ofList (ct.toList.map Char.toLower)
  let essence :=
    match splitChars ';' lower.toList with
    | first :: _ => String.ofList (first.dropWhile (· == ' ') |>.reverse.dropWhile (· == ' ') |>.reverse)
    | [] => ""
  let list :=
    [ "text/html", "application/xhtml+xml", "image/svg+xml"
    , "text/xml", "application/xml", "text/xsl"
    , "text/javascript", "text/javascript1.0", "text/javascript1.1", "text/javascript1.2"
    , "text/javascript1.3", "text/javascript1.4", "text/javascript1.5"
    , "text/jscript", "text/livescript", "text/ecmascript", "text/x-javascript", "text/x-ecmascript"
    , "application/javascript", "application/x-javascript", "application/ecmascript", "application/x-ecmascript"
    , "multipart/related", "multipart/x-mixed-replace", "message/rfc822"
    , "application/x-shockwave-flash" ]
  list.contains essence ||
  (match essence.toList.reverse with
   | 'l' :: 'm' :: 'x' :: '+' :: _ => true
   | _ => false)

def isForbiddenActiveMime (ct : String) : Bool :=
  isActiveMimeEssence ct ||
  ["text/", "application/", "multipart/", "message/"].contains ct

def isForbiddenActiveExt (ext : String) : Bool :=
  let lower := String.ofList (ext.toList.map Char.toLower)
  let last := trailingExt lower
  [ ".html", ".htm", ".xhtml", ".xht", ".shtml", ".mht", ".mhtml", ".eml"
  , ".svg", ".svgz", ".swf", ".xml", ".xsl", ".xslt", ".mathml", ".mml", ".rdf", ".atom", ".rss"
  , ".js", ".mjs", ".cjs" ].contains last

/-- Pure longest-prefix rule matcher (mirrors runtime `matchPrefixRule` in `@harrhy/orbit/bucket-audit`). -/
def matchPrefixRule (specs : List BucketPrefixSpec) (bucketName key : String) : Option BucketPrefixSpec :=
  specs.foldl (fun best spec =>
    if spec.bucketName != bucketName then best
    else if !isStringPrefix spec.keyPrefix key then best
    else
      match best with
      | none => some spec
      | some cur =>
        if spec.keyPrefix.length > cur.keyPrefix.length then some spec else some cur) none

def validMimeToken (ct : String) : Bool :=
  match splitChars '/' ct.toList with
  | [majCs, minCs] =>
    (match majCs with | c :: rest => isLowerAlphaNum c && rest.all isLowerMimeChar | [] => false) &&
    (minCs.isEmpty ||
      match minCs with | c :: rest => isLowerAlphaNum c && rest.all isLowerMimeChar | [] => false)
  | _ => false

def validExtToken (ext : String) : Bool :=
  match ext.toList with
  | '.' :: c :: rest =>
    let tail := c :: rest
    isLowerAlphaNum c &&
    tail.all (fun ch => isLowerAlphaNum ch || ch == '.' || ch == '-' || ch == '_') &&
    (match tail.reverse with | '.' :: _ => false | _ => true)
  | _ => false

/-- Sidecars are ALWAYS passive (derived previews/thumbnails/metadata), even when the parent rule allows active content. -/
def validSidecarRule : SidecarRule → Bool
  | .appendSuffix sfx =>
    validExtToken sfx && !isForbiddenActiveExt sfx
  | .replaceExt f t =>
    validExtToken f && validExtToken t && f != t && !isForbiddenActiveExt t

def validKeyShape : BlobKeyShape → Bool
  | .flatFile => true
  | .nestedPath => true
  | .scopedSegment seg => !seg.isEmpty
  | .timePartitioned (some seg) _ => !seg.isEmpty
  | .timePartitioned none _ => true

/-- Proves write-time storage contracts are sound and aligned with audit rules:
    1. Every `WritePolicy.capability` targets a declared `(modelId, objType, rel)` in `rebacModels`.
    2. All `BlobColumnSource` entries in a rule share one uniform `KeyTransform` valid for `keyPrefix`.
    3. `segmentRef`, `authenticated (scopedToActor := true)`, and `timeSeriesArchive` match their `BlobKeyShape` and `WritePolicy`, and all named segments are non-empty.
    4. Every `publicUrlPrefix` is slash-delimited and matches every `ContentUrlRule.canonicalPrefix` (including parent→child derivation for `refBoardUrls`).
    5. Declared `allowedContentTypes`, `allowedExtensions`, and `SidecarRule`s are syntactically valid lowercase tokens, sidecars are always passive, and `allowActiveContent == false` never permits active XSS types or compound active extensions. -/
def bucketWriteContractsValid
    (rebacModels : List (String × ModelSpec))
    (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun s =>
    let sources := specSources s
    let transforms := (sources.map (·.transform)).eraseDups
    let sidecars := match s.ownership with | .tracked _ sc _ => sc | _ => []
    writePolicyValid rebacModels s.writePolicy &&
    validKeyShape s.keyShape &&
    (match s.maxBytes with | none => true | some n => n > 0) &&
    (!s.publicUrlPrefix.isSome || s.readPolicy == .publicRead) &&
    (s.readPolicy != .publicRead || !s.allowActiveContent) &&
    transforms.length <= 1 &&
    sources.all (fun src => keyTransformValidForPrefix s.keyPrefix src.transform) &&
    s.allowedContentTypes.all validMimeToken &&
    s.allowedExtensions.all validExtToken &&
    sidecars.all validSidecarRule &&
    (s.allowActiveContent ||
      (s.allowedContentTypes.all (fun ct => !isForbiddenActiveMime ct) &&
       s.allowedExtensions.all (fun ext => !isForbiddenActiveExt ext))) &&
    (match s.ownership with
     | .tracked _ _ (some _) => isScopedSegmentShape s.keyShape
     | .timeSeriesArchive _ _ => s.writePolicy == .orbInternal && isTimePartitionedShape s.keyShape
     | _ => true) &&
    (match s.writePolicy with
     | .authenticated true => isScopedSegmentShape s.keyShape
     | .capability _ _ _ .fromLeadingSegment => isScopedSegmentShape s.keyShape
     | _ => true) &&
    (match s.publicUrlPrefix with
     | none => s.contentRules.isEmpty
     | some p =>
       validUrlPrefix p &&
       s.contentRules.all fun cr =>
         cr.canonicalPrefix == p &&
         match cr.extractor with
         | .teacmsMarkdown siteId => cr.canonicalPrefix == s!"/asset/site/{siteId}/"
         | .teacmsChromeJson siteId => cr.canonicalPrefix == s!"/asset/site/{siteId}/"
         | .refBoardUrls _ =>
           match s.parentRuleId.bind (fun pid => specs.find? (·.id == pid)) with
           | some parent =>
             match parent.publicUrlPrefix with
             | some pp =>
               let relSub := String.ofList (s.keyPrefix.toList.drop parent.keyPrefix.length)
               cr.canonicalPrefix == pp ++ relSub
             | none => false
           | none => false)

end OrbitFormal.Semantics.Topology
