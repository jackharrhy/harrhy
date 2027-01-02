/-!
# Shared Data Types for `OrbitFormal` (Pure Generic Definitions — Zero Proofs, Zero App Coupling)
-/

namespace OrbitFormal

inductive SqlType where
  | text
  | integer
  | real
  deriving DecidableEq, Repr, BEq

structure ColumnSpec where
  name : String
  sqlType : SqlType
  notNull : Bool := true
  defaultVal : Option String := none
  /-- Optional allowed literal values for SQL `CHECK (col IN (...))` and auto-derived TS union. -/
  enumValues : List String := []
  /-- When true on a non-null TEXT column, emits SQL `CHECK (trim(col, ' ' || char(9) || char(10) || char(13)) <> '')`. -/
  notBlank : Bool := false
  deriving DecidableEq, Repr, BEq

structure IndexSpec where
  name : String
  columns : List String
  unique : Bool := false
  deriving DecidableEq, Repr, BEq

structure FD where
  lhs : List String
  rhs : List String
  deriving DecidableEq, Repr, BEq

/-- Canonical SQLite table specification. -/
structure TableSpec where
  name : String
  tsIdent : String
  columns : List ColumnSpec
  pk : List String
  uniqueCols : List String := []
  indexes : List IndexSpec := []
  /-- True for append-only audit/history tables (forbids `ON DELETE CASCADE`, `update`, and `delete`). -/
  appendOnly : Bool := false
  deriving DecidableEq, Repr, BEq

inductive Cardinality where
  | oneToMany
  | oneToOne
  | manyToMany
  deriving DecidableEq, Repr, BEq

/-- Typed intra-Orb foreign key (enforced) or logical rollup relationship.
    Drives BOTH formal validation (`tableRelValid`: column existence + `SqlType` equality + superkey target)
    AND Mermaid ER diagram generation (zero hardcoded ER strings). -/
structure TableRelSpec where
  fromTable : String
  fromCol : String
  toTable : String
  toCol : String
  label : String
  cardinality : Cardinality := .oneToMany
  enforcedFk : Bool := true
  onDelete : Option String := none
  deriving DecidableEq, Repr, BEq

structure DomainSchema where
  id : String
  sourceModule : String
  tables : List TableSpec
  relations : List TableRelSpec
  deriving Repr, BEq

/-- Mini-Zanzibar ReBAC tuple & rewrite AST (emitted to TS & verified universally in Lean). -/
structure Tuple where
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String
  subjRel : Option String := none
  deriving DecidableEq, Repr, BEq

inductive Rewrite where
  | direct
  | computed (rel : String)
  | tupleToUserset (tuplesetRel : String) (computedRel : String)
  | union (rules : List Rewrite)
  deriving Repr, BEq

structure RelationRule where
  objType : String
  rel : String
  rewrite : Rewrite
  deriving Repr, BEq

abbrev ModelSpec := List RelationRule

/-- Finite state machine specification. -/
structure Transition where
  fromState : String
  event : String
  toState : String
  deriving DecidableEq, Repr, BEq

structure MachineSpec where
  name : String
  tsPrefix : String
  ownerOrb : String
  /-- Formally verified `(tableName, colName)` pairs: auto-checked against `enumValues` & locked in `upsert`. -/
  governs : List (String × String)
  initialState : String
  states : List String
  events : List String
  transitions : List Transition
  deriving DecidableEq, Repr, BEq

/-! ## Mutation, Owner-Tuple & Read-Policy Catalog Specs -/

inductive WriteEffect where
  | insert
  | update
  | delete
  deriving DecidableEq, Repr, BEq

structure TableWrite where
  tableName : String
  effects : List WriteEffect
  deriving DecidableEq, Repr, BEq

inductive OpKind where
  | upsert (tableName : String) (pkCol : String) (lockedCols : List String := [])
  | delete (tableName : String) (pkCol : String)
  | custom
  deriving DecidableEq, Repr, BEq

structure OwnerTupleSpec where
  objType : String
  rel : String
  subjectType : String
  subjectCol : String
  deriving DecidableEq, Repr, BEq

inductive ArgRule where
  | nonEmptyString
  | trimmedDid
  | enumValues (values : List String) (optional : Bool := false) (authError : Bool := false)
  deriving DecidableEq, Repr, BEq

inductive ReadPolicy where
  | «public»
  | authenticated
  | operator
  | capability (objType : String) (rel : String) (objId : Option String := none)
  deriving DecidableEq, Repr, BEq

structure ViewPolicySpec where
  name : String
  policy : ReadPolicy
  deriving DecidableEq, Repr, BEq

structure ReadPolicyCatalog where
  id : String
  orbNodeId : String
  systemId : String
  viewPolicies : List ViewPolicySpec
  queryPolicies : List ViewPolicySpec := []
  deriving DecidableEq, Repr, BEq

structure MutationSpec where
  name : String
  group : String
  description : String
  guardObjType : String
  guardRel : String
  writes : List TableWrite
  kind : OpKind := .custom
  scopeCol : Option String := none
  ownerTuple : Option OwnerTupleSpec := none
  argRules : List (String × ArgRule) := []
  invalidates : List String := []
  audits : Bool := true
  deriving DecidableEq, Repr, BEq

structure MutationCatalog where
  id : String
  orbNodeId : String
  title : String
  summary : String
  mutations : List MutationSpec
  deriving DecidableEq, Repr, BEq

/-! ## Differential Regression Testing (DRT) Vector Specs -/

structure RebacQuery where
  label : String
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String
  deriving DecidableEq, Repr, BEq

structure RebacScenario where
  name : String
  modelName : String
  model : ModelSpec
  tuples : List Tuple
  queries : List RebacQuery
  deriving Repr, BEq

structure RowTransitionCase where
  label : String
  kind : String
  actorDid : String
  guardObjType : String
  guardRel : String
  pk : String
  dbHasRow : Bool
  dbScope : Option String
  existingScope : Option String
  inputScope : Option String
  deriving DecidableEq, Repr, BEq

structure ParentMintCase where
  label : String
  actorDid : String
  entityId : String
  entityKind : String
  relatedEntityId : String
  relatedEntityKind : String
  probeEntityId : String
  probeRel : String
  deriving DecidableEq, Repr, BEq

/-! ## Distributed Runtime Topology & Cross-SQLite Reference Specs -/

inductive NodeTier where
  | edge
  | app
  | orb
  | storage
  | external
  deriving DecidableEq, Repr, BEq

def NodeTier.label : NodeTier → String
  | .edge => "edge"
  | .app => "app"
  | .orb => "orb"
  | .storage => "storage"
  | .external => "external"

/-- Where an R2 bucket stores its objects in production.
    `vps` (default) uses local `workerd` R2 on the edge host for low-latency realtime access;
    `remote` routes through a remote S3-compatible gateway with a local read-through cache. -/
inductive BucketTier where
  | vps
  | remote
  deriving DecidableEq, Repr, BEq

def BucketTier.label : BucketTier → String
  | .vps => "vps"
  | .remote => "remote"

structure BucketSpec where
  /-- Wrangler `r2_buckets` binding name. -/
  binding : String
  /-- Physical bucket name. -/
  bucketName : String
  /-- Topology node id. -/
  nodeId : String
  /-- Storage placement tier (defaults to `.vps`). -/
  tier : BucketTier := .vps
  deriving DecidableEq, Repr, BEq

structure TopologyNode where
  id : String
  label : String
  tier : NodeTier
  sqliteScope : Option String := none
  deriving DecidableEq, Repr, BEq

abbrev ServiceNode := TopologyNode

structure TopologyEdge where
  fromId : String
  toId : String
  protocol : String
  label : String
  deriving DecidableEq, Repr, BEq

abbrev ServiceEdge := TopologyEdge

structure CrossDbRef where
  fromOrb : String
  fromTable : String
  fromCol : String
  toNodeId : String
  toDetail : String
  note : String
  deriving DecidableEq, Repr, BEq

/-! ## Bucket Prefix Ownership & Storage Integrity Specs -/

/-- How a DB column value maps to a physical R2 object key. -/
inductive KeyTransform where
  | identity
  /-- Strip `fromPrefix` and prepend `toPrefix` (e.g. Harbour `/media/` → `harbour/`). -/
  | rewritePrefix (fromPrefix toPrefix : String)
  deriving DecidableEq, Repr, BEq

/-- Which Durable Object instance(s) own a table queried during storage audits. -/
inductive OrbTarget where
  | single (name : String)
  | allInstances
  deriving DecidableEq, Repr, BEq

structure BlobColumnSource where
  orbNodeId : String
  target : OrbTarget
  tableName : String
  colName : String
  transform : KeyTransform := .identity
  deriving DecidableEq, Repr, BEq

inductive SidecarRule where
  | appendSuffix (suffix : String)
  | replaceExt (fromExt toExt : String)
  deriving DecidableEq, Repr, BEq

/-- Validates the first path segment under `prefix` against a parent table PK
    (e.g. `jack/ref/<boardId>/...` requires `<boardId>` in `RefBoardOrbObject.ref_boards.id`). -/
structure PrefixSegmentRef where
  orbNodeId : String
  target : OrbTarget
  tableName : String
  colName : String
  deriving DecidableEq, Repr, BEq

inductive BlobOwnership where
  | tracked
      (sources : List BlobColumnSource)
      (sidecars : List SidecarRule := [])
      (segmentRef : Option PrefixSegmentRef := none)
  | timeSeriesArchive
      (sources : List BlobColumnSource)
      (coldBucket : Option String := none)
  | staticAssets
  deriving DecidableEq, Repr, BEq

inductive AuditSchedule where
  | daily
  | onDemand
  deriving DecidableEq, Repr, BEq

def AuditSchedule.label : AuditSchedule → String
  | .daily => "daily"
  | .onDemand => "onDemand"

structure ContentUrlRule where
  orbNodeId : String
  target : OrbTarget
  tableName : String
  columns : List String
  /-- Application-defined extractor identifier (e.g. `"teacmsMarkdown"`, `"teacmsChromeJson"`, `"refBoardUrls"`). -/
  extractor : String
  /-- Optional extractor parameter (e.g. site id) passed opaquely to the application audit runner. -/
  extractorScope : Option String := none
  canonicalPrefix : String
  forbiddenLegacyPrefixes : List String := []
  /-- When true, Lean proves `canonicalPrefix == parent.urlPrefix ++ relSub` where `relSub` is the child's relative key prefix. -/
  derivesFromParentPrefix : Bool := false
  deriving DecidableEq, Repr, BEq

inductive CapabilityTarget where
  | systemOrStatic (objId : Option String := none)
  | fromLeadingSegment
  | anyInstance
  deriving DecidableEq, Repr, BEq

inductive WritePolicy where
  | orbInternal
  | operator
  | authenticated (scopedToActor : Bool := false)
  | capability (modelId : String) (objType : String) (rel : String) (target : CapabilityTarget := .systemOrStatic none)
  deriving DecidableEq, Repr, BEq

inductive TimePartitionStyle where
  | isoDay
  | slashYmd
  deriving DecidableEq, Repr, BEq

def TimePartitionStyle.label : TimePartitionStyle → String
  | .isoDay => "isoDay"
  | .slashYmd => "slashYmd"

inductive BlobKeyShape where
  | flatFile
  | nestedPath
  | scopedSegment (segmentName : String)
  | timePartitioned (scopeSegment : Option String := none) (style : TimePartitionStyle := .isoDay)
  deriving DecidableEq, Repr, BEq

inductive BucketExposure where
  | privateSameAsWrite
  | authenticatedRead
  | publicRead (urlPrefix : String)
  deriving DecidableEq, Repr, BEq

def BucketExposure.readPolicyLabel : BucketExposure → String
  | .privateSameAsWrite => "sameAsWrite"
  | .authenticatedRead => "authenticated"
  | .publicRead _ => "public"

def BucketExposure.publicUrlPrefix : BucketExposure → Option String
  | .publicRead p => some p
  | _ => none

inductive ContentPolicy where
  | passive (mimes : List String := []) (extensions : List String := [])
  | activeOperatorOnly
  deriving DecidableEq, Repr, BEq

def ContentPolicy.allowActiveContent : ContentPolicy → Bool
  | .activeOperatorOnly => true
  | .passive _ _ => false

def ContentPolicy.allowedContentTypes : ContentPolicy → List String
  | .passive mimes _ => mimes
  | .activeOperatorOnly => []

def ContentPolicy.allowedExtensions : ContentPolicy → List String
  | .passive _ exts => exts
  | .activeOperatorOnly => []

structure BucketPrefixSpec where
  id : String
  bucketName : String
  /-- Concrete R2 prefix: `""` (bucket root) or ending in `"/"`. -/
  keyPrefix : String
  /-- Explicit parent rule id when specializing a sub-prefix (strictly longer prefix, acyclic). -/
  parentRuleId : Option String := none
  ownership : BlobOwnership
  contentRules : List ContentUrlRule := []
  graceHours : Nat := 24
  auditSchedule : AuditSchedule := .daily
  writePolicy : WritePolicy := .operator
  exposure : BucketExposure := .privateSameAsWrite
  keyShape : BlobKeyShape := .nestedPath
  contentPolicy : ContentPolicy := .passive
  /-- Optional hard upper bound on uploaded byte length. -/
  maxBytes : Option Nat := none
  /-- Write-once / no-overwrite constraint (delete still permitted for retention/tiering). -/
  immutable : Bool := false
  deriving DecidableEq, Repr, BEq

/-! ## Orb Specs -/

/-- How callers address instances of an Orb class. -/
inductive OrbInstancing where
  /-- Exactly one instance, `getByName name`. -/
  | singleton (name : String)
  /-- One per key, `getByName (keyPrefix ++ key)`. -/
  | keyed (keyPrefix : String) (keyParam : String)
  /-- Addressed by code that owns its own naming. -/
  | custom
  deriving DecidableEq, Repr, BEq

/-- One recurring job of a scheduled Orb (`runSchedule`). `minIntervalMs` is the slowest
    cadence the upstream asks for. -/
structure JobSpec where
  name : String
  everyMs : Nat
  calls : Option String := none
  minIntervalMs : Nat := 0
  deriving DecidableEq, Repr, BEq

inductive OrbSchedule where
  /-- No alarm. -/
  | none
  /-- Hand-written `alarm()` (dynamic cadence, keyed state); not run by `runSchedule`. -/
  | custom
  /-- Run by `runSchedule`: ticks at the fastest job, runs each job when due. -/
  | jobs (list : List JobSpec)
  deriving DecidableEq, Repr, BEq

structure OrbSpec where
  /-- Topology node id, `do:<Name>`. -/
  nodeId : String
  label : String
  /-- The TS class implementing it (several nodes may share one). -/
  className : String
  /-- Wrangler `durable_objects` binding. -/
  binding : String
  /-- Worker owning this Durable Object binding. -/
  worker : String
  /-- Module exporting `className`, relative to the worker's `src/`. -/
  tsModule : String
  instancing : OrbInstancing
  /-- Generated stub getter name, when instancing is singleton or keyed. -/
  stubFn : Option String := none
  sqliteScope : String
  tables : List TableSpec := []
  relations : List TableRelSpec := []
  schedule : OrbSchedule := .none
  /-- Armed by a watchdog alarm (`start()`). -/
  watchdog : Bool := false
  /-- Every operation it logs is `orb.<telemetryId>.<op>`. -/
  telemetryId : String
  /-- Optional plugin identifier for plugin-hosted Orbs. -/
  pluginId : Option String := none
  /-- Whether this Orb exposes `describeOrb()` / `invokeOrb()` RPC operations. -/
  callable : Bool := true
  /-- Concise live documentation shown in inspection UIs and CLI help. -/
  doc : String := ""
  /-- Optional top-level CLI subcommand shorthand override. -/
  cliCommand : Option String := none
  /-- Optional CLI aliases for resolving this Orb. -/
  cliAliases : List String := []
  deriving Repr, BEq

def OrbSpec.jobs (o : OrbSpec) : List JobSpec :=
  match o.schedule with
  | .jobs l => l
  | _ => []

def OrbSpec.isScheduled (o : OrbSpec) : Bool :=
  match o.schedule with
  | .jobs _ => true
  | _ => false

/-- The alarm cadence of a scheduled Orb: its fastest job. -/
def OrbSpec.tickMs (o : OrbSpec) : Nat :=
  o.jobs.foldl (fun acc j => if acc == 0 || j.everyMs < acc then j.everyMs else acc) 0

end OrbitFormal
