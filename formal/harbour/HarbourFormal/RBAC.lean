/-!
# Harbour Partner RBAC Isolation Proofs (Cedar-Style)

Formalizes authorization for `HarbourOrb` so that multi-partner moderation
(`partner:technl`, `partner:genesis`, etc.) is mathematically isolated:
- Anonymous principals can never perform any mutation.
- A partner can ONLY moderate jobs belonging to an organization actively
  affiliated with that partner.
- A partner can ONLY edit its own `partner_policies` row and manage
  affiliations where it is the parent partner org.
-/

namespace HarbourFormal

inductive Principal where
  | anon
  | admin
  | partner (partnerOrgId : String)
  deriving DecidableEq, Repr

inductive Action where
  | readPublic
  | moderateJob (jobOrgId : String)
  | setPartnerPolicy (targetPartnerOrgId : String)
  | manageAffiliation (parentOrgId : String)
  deriving DecidableEq, Repr

def Action.isMutation : Action → Bool
  | .readPublic => false
  | _ => true

/-- `affiliations` is the set of active `(memberOrgId, parentPartnerOrgId)` pairs. -/
def authorize (affiliations : List (String × String)) : Principal → Action → Bool
  | _, .readPublic => true
  | .admin, _ => true
  | .anon, _ => false
  | .partner p, .moderateJob jobOrg =>
      affiliations.any fun (memberOrg, parentOrg) => memberOrg == jobOrg && parentOrg == p
  | .partner p, .setPartnerPolicy targetPartner =>
      p == targetPartner
  | .partner p, .manageAffiliation parentOrg =>
      p == parentOrg

/-- Anonymous callers can never perform any mutation. -/
theorem anon_cannot_mutate (affs : List (String × String)) (a : Action)
    (hmut : a.isMutation = true) :
    authorize affs .anon a = false := by
  cases a <;> simp [Action.isMutation, authorize] at hmut ⊢

/-- A partner can ONLY moderate a job if `(jobOrg, partnerOrg)` is an active affiliation. -/
theorem partner_job_isolation (affs : List (String × String)) (p jobOrg : String)
    (h : authorize affs (.partner p) (.moderateJob jobOrg) = true) :
    (jobOrg, p) ∈ affs := by
  simp only [authorize, List.any_eq_true, Bool.and_eq_true, beq_iff_eq] at h
  rcases h with ⟨⟨m, par⟩, hmem, hm, hpar⟩
  subst hm
  subst hpar
  exact hmem

/-- A partner can ONLY update its own flood-lever policy. -/
theorem partner_policy_isolation (affs : List (String × String)) (p target : String)
    (h : authorize affs (.partner p) (.setPartnerPolicy target) = true) :
    p = target := by
  simp [authorize] at h
  exact h

/-- A partner can ONLY add/remove affiliations under its own partner org. -/
theorem partner_affiliation_isolation (affs : List (String × String)) (p parent : String)
    (h : authorize affs (.partner p) (.manageAffiliation parent) = true) :
    p = parent := by
  simp [authorize] at h
  exact h

end HarbourFormal
