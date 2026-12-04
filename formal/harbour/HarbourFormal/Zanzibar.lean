/-!
# Mini-Zanzibar (ReBAC) Evaluator & Security Proofs in Lean 4

Formalizes the embedded Zanzibar-style Relationship-Based Access Control (ReBAC)
engine shared across `@harrhy/orbit` (Harbour + TeaCMS + plugins):
- `Tuple`: `(objectType, objectId, relation, subjectType, subjectId, subjectRelation?)`
- `Rewrite`: `direct`, `computed`, `tupleToUserset`, `union`
- Cycle-safe, fuel-bounded `check` evaluator (total — no `partial`!)
- Machine-checked delegation, non-escalation, and cross-tenant isolation theorems
  for both `harbourModel` and `teacmsModel`.
-/

namespace HarbourFormal.Zanzibar

structure Tuple where
  objType : String
  objId : String
  rel : String
  subjType : String
  subjId : String
  subjRel : Option String := none
  deriving DecidableEq, Repr, BEq

inductive Rewrite where
  | none
  | direct
  | computed (rel : String)
  | tupleToUserset (tuplesetRel : String) (computedRel : String)
  | union (left right : Rewrite)
  deriving Repr, BEq

def Rewrite.anyOf : List Rewrite → Rewrite
  | [] => .none
  | [r] => r
  | r :: rs => .union r (Rewrite.anyOf rs)

abbrev Model := String → String → Option Rewrite

def evalRewrite (tuples : List Tuple)
    (rec : String → String → String → Bool)
    (objType objId rel subjType subjId : String) : Rewrite → Bool
  | .none => false
  | .direct =>
    tuples.any fun t =>
      if t.objType == objType && t.objId == objId && t.rel == rel then
        match t.subjRel with
        | none => t.subjType == subjType && t.subjId == subjId
        | some sRel => rec t.subjType t.subjId sRel
      else
        false
  | .computed targetRel =>
    rec objType objId targetRel
  | .tupleToUserset tuplesetRel computedRel =>
    tuples.any fun t =>
      if t.objType == objType && t.objId == objId && t.rel == tuplesetRel && t.subjRel.isNone then
        rec t.subjType t.subjId computedRel
      else
        false
  | .union left right =>
    evalRewrite tuples rec objType objId rel subjType subjId left ||
    evalRewrite tuples rec objType objId rel subjType subjId right

def checkAux (model : Model) (tuples : List Tuple) :
    Nat → List (String × String × String) → String → String → String → String → String → Bool
  | 0, _, _, _, _, _, _ => false
  | fuel + 1, visited, objType, objId, rel, subjType, subjId =>
    let key := (objType, objId, rel)
    if visited.contains key then
      false
    else
      match model objType rel with
      | none => false
      | some rw =>
        let nextVisited := key :: visited
        evalRewrite tuples
          (fun oType oId r => checkAux model tuples fuel nextVisited oType oId r subjType subjId)
          objType objId rel subjType subjId rw

/-- Public entry point with generous fuel proportional to tuple count + depth bound. -/
def check (model : Model) (tuples : List Tuple)
    (objType objId rel subjType subjId : String) : Bool :=
  checkAux model tuples (tuples.length + 12) [] objType objId rel subjType subjId

/-!
## 1. Harbour ReBAC Model (Superadmin → Org Admin → Org Moderator → Jobs / Audit)

Zero hardcoded `technl` or `genesis` concepts:
- `system#superadmin`: platform super-admin (Jack)
- `org#admin`: direct org admin OR `superadmin` from `system`
- `org#can_grant_moderator`: `org#admin` (delegation boundary!)
- `org#moderator`: direct OR `org#admin` OR `moderator` from `parent` (via `organization_affiliations`!)
- `job#moderate`: `moderator` from `org`
- `audit#read`: `moderator` from `scope_org` OR `superadmin` from `system`
-/

def harbourModel : Model
  | "system", "superadmin" => some .direct
  | "org", "admin" => some (.anyOf [.direct, .tupleToUserset "system" "superadmin"])
  | "org", "can_grant_moderator" => some (.computed "admin")
  | "org", "moderator" =>
    some (.anyOf [.direct, .computed "admin", .tupleToUserset "parent" "moderator"])
  | "job", "moderate" => some (.tupleToUserset "org" "moderator")
  | "audit", "read" =>
    some (.anyOf [.tupleToUserset "scope_org" "moderator", .tupleToUserset "system" "superadmin"])
  | _, _ => none

/-- Representative multi-tenant Harbour graph: Jack (superadmin), Alice (TechNL admin),
    Bob (TechNL moderator), CoLab (affiliated with TechNL), UnaffiliatedCo (independent). -/
def sampleHarbourTuples : List Tuple :=
  [ { objType := "system", objId := "harbour", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
  , { objType := "org", objId := "technl", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "org", objId := "colab", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "org", objId := "unaffiliated", rel := "system", subjType := "system", subjId := "harbour" }
  -- TechNL staff: Alice is org#admin, Bob is org#moderator
  , { objType := "org", objId := "technl", rel := "admin", subjType := "did", subjId := "did:plc:alice" }
  , { objType := "org", objId := "technl", rel := "moderator", subjType := "did", subjId := "did:plc:bob" }
  -- Affiliation edge: CoLab -> TechNL
  , { objType := "org", objId := "colab", rel := "parent", subjType := "org", subjId := "technl" }
  -- Jobs & audit entries
  , { objType := "job", objId := "job-colab-1", rel := "org", subjType := "org", subjId := "colab" }
  , { objType := "job", objId := "job-other-1", rel := "org", subjType := "org", subjId := "unaffiliated" }
  , { objType := "audit", objId := "audit-colab-1", rel := "scope_org", subjType := "org", subjId := "colab" }
  , { objType := "audit", objId := "audit-colab-1", rel := "system", subjType := "system", subjId := "harbour" }
  , { objType := "audit", objId := "audit-other-1", rel := "scope_org", subjType := "org", subjId := "unaffiliated" }
  , { objType := "audit", objId := "audit-other-1", rel := "system", subjType := "system", subjId := "harbour" }
  ]

theorem harbour_superadmin_moderates_all_jobs :
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:jack" = true ∧
    check harbourModel sampleHarbourTuples "job" "job-other-1" "moderate" "did" "did:plc:jack" = true := by
  decide

theorem harbour_org_admin_can_grant_moderator :
    check harbourModel sampleHarbourTuples "org" "technl" "can_grant_moderator" "did" "did:plc:alice" = true := by
  decide

theorem harbour_org_moderator_cannot_grant_moderator :
    check harbourModel sampleHarbourTuples "org" "technl" "can_grant_moderator" "did" "did:plc:bob" = false := by
  decide

theorem harbour_org_admin_cannot_escalate_to_superadmin :
    check harbourModel sampleHarbourTuples "system" "harbour" "superadmin" "did" "did:plc:alice" = false := by
  decide

theorem harbour_technl_isolated_from_unaffiliated_org :
    -- Alice (TechNL admin) & Bob (TechNL mod) can moderate CoLab jobs & view CoLab audit logs
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:alice" = true ∧
    check harbourModel sampleHarbourTuples "job" "job-colab-1" "moderate" "did" "did:plc:bob" = true ∧
    check harbourModel sampleHarbourTuples "audit" "audit-colab-1" "read" "did" "did:plc:bob" = true ∧
    -- Neither Alice nor Bob can moderate unaffiliated jobs or read unaffiliated audit logs
    check harbourModel sampleHarbourTuples "job" "job-other-1" "moderate" "did" "did:plc:alice" = false ∧
    check harbourModel sampleHarbourTuples "audit" "audit-other-1" "read" "did" "did:plc:alice" = false ∧
    check harbourModel sampleHarbourTuples "audit" "audit-other-1" "read" "did" "did:plc:bob" = false := by
  decide

/-!
## 2. TeaCMS ReBAC Model (Site Owner → Folder Subtree Editor / Scoped Plugin Viewer)

Proves the exact TeaCMS scenarios:
- Owning a folder (`/blog`) grants editing on `/blog/2026` via `parent`, NOT `/about` or `site#owner`.
- Viewing a plugin (`guestbook`) grants ONLY `plugin#viewer`, NOT `site#editor` or `folder#editor`.
-/

def teacmsModel : Model
  | "system", "superadmin" => some .direct
  | "site", "owner" => some (.anyOf [.direct, .tupleToUserset "system" "superadmin"])
  | "site", "editor" => some (.anyOf [.direct, .computed "owner"])
  | "folder", "editor" =>
    some (.anyOf [.direct, .tupleToUserset "parent" "editor", .tupleToUserset "site" "editor"])
  | "plugin", "viewer" =>
    some (.anyOf [.direct, .tupleToUserset "site" "owner"])
  | _, _ => none

def sampleTeaCMSTuples : List Tuple :=
  [ { objType := "system", objId := "hub", rel := "superadmin", subjType := "did", subjId := "did:plc:jack" }
  , { objType := "site", objId := "jack", rel := "system", subjType := "system", subjId := "hub" }
  , { objType := "folder", objId := "jack:/blog", rel := "site", subjType := "site", subjId := "jack" }
  , { objType := "folder", objId := "jack:/blog/2026", rel := "parent", subjType := "folder", subjId := "jack:/blog" }
  , { objType := "folder", objId := "jack:/about", rel := "site", subjType := "site", subjId := "jack" }
  , { objType := "plugin", objId := "jack:guestbook", rel := "site", subjType := "site", subjId := "jack" }
  -- Carol owns only the /blog folder
  , { objType := "folder", objId := "jack:/blog", rel := "editor", subjType := "did", subjId := "did:plc:carol" }
  -- Dave can ONLY view the guestbook
  , { objType := "plugin", objId := "jack:guestbook", rel := "viewer", subjType := "did", subjId := "did:plc:dave" }
  ]

theorem teacms_folder_owner_subtree_isolated :
    check teacmsModel sampleTeaCMSTuples "folder" "jack:/blog" "editor" "did" "did:plc:carol" = true ∧
    check teacmsModel sampleTeaCMSTuples "folder" "jack:/blog/2026" "editor" "did" "did:plc:carol" = true ∧
    check teacmsModel sampleTeaCMSTuples "folder" "jack:/about" "editor" "did" "did:plc:carol" = false ∧
    check teacmsModel sampleTeaCMSTuples "site" "jack" "owner" "did" "did:plc:carol" = false := by
  decide

theorem teacms_guestbook_viewer_isolated :
    check teacmsModel sampleTeaCMSTuples "plugin" "jack:guestbook" "viewer" "did" "did:plc:dave" = true ∧
    check teacmsModel sampleTeaCMSTuples "site" "jack" "editor" "did" "did:plc:dave" = false ∧
    check teacmsModel sampleTeaCMSTuples "folder" "jack:/blog" "editor" "did" "did:plc:dave" = false := by
  decide

theorem zanzibar_cycle_safe :
    let cyclicTuples : List Tuple :=
      [ { objType := "folder", objId := "a", rel := "parent", subjType := "folder", subjId := "b" }
      , { objType := "folder", objId := "b", rel := "parent", subjType := "folder", subjId := "a" }
      ]
    check teacmsModel cyclicTuples "folder" "a" "editor" "did" "did:plc:nobody" = false := by
  decide

end HarbourFormal.Zanzibar
