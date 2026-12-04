import HarrhyFormal.Core.DrizzleCodegen

/-!
# `@harrhy/orbit` Canonical ReBAC & Audit Log Schema (BCNF)
-/

namespace HarrhyFormal.Schemas.Orbit

open HarrhyFormal

def orbitTuplesSpec : TableSpec :=
  { name := "orbit_tuples"
    tsIdent := "orbitTuples"
    columns :=
      [ { name := "object_type", sqlType := .text }
      , { name := "object_id", sqlType := .text }
      , { name := "relation", sqlType := .text }
      , { name := "subject_type", sqlType := .text }
      , { name := "subject_id", sqlType := .text }
      , { name := "subject_relation", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "created_by", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "created_at", sqlType := .integer }
      ]
    pk := ["object_type", "object_id", "relation", "subject_type", "subject_id", "subject_relation"]
    indexes :=
      [ { name := "idx_orbit_tuples_object", columns := ["object_type", "object_id", "relation"] }
      , { name := "idx_orbit_tuples_subject", columns := ["subject_type", "subject_id", "relation"] }
      ] }

def orbitAuditLogSpec : TableSpec :=
  { name := "orbit_audit_log"
    tsIdent := "orbitAuditLog"
    columns :=
      [ { name := "audit_id", sqlType := .text }
      , { name := "actor_did", sqlType := .text }
      , { name := "action", sqlType := .text }
      , { name := "entity_kind", sqlType := .text }
      , { name := "entity_id", sqlType := .text }
      , { name := "scope_type", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "scope_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "reason", sqlType := .text, notNull := false }
      , { name := "before_json", sqlType := .text, notNull := false }
      , { name := "after_json", sqlType := .text, notNull := false }
      , { name := "created_at", sqlType := .integer }
      ]
    pk := ["audit_id"]
    indexes :=
      [ { name := "idx_orbit_audit_scope", columns := ["scope_type", "scope_id", "created_at"] }
      , { name := "idx_orbit_audit_created", columns := ["created_at"] }
      ] }

def tableSpecs : List TableSpec := [orbitTuplesSpec, orbitAuditLogSpec]
def tables : List (RelSchema String) := tableSpecs.map TableSpec.toRelSchema

theorem orbit_all_bcnf : tables.all isBCNF = true := by decide

theorem orbit_all_3nf : tables.all is3NF = true := by
  rw [List.all_eq_true]
  intro S hS
  exact bcnf_implies_3nf S ((List.all_eq_true.mp orbit_all_bcnf) S hS)

def emitDrizzle : String :=
  emitDrizzleModule "Orbit" "orbitRebacSchema" tableSpecs (exportIndividual := true)

end HarrhyFormal.Schemas.Orbit
