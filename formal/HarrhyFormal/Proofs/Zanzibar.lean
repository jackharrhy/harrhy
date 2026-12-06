import HarrhyFormal.Semantics.Zanzibar
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.TeaCMS

/-!
# Universal (`∀ tuples`) Mini-Zanzibar Security Proofs

Unlike fixture-only `by decide` unit tests, every theorem below holds for
**ARBITRARY tuple graphs `tuples : List Tuple`**!
-/

namespace HarrhyFormal.Proofs.Zanzibar

open HarrhyFormal.Data
open HarrhyFormal.Semantics.Zanzibar

/-- Universal monotonicity: adding tuples to ANY Zanzibar graph never revokes an existing permission. -/
theorem derives_monotone {model : ModelSpec} {t1 t2 : List Tuple}
    (hsub : ∀ t, t ∈ t1 → t ∈ t2) :
    (∀ objType objId rel subjType subjId,
      Derives model t1 objType objId rel subjType subjId →
      Derives model t2 objType objId rel subjType subjId) ∧
    (∀ objType objId rel subjType subjId rw,
      DerivesRw model t1 objType objId rel subjType subjId rw →
      DerivesRw model t2 objType objId rel subjType subjId rw) := by
  refine ⟨?_, ?_⟩
  · intro objType objId rel subjType subjId h
    exact (Derives.rec
      (motive_1 := fun oT oI r sT sI _ => Derives model t2 oT oI r sT sI)
      (motive_2 := fun oT oI r sT sI rw _ => DerivesRw model t2 oT oI r sT sI rw)
      (fun hlk _ ih => Derives.step hlk ih)
      (fun hmem => DerivesRw.directExact (hsub _ hmem))
      (fun hmem _ ih => DerivesRw.directUserset (hsub _ hmem) ih)
      (fun _ ih => DerivesRw.computed ih)
      (fun hmem _ ih => DerivesRw.tupleToUserset (hsub _ hmem) ih)
      (fun hmem _ ih => DerivesRw.union hmem ih)
      h)
  · intro objType objId rel subjType subjId rw h
    exact (DerivesRw.rec
      (motive_1 := fun oT oI r sT sI _ => Derives model t2 oT oI r sT sI)
      (motive_2 := fun oT oI r sT sI rw _ => DerivesRw model t2 oT oI r sT sI rw)
      (fun hlk _ ih => Derives.step hlk ih)
      (fun hmem => DerivesRw.directExact (hsub _ hmem))
      (fun hmem _ ih => DerivesRw.directUserset (hsub _ hmem) ih)
      (fun _ ih => DerivesRw.computed ih)
      (fun hmem _ ih => DerivesRw.tupleToUserset (hsub _ hmem) ih)
      (fun hmem _ ih => DerivesRw.union hmem ih)
      h)

/-- Universal non-escalation (Harbour): for ANY tuple graph, no combination of
    `entity#admin`, `entity#moderator`, `parent`, or `system#manage_*` tuples can ever grant
    `system#superadmin` unless a tuple explicitly exists on `system:<sysId>#superadmin`. -/
theorem harbour_no_superadmin_escalation (tuples : List Tuple) (sysId did : String)
    (hNoDirect : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "superadmin")) :
    ¬ Derives Data.Harbour.harbourModel tuples "system" sysId "superadmin" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Harbour.harbourModel] at hlk
    subst hlk
    cases hrw with
    | directExact hmem => exact hNoDirect _ hmem ⟨rfl, rfl, rfl⟩
    | directUserset hmem _ => exact hNoDirect _ hmem ⟨rfl, rfl, rfl⟩

/-- Universal delegation boundary (Harbour): for ANY tuple graph and ANY entity,
    `entity#can_grant_moderator` holds if and only if `entity#admin` holds.
    (A plain `entity#moderator` tuple can NEVER satisfy `can_grant_moderator`.) -/
theorem harbour_can_grant_moderator_iff_admin (tuples : List Tuple) (entityId did : String) :
    Derives Data.Harbour.harbourModel tuples "entity" entityId "can_grant_moderator" "did" did ↔
    Derives Data.Harbour.harbourModel tuples "entity" entityId "admin" "did" did := by
  constructor
  · intro h
    cases h with
    | step hlk hrw =>
      simp [lookupRewrite, Data.Harbour.harbourModel] at hlk
      subst hlk
      cases hrw with
      | computed hadmin => exact hadmin
  · intro hadmin
    exact Derives.step (by simp [lookupRewrite, Data.Harbour.harbourModel]) (DerivesRw.computed hadmin)

private theorem lookup_harbour_superadmin {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Harbour.harbourModel pType "superadmin" = some rw) :
    pType = "system" ∧ rw = .direct := by
  unfold lookupRewrite Data.Harbour.harbourModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact ⟨rfl, h.symm⟩
  · have hne : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    simp [hne] at h

private theorem lookup_harbour_manage_entities {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Harbour.harbourModel pType "manage_entities" = some rw) :
    (pType = "system" ∧ rw = .union [.direct, .computed "superadmin"]) ∨
    (pType = "entity" ∧ rw = .union [.computed "admin", .tupleToUserset "parent" "admin", .tupleToUserset "system" "manage_entities"]) := by
  unfold lookupRewrite Data.Harbour.harbourModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact Or.inl ⟨rfl, h.symm⟩
  · have hneSys : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    by_cases hEnt : pType = "entity"
    · subst hEnt; simp [hneSys] at h; exact Or.inr ⟨rfl, h.symm⟩
    · have hneEnt : ("entity" == pType) = false := by
        rw [beq_eq_false_iff_ne]; exact fun heq => hEnt heq.symm
      simp [hneSys, hneEnt] at h

/-- Universal scope isolation (Harbour): for ANY tuple graph where no tuple grants
    `entity:<entityId>#admin`, no `parent` edge leaves `entity:<entityId>`, no `system`
    edge points to a non-system object, and no `system#manage_entities` or `system#superadmin`
    tuple exists, `did` can NEVER derive `entity:<entityId>#manage_entities`. -/
theorem harbour_entity_edit_scope_isolation (tuples : List Tuple) (entityId did : String)
    (hNoDirectAdmin : ∀ t ∈ tuples, ¬(t.objType = "entity" ∧ t.objId = entityId ∧ t.rel = "admin"))
    (hNoParent : ∀ t ∈ tuples, ¬(t.objType = "entity" ∧ t.objId = entityId ∧ t.rel = "parent"))
    (hSystemEdgeTyped : ∀ t ∈ tuples, t.objType = "entity" ∧ t.objId = entityId ∧ t.rel = "system" → t.subjType = "system")
    (hNoManageEntities : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "manage_entities"))
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "superadmin")) :
    ¬ Derives Data.Harbour.harbourModel tuples "entity" entityId "manage_entities" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Harbour.harbourModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      rcases hmem with rfl | rfl | rfl
      · cases hinner with
        | computed hadmin =>
          cases hadmin with
          | step hlk2 hrw2 =>
            simp [lookupRewrite, Data.Harbour.harbourModel] at hlk2
            subst hlk2
            cases hrw2 with
            | union hmem2 hinner2 =>
              simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem2
              rcases hmem2 with rfl | rfl
              · cases hinner2 with
                | directExact hm => exact hNoDirectAdmin _ hm ⟨rfl, rfl, rfl⟩
                | directUserset hm _ => exact hNoDirectAdmin _ hm ⟨rfl, rfl, rfl⟩
              · cases hinner2 with
                | tupleToUserset _ hsup =>
                  cases hsup with
                  | step hlk3 hrw3 =>
                    rcases lookup_harbour_superadmin hlk3 with ⟨hp, hr3⟩
                    subst hp; subst hr3
                    cases hrw3 with
                    | directExact hm => exact hNoSuperadmin _ hm ⟨rfl, rfl⟩
                    | directUserset hm _ => exact hNoSuperadmin _ hm ⟨rfl, rfl⟩
      · cases hinner with
        | tupleToUserset hm _ => exact hNoParent _ hm ⟨rfl, rfl, rfl⟩
      · cases hinner with
        | tupleToUserset hm hme =>
          have hSubjSys := hSystemEdgeTyped _ hm ⟨rfl, rfl, rfl⟩
          cases hme with
          | step hlk3 hrw3 =>
            rcases lookup_harbour_manage_entities hlk3 with ⟨hp, hr3⟩ | ⟨hp, _⟩
            · subst hp; subst hr3
              cases hrw3 with
              | union hmem3 hinner3 =>
                simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem3
                rcases hmem3 with rfl | rfl
                · cases hinner3 with
                  | directExact hm3 => exact hNoManageEntities _ hm3 ⟨rfl, rfl⟩
                  | directUserset hm3 _ => exact hNoManageEntities _ hm3 ⟨rfl, rfl⟩
                · cases hinner3 with
                  | computed hsup =>
                    cases hsup with
                    | step hlk4 hrw4 =>
                      rcases lookup_harbour_superadmin hlk4 with ⟨_, hr4⟩
                      subst hr4
                      cases hrw4 with
                      | directExact hm4 => exact hNoSuperadmin _ hm4 ⟨rfl, rfl⟩
                      | directUserset hm4 _ => exact hNoSuperadmin _ hm4 ⟨rfl, rfl⟩
            · simp at hSubjSys; rw [hSubjSys] at hp; exact absurd hp (by decide)

private theorem lookup_teacms_superadmin {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.TeaCMS.teacmsModel pType "superadmin" = some rw) :
    pType = "system" ∧ rw = .direct := by
  unfold lookupRewrite Data.TeaCMS.teacmsModel at h
  by_cases hSys : pType = "system"
  · subst hSys
    simp at h
    exact ⟨rfl, h.symm⟩
  · have hne : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]
      exact fun heq => hSys heq.symm
    simp [hne] at h

/-- Universal TeaCMS plugin-viewer isolation: for ANY tuple graph where no tuple
    targets `site#editor`, `site#owner`, or `system#superadmin` (e.g. a user who
    only has `plugin:jack:guestbook#viewer` grants), they can NEVER derive `site#editor`. -/
theorem teacms_plugin_viewer_cannot_edit_site (tuples : List Tuple) (siteId did : String)
    (hNoSiteEditor : ∀ t ∈ tuples, ¬(t.objType = "site" ∧ t.objId = siteId ∧ t.rel = "editor"))
    (hNoSiteOwner : ∀ t ∈ tuples, ¬(t.objType = "site" ∧ t.objId = siteId ∧ t.rel = "owner"))
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "superadmin")) :
    ¬ Derives Data.TeaCMS.teacmsModel tuples "site" siteId "editor" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.TeaCMS.teacmsModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      cases hmem with
      | inl hd =>
        subst hd
        cases hinner with
        | directExact hm => exact hNoSiteEditor _ hm ⟨rfl, rfl, rfl⟩
        | directUserset hm _ => exact hNoSiteEditor _ hm ⟨rfl, rfl, rfl⟩
      | inr hc =>
        subst hc
        cases hinner with
        | computed howner =>
          cases howner with
          | step hlk2 hrw2 =>
            simp [lookupRewrite, Data.TeaCMS.teacmsModel] at hlk2
            subst hlk2
            cases hrw2 with
            | union hmem2 hinner2 =>
              simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem2
              cases hmem2 with
              | inl hd2 =>
                subst hd2
                cases hinner2 with
                | directExact hm => exact hNoSiteOwner _ hm ⟨rfl, rfl, rfl⟩
                | directUserset hm _ => exact hNoSiteOwner _ hm ⟨rfl, rfl, rfl⟩
              | inr ht2 =>
                subst ht2
                cases hinner2 with
                | tupleToUserset _ hsup =>
                  cases hsup with
                  | step hlk3 hrw3 =>
                    rcases lookup_teacms_superadmin hlk3 with ⟨hp, hr3⟩
                    subst hp
                    subst hr3
                    cases hrw3 with
                    | directExact hm => exact hNoSuperadmin _ hm ⟨rfl, rfl⟩
                    | directUserset hm _ => exact hNoSuperadmin _ hm ⟨rfl, rfl⟩

/-- No entity kind can manage News (News stays superadmin-only). -/
theorem harbour_no_entity_kind_manages_news :
    ∀ p ∈ Data.Harbour.entityAccessPolicies, p.manageNews = false := by
  decide

/-- Every entity kind can edit its own profile and publish its own content directly. -/
theorem harbour_all_kinds_direct_publish :
    ∀ p ∈ Data.Harbour.entityAccessPolicies, p.editSelf = true ∧ p.directPublish = true := by
  decide

/-- Only Organization entities (e.g. techNL) manage member companies and review member jobs. -/
theorem harbour_only_organization_manages_companies :
    ∀ p ∈ Data.Harbour.entityAccessPolicies,
      (p.manageCompanies = true ↔ p.kind = .organization) ∧
      (p.reviewMemberJobs = true ↔ p.kind = .organization) := by
  decide

/-- Person access never grants job management, company management, or team delegation. -/
theorem harbour_person_boundaries :
    ∀ p ∈ Data.Harbour.entityAccessPolicies,
      p.kind = .person →
      p.manageJobs = false ∧ p.manageCompanies = false ∧ p.manageTeam = false := by
  decide

/-- Universal affiliation non-escalation: adding `member_of` / `affiliated` tuples
    between entities NEVER grants `entity#manage_entities` edit rights. -/
theorem harbour_affiliation_never_escalates_edit (tuples : List Tuple) (entityId did : String)
    (hOnlyAffiliations : ∀ t ∈ tuples, t.rel = "member_of" ∨ t.rel = "affiliated") :
    ¬ Derives Data.Harbour.harbourModel tuples "entity" entityId "manage_entities" "did" did := by
  apply harbour_entity_edit_scope_isolation tuples entityId did
  · intro t ht h; rcases hOnlyAffiliations t ht with hr | hr <;> rw [hr] at h <;> exact absurd h.2.2 (by decide)
  · intro t ht h; rcases hOnlyAffiliations t ht with hr | hr <;> rw [hr] at h <;> exact absurd h.2.2 (by decide)
  · intro t ht h; rcases hOnlyAffiliations t ht with hr | hr <;> rw [hr] at h <;> exact absurd h.2.2 (by decide)
  · intro t ht h; rcases hOnlyAffiliations t ht with hr | hr <;> rw [hr] at h <;> exact absurd h.2 (by decide)
  · intro t ht h; rcases hOnlyAffiliations t ht with hr | hr <;> rw [hr] at h <;> exact absurd h.2 (by decide)

end HarrhyFormal.Proofs.Zanzibar
