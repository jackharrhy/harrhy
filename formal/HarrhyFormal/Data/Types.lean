/-!
# Shared Data Types for `HarrhyFormal` (Pure Definitions — Zero Proofs, Zero Emitters)
-/

namespace HarrhyFormal.Data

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
  tsType : Option String := none
  deriving DecidableEq, Repr, BEq

structure IndexSpec where
  name : String
  columns : List String
  deriving DecidableEq, Repr, BEq

structure FD where
  lhs : List String
  rhs : List String
  deriving DecidableEq, Repr, BEq

/-- Canonical SQLite table specification. `nonKeyFds` lets domain authors declare
    real non-key functional dependencies so `isBCNF` is a genuine check, not a tautology. -/
structure TableSpec where
  name : String
  tsIdent : String
  columns : List ColumnSpec
  pk : List String
  uniqueCols : List String := []
  nonKeyFds : List FD := []
  indexes : List IndexSpec := []
  deriving DecidableEq, Repr, BEq

inductive Cardinality where
  | oneToMany
  | oneToOne
  | manyToMany
  deriving DecidableEq, Repr, BEq

/-- Typed intra-Orb foreign key (enforced) or logical rollup relationship.
    Drives BOTH formal validation (`fkValid`: column existence + `SqlType` equality + superkey target)
    AND Mermaid ER diagram generation (zero hardcoded ER strings). -/
structure TableRelSpec where
  fromTable : String
  fromCol : String
  toTable : String
  toCol : String
  label : String
  cardinality : Cardinality := .oneToMany
  enforcedFk : Bool := true
  deriving DecidableEq, Repr, BEq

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

/-- Finite state machine specification (only for machines actually wired into `src/`). -/
structure Transition where
  fromState : String
  event : String
  toState : String
  deriving DecidableEq, Repr, BEq

structure MachineSpec where
  name : String
  tsPrefix : String
  ownerOrb : String
  governsTable : String
  initialState : String
  states : List String
  events : List String
  transitions : List Transition
  deriving DecidableEq, Repr, BEq

/-- Distributed runtime topology & cross-SQLite boundary reference specs. -/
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
    `vps` (default) uses local `workerd` R2 on the edge VPS for low-latency realtime access;
    `remote` routes through a remote S3-compatible gateway (e.g. VersityGW on `newport` terrabud
    or `stash`) over Tailscale with a local read-through cache for large, non-realtime archives. -/
inductive BucketTier where
  | vps
  | remote
  deriving DecidableEq, Repr, BEq

def BucketTier.label : BucketTier → String
  | .vps => "vps"
  | .remote => "remote"

structure BucketSpec where
  /-- Wrangler `r2_buckets` binding name, e.g. `ARTBIN_BUCKET`. -/
  binding : String
  /-- Physical bucket name (both in `wrangler.jsonc` and VersityGW). -/
  bucketName : String
  /-- Topology node id, e.g. `r2:artbin_media`. -/
  nodeId : String
  /-- Storage placement tier (defaults to `.vps`). -/
  tier : BucketTier := .vps
  deriving DecidableEq, Repr, BEq

/-- A machine in the deployment. `units` are systemd units its agent reports on. -/
structure HostSpec where
  /-- Topology node id, `host:<name>`. -/
  nodeId : String
  name : String
  provider : String
  location : String
  role : String
  /-- Tailscale address other hosts reach it on. -/
  tailnetAddr : Option String := none
  units : List String := []
  /-- Public hostnames Caddy on the edge proxies to this host. -/
  proxiedHosts : List String := []
  /-- Where it physically is, in hundredths of a degree (lat, lng). The
      visitor globe draws arcs to the edge host's spot. -/
  coordsE2 : Option (Int × Int) := none
  deriving DecidableEq, Repr, BEq

structure ServiceNode where
  id : String
  label : String
  tier : NodeTier
  sqliteScope : Option String := none
  deriving DecidableEq, Repr, BEq

structure ServiceEdge where
  fromId : String
  toId : String
  protocol : String
  label : String
  deriving DecidableEq, Repr, BEq

structure CrossDbRef where
  fromOrb : String
  fromTable : String
  fromCol : String
  toNodeId : String
  toDetail : String
  note : String
  deriving DecidableEq, Repr, BEq

/-! ## Orb specs

One `OrbSpec` per Durable Object Orb is the single place an Orb is declared.
Topology nodes, table ownership, BCNF coverage, the hub's DO bindings and
stub getters, the PlowOrb watchdog list, and every scheduled Orb's job
intervals all derive from `Orbs.allOrbs`. -/

/-- How callers address instances of an Orb class. -/
inductive OrbInstancing where
  /-- Exactly one instance, `getByName name`. -/
  | singleton (name : String)
  /-- One per key, `getByName (keyPrefix ++ key)`. -/
  | keyed (keyPrefix : String) (keyParam : String)
  /-- Addressed by code that owns its own naming (per site, per plugin). -/
  | custom
  deriving DecidableEq, Repr, BEq

inductive OrbWorker where
  | hub
  | infra
  deriving DecidableEq, Repr, BEq

/-- One recurring job of a scheduled Orb (`runSchedule`). `minIntervalMs` is the slowest
    cadence the upstream asks for (e.g. Spamhaus: at most hourly). -/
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
  /-- The TS class implementing it (several nodes may share one, e.g. plugins). -/
  className : String
  /-- Wrangler `durable_objects` binding. -/
  binding : String
  worker : OrbWorker := .hub
  /-- Module exporting `className`, relative to the worker's `src/`. -/
  tsModule : String
  instancing : OrbInstancing
  /-- Generated stub getter name, when instancing is singleton or keyed. -/
  stubFn : Option String := none
  sqliteScope : String
  tables : List TableSpec := []
  relations : List TableRelSpec := []
  schedule : OrbSchedule := .none
  /-- Armed by `PlowOrb`'s watchdog alarm (calls `start()`). -/
  watchdog : Bool := false
  /-- Every operation it logs is `orb.<telemetryId>.<op>`, so infra can attribute it. -/
  telemetryId : String
  /-- For plugin Orbs: the hub plugin id that owns its instances. -/
  pluginId : Option String := none
  /-- Whether this Orb exposes `describeOrb()` / `invokeOrb()` RPC operations. -/
  callable : Bool := true
  /-- Concise live documentation shown on `infra.harrhy.xyz` and CLI help. -/
  doc : String := ""
  /-- Optional top-level `harrhy <cmd>` shorthand override (e.g. `teacms` for `SiteOrbObject`). -/
  cliCommand : Option String := none
  /-- Optional CLI aliases for resolving this Orb (e.g. `["site"]`). -/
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

end HarrhyFormal.Data
