import OrbitFormal.Types

/-!
# Distributed Topology Semantics (Transitive Reachability, Orb Ownership & Storage Contracts)

1. `noTelemetryFeedbackLoop` checks **transitive reachability** across arbitrary hop counts.
2. `crossDbRefsValid` verifies **explicit Orb → Table ownership**, not just global table existence.
3. Single-pass UTF-8 byte projection (`List UInt8`) & packed GMP `Nat` checks keep kernel reduction fast.
-/

namespace OrbitFormal.Semantics.Topology

open OrbitFormal

@[inline] private def strBytes (s : String) : List UInt8 :=
  s.toByteArray.data.toList

private def bytePrefixOf : List UInt8 → List UInt8 → Bool
  | [], _ => true
  | _, [] => false
  | x :: xs, y :: ys => Nat.beq x.toNat y.toNat && bytePrefixOf xs ys

private def asciiLowerByte (b : UInt8) : UInt8 :=
  let n := b.toNat
  if Nat.ble 65 n && Nat.ble n 90 then UInt8.ofNat (n + 32) else b

private def packBytesAux : List UInt8 → Nat → Nat
  | [], acc => acc
  | b :: rest, acc => packBytesAux rest (acc * 256 + b.toNat)

private def packLowerBytesAux : List UInt8 → Nat → Nat
  | [], acc => acc
  | b :: rest, acc => packLowerBytesAux rest (acc * 256 + (asciiLowerByte b).toNat)

private def packStr (s : String) : Nat :=
  packBytesAux (strBytes s) 1

private def packLowerStr (s : String) : Nat :=
  packLowerBytesAux (strBytes s) 1

private def natMem (x : Nat) : List Nat → Bool
  | [] => false
  | y :: ys => Nat.beq x y || natMem x ys

def hasNode (nodes : List TopologyNode) (id : String) : Bool :=
  let tid := packStr id
  nodes.any (fun n => Nat.beq (packStr n.id) tid)

def edgesValid (nodes : List TopologyNode) (edges : List TopologyEdge) : Bool :=
  let nodeIds := nodes.map (fun n => packStr n.id)
  edges.all fun e =>
    let f := packStr e.fromId
    let t := packStr e.toId
    !Nat.beq f t && natMem f nodeIds && natMem t nodeIds

/-- Deduplicated transitive reachability over the directed service graph. -/
def reachesAux (edges : List (Nat × Nat)) : Nat → List Nat → Nat → Bool
  | 0, _, _ => false
  | fuel + 1, visited, target =>
    if natMem target visited then
      true
    else
      let next := visited.flatMap fun u =>
        (edges.filter (fun (f, _) => Nat.beq f u)).map (·.2)
      let added := next.filter fun v => !natMem v visited
      if added.isEmpty then false
      else reachesAux edges fuel (visited ++ added.eraseDups) target

def reaches (nodes : List TopologyNode) (edges : List TopologyEdge) (src dst : String) : Bool :=
  let pEdges := edges.map fun e => (packStr e.fromId, packStr e.toId)
  let sId := packStr src
  let dId := packStr dst
  let firstHops := (pEdges.filter (fun (f, _) => Nat.beq f sId)).map (·.2)
  reachesAux pEdges (nodes.length + 1) firstHops.eraseDups dId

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
  let nodeIds := nodes.map (fun n => packStr n.id)
  let packedOwn := ownership.map fun (oid, tbls) =>
    (packStr oid, tbls.map fun t => (packStr t.name, t.columns.map (fun c => packStr c.name)))
  refs.all fun r =>
    let fOrb := packStr r.fromOrb
    let tNode := packStr r.toNodeId
    natMem fOrb nodeIds &&
    natMem tNode nodeIds &&
    match packedOwn.find? (fun (oid, _) => Nat.beq oid fOrb) with
    | some (_, ownedTables) =>
      let fTbl := packStr r.fromTable
      match ownedTables.find? (fun (tn, _) => Nat.beq tn fTbl) with
      | some (_, cols) => natMem (packStr r.fromCol) cols
      | none => false
    | none => false

/-! ## Bucket Prefix Ownership Proofs -/

private def packedOwnsCol
    (nodeIds : List Nat)
    (packedOwn : List (Nat × List (Nat × List Nat)))
    (orbNodeId tableName colName : String) : Bool :=
  let oid := packStr orbNodeId
  natMem oid nodeIds &&
  match packedOwn.find? (fun (o, _) => Nat.beq o oid) with
  | some (_, ownedTables) =>
    let tid := packStr tableName
    match ownedTables.find? (fun (t, _) => Nat.beq t tid) with
    | some (_, cols) => natMem (packStr colName) cols
    | none => false
  | none => false

def isStringPrefix (p s : String) : Bool :=
  bytePrefixOf (strBytes p) (strBytes s)

private def splitBytesAux (sep : Nat) : List UInt8 → List UInt8 → List (List UInt8)
  | [], cur => [cur.reverse]
  | b :: rest, cur =>
    if Nat.beq b.toNat sep then cur.reverse :: splitBytesAux sep rest []
    else splitBytesAux sep rest (b :: cur)

private def splitBytes (sep : Nat) (bs : List UInt8) : List (List UInt8) :=
  splitBytesAux sep bs []

def validPrefixBoundary (p : String) : Bool :=
  match strBytes p with
  | [] => true
  | b :: rest =>
    if Nat.beq b.toNat 47 then false
    else
      let bs := b :: rest
      match bs.reverse with
      | bEnd :: bodyRev =>
        if !Nat.beq bEnd.toNat 47 then false
        else
          let segs := splitBytes 47 bodyRev.reverse
          !segs.isEmpty && segs.all fun seg =>
            match seg with
            | [] => false
            | [x] => !Nat.beq x.toNat 46
            | [x, y] => !(Nat.beq x.toNat 46 && Nat.beq y.toNat 46)
            | _ => true
      | [] => false

def bucketPrefixIdsUnique (specs : List BucketPrefixSpec) : Bool :=
  let rec nodup : List Nat → Bool
    | [] => true
    | x :: xs => !natMem x xs && nodup xs
  nodup (specs.map (fun s => packStr s.id))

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
  let nodeIds := nodes.map (fun n => packStr n.id)
  let bucketIds := buckets.map (fun b => packStr b.bucketName)
  let packedOwn := ownership.map fun (oid, tbls) =>
    (packStr oid, tbls.map fun t => (packStr t.name, t.columns.map (fun c => packStr c.name)))
  specs.all fun s =>
    natMem (packStr s.bucketName) bucketIds &&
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
       sources.all (fun src => packedOwnsCol nodeIds packedOwn src.orbNodeId src.tableName src.colName) &&
       match segRef with
       | none => true
       | some sr => packedOwnsCol nodeIds packedOwn sr.orbNodeId sr.tableName sr.colName
     | .timeSeriesArchive sources coldOpt =>
       !sources.isEmpty &&
       sources.all (fun src => packedOwnsCol nodeIds packedOwn src.orbNodeId src.tableName src.colName) &&
       match coldOpt with
       | none => true
       | some cb => natMem (packStr cb) bucketIds
     | .staticAssets => true) &&
    s.contentRules.all fun cr =>
      !cr.columns.isEmpty &&
      cr.columns.all fun col => packedOwnsCol nodeIds packedOwn cr.orbNodeId cr.tableName col

/-- Within each bucket, no two distinct rules may have overlapping prefixes unless
    one strictly refines the other via an explicit `parentRuleId` chain. -/
def bucketPrefixesDisjoint (specs : List BucketPrefixSpec) : Bool :=
  let pre := specs.map fun s => (s, packStr s.id, packStr s.bucketName, strBytes s.keyPrefix)
  pre.all fun (a, aId, aBkt, aBytes) =>
    pre.all fun (b, bId, bBkt, bBytes) =>
      if Nat.beq aId bId || !Nat.beq aBkt bBkt then true
      else if bytePrefixOf aBytes bBytes then
        Nat.blt aBytes.length bBytes.length && chainsToParent specs (specs.length + 1) b.id a.id
      else true

/-- Every declared bucket has at least one `BucketPrefixSpec`. -/
def allBucketsCovered (buckets : List BucketSpec) (specs : List BucketPrefixSpec) : Bool :=
  let specBuckets := specs.map (fun s => packStr s.bucketName)
  buckets.all fun b => natMem (packStr b.bucketName) specBuckets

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
  let storageNodeIds := (nodes.filter (·.tier == .storage)).map (fun n => packStr n.id)
  let storageRefs := refs.filter fun r => natMem (packStr r.toNodeId) storageNodeIds
  storageRefs.all fun r =>
    specs.any fun s =>
      (specSources s).any (fun src =>
        src.orbNodeId == r.fromOrb && src.tableName == r.fromTable && src.colName == r.fromCol) ||
      s.contentRules.any (fun cr =>
        cr.orbNodeId == r.fromOrb && cr.tableName == r.fromTable && cr.columns.contains r.fromCol)

/-! ## Bucket Write-Contract Semantics (KeyTransform, WritePolicy & URL Alignment) -/

def validUrlPrefix (p : String) : Bool :=
  match strBytes p with
  | b :: rest =>
    Nat.beq b.toNat 47 &&
    match (b :: rest).reverse with
    | bEnd :: _ => Nat.beq bEnd.toNat 47
    | [] => false
  | [] => false

def keyTransformValidForPrefix (keyPrefix : String) : KeyTransform → Bool
  | .identity => true
  | .rewritePrefix fromP toP =>
    !fromP.isEmpty && !toP.isEmpty && toP.toList.isPrefixOf keyPrefix.toList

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

private def isLowerAlphaNumByte (n : Nat) : Bool :=
  (Nat.ble 97 n && Nat.ble n 122) || (Nat.ble 48 n && Nat.ble n 57)

private def isLowerMimeByte (n : Nat) : Bool :=
  isLowerAlphaNumByte n || Nat.beq n 45 || Nat.beq n 46 || Nat.beq n 43 || Nat.beq n 95

private def trailingExtBytes (bs : List UInt8) : List UInt8 :=
  let trimmed := bs.reverse.dropWhile fun b =>
    let n := b.toNat
    Nat.beq n 46 || Nat.beq n 32 || Nat.beq n 47 || Nat.beq n 92
  let revExt := trimmed.takeWhile (fun b => !Nat.beq b.toNat 46)
  if Nat.beq revExt.length trimmed.length then []
  else UInt8.ofNat 46 :: revExt.reverse

private def activeMimePacked : List Nat :=
  [ "text/html", "application/xhtml+xml", "image/svg+xml"
  , "text/xml", "application/xml", "text/xsl"
  , "text/javascript", "text/javascript1.0", "text/javascript1.1", "text/javascript1.2"
  , "text/javascript1.3", "text/javascript1.4", "text/javascript1.5"
  , "text/jscript", "text/livescript", "text/ecmascript", "text/x-javascript", "text/x-ecmascript"
  , "application/javascript", "application/x-javascript", "application/ecmascript", "application/x-ecmascript"
  , "multipart/related", "multipart/x-mixed-replace", "message/rfc822"
  , "application/x-shockwave-flash" ].map packStr

def isActiveMimeEssence (ct : String) : Bool :=
  let lower := (strBytes ct).map asciiLowerByte
  let essenceBytes :=
    match splitBytes 59 lower with
    | first :: _ =>
      let trimmed := first.dropWhile (fun b => Nat.beq b.toNat 32)
      (trimmed.reverse.dropWhile (fun b => Nat.beq b.toNat 32)).reverse
    | [] => []
  natMem (packBytesAux essenceBytes 1) activeMimePacked ||
  (match essenceBytes.reverse with
   | b1 :: b2 :: b3 :: b4 :: _ =>
     Nat.beq b1.toNat 108 && Nat.beq b2.toNat 109 && Nat.beq b3.toNat 120 && Nat.beq b4.toNat 43
   | _ => false)

private def forbiddenPrefixPacked : List Nat :=
  ["text/", "application/", "multipart/", "message/"].map packStr

def isForbiddenActiveMime (ct : String) : Bool :=
  isActiveMimeEssence ct || natMem (packLowerStr ct) forbiddenPrefixPacked

private def activeExtPacked : List Nat :=
  [ ".html", ".htm", ".xhtml", ".xht", ".shtml", ".mht", ".mhtml", ".eml"
  , ".svg", ".svgz", ".swf", ".xml", ".xsl", ".xslt", ".mathml", ".mml", ".rdf", ".atom", ".rss"
  , ".js", ".mjs", ".cjs" ].map packStr

def isForbiddenActiveExt (ext : String) : Bool :=
  let lower := (strBytes ext).map asciiLowerByte
  let last := trailingExtBytes lower
  !last.isEmpty && natMem (packBytesAux last 1) activeExtPacked

/-- Pure longest-prefix rule matcher (mirrors runtime `matchPrefixRule` in `@harrhy/orbit/storage`). -/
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
  match splitBytes 47 (strBytes ct) with
  | [majBs, minBs] =>
    (match majBs with | b :: rest => isLowerAlphaNumByte b.toNat && rest.all (fun x => isLowerMimeByte x.toNat) | [] => false) &&
    (minBs.isEmpty ||
      match minBs with | b :: rest => isLowerAlphaNumByte b.toNat && rest.all (fun x => isLowerMimeByte x.toNat) | [] => false)
  | _ => false

def validExtToken (ext : String) : Bool :=
  match strBytes ext with
  | dot :: c :: rest =>
    Nat.beq dot.toNat 46 &&
    let tail := c :: rest
    isLowerAlphaNumByte c.toNat &&
    tail.all (fun ch =>
      let n := ch.toNat
      isLowerAlphaNumByte n || Nat.beq n 46 || Nat.beq n 45 || Nat.beq n 95) &&
    (match tail.reverse with | bEnd :: _ => !Nat.beq bEnd.toNat 46 | [] => false)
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
    4. `BucketExposure.publicRead` forbids `ContentPolicy.activeOperatorOnly`; `publicUrlPrefix` is slash-delimited and matches every `ContentUrlRule.canonicalPrefix` (including generic parent→child prefix derivation when `derivesFromParentPrefix = true`).
    5. Declared `passive` MIME/extension lists and `SidecarRule`s are syntactically valid lowercase tokens, sidecars are always passive, and `.passive` never permits active XSS types or compound active extensions. -/
def bucketWriteContractsValid
    (rebacModels : List (String × ModelSpec))
    (specs : List BucketPrefixSpec) : Bool :=
  specs.all fun s =>
    let sources := specSources s
    let transforms := (sources.map (·.transform)).eraseDups
    let sidecars := match s.ownership with | .tracked _ sc _ => sc | _ => []
    let contentOk := match s.contentPolicy with
      | .activeOperatorOnly =>
        match s.exposure with
        | .publicRead _ => false
        | _ => true
      | .passive mimes exts =>
        mimes.all (fun ct => validMimeToken ct && !isForbiddenActiveMime ct) &&
        exts.all (fun ext => validExtToken ext && !isForbiddenActiveExt ext)
    writePolicyValid rebacModels s.writePolicy &&
    validKeyShape s.keyShape &&
    (match s.maxBytes with | none => true | some n => n > 0) &&
    contentOk &&
    transforms.length <= 1 &&
    sources.all (fun src => keyTransformValidForPrefix s.keyPrefix src.transform) &&
    sidecars.all validSidecarRule &&
    (match s.ownership with
     | .tracked _ _ (some _) => isScopedSegmentShape s.keyShape
     | .timeSeriesArchive _ _ => s.writePolicy == .orbInternal && isTimePartitionedShape s.keyShape
     | _ => true) &&
    (match s.writePolicy with
     | .authenticated true => isScopedSegmentShape s.keyShape
     | .capability _ _ _ .fromLeadingSegment => isScopedSegmentShape s.keyShape
     | _ => true) &&
    (match s.exposure with
     | .publicRead p =>
       validUrlPrefix p &&
       s.contentRules.all fun cr =>
         !cr.extractor.isEmpty &&
         cr.canonicalPrefix == p &&
         (!cr.derivesFromParentPrefix ||
           match s.parentRuleId.bind (fun pid => specs.find? (·.id == pid)) with
           | some parent =>
             match parent.exposure with
             | .publicRead pp =>
               let parentLen := (strBytes parent.keyPrefix).length
               let relBytes := (strBytes s.keyPrefix).drop parentLen
               strBytes cr.canonicalPrefix == strBytes pp ++ relBytes
             | _ => false
           | none => false)
     | _ => s.contentRules.isEmpty)

end OrbitFormal.Semantics.Topology
