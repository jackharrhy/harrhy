import HarrhyFormal.Semantics.Zanzibar
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Lists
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

-- ---------------------------------------------------------------------------
-- Universal `listsModel` (`ListsOrb`) Non-Escalation & Per-List Scope Isolation
-- ---------------------------------------------------------------------------

private theorem lookup_lists_admin {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Lists.listsModel pType "admin" = some rw) :
    pType = "system" ∧ rw = .direct := by
  unfold lookupRewrite Data.Lists.listsModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact ⟨rfl, h.symm⟩
  · have hne : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    simp [hne] at h

private theorem lookup_lists_superadmin {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Lists.listsModel pType "superadmin" = some rw) :
    pType = "system" ∧ rw = .union [.direct, .computed "admin"] := by
  unfold lookupRewrite Data.Lists.listsModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact ⟨rfl, h.symm⟩
  · have hne : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    simp [hne] at h

private theorem lookup_lists_manage_subscribers {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Lists.listsModel pType "manage_subscribers" = some rw) :
    (pType = "system" ∧ rw = .union [.direct, .computed "superadmin"]) ∨
    (pType = "list" ∧ rw = .union [.direct, .tupleToUserset "system" "manage_subscribers"]) := by
  unfold lookupRewrite Data.Lists.listsModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact Or.inl ⟨rfl, h.symm⟩
  · have hneSys : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    by_cases hLst : pType = "list"
    · subst hLst; simp [hneSys] at h; exact Or.inr ⟨rfl, h.symm⟩
    · have hneLst : ("list" == pType) = false := by
        rw [beq_eq_false_iff_ne]; exact fun heq => hLst heq.symm
      simp [hneSys, hneLst] at h

private theorem lookup_lists_send_campaigns {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Lists.listsModel pType "send_campaigns" = some rw) :
    (pType = "system" ∧ rw = .union [.direct, .computed "superadmin"]) ∨
    (pType = "list" ∧ rw = .union [.direct, .tupleToUserset "system" "send_campaigns"]) := by
  unfold lookupRewrite Data.Lists.listsModel at h
  by_cases hSys : pType = "system"
  · subst hSys; simp at h; exact Or.inl ⟨rfl, h.symm⟩
  · have hneSys : ("system" == pType) = false := by
      rw [beq_eq_false_iff_ne]; exact fun heq => hSys heq.symm
    by_cases hLst : pType = "list"
    · subst hLst; simp [hneSys] at h; exact Or.inr ⟨rfl, h.symm⟩
    · have hneLst : ("list" == pType) = false := by
        rw [beq_eq_false_iff_ne]; exact fun heq => hLst heq.symm
      simp [hneSys, hneLst] at h

/-- Universal non-escalation (Lists): for ANY tuple graph, no combination of
    `list#manage_subscribers`, `list#send_campaigns`, `system#manage_subscribers`,
    `system#send_campaigns`, or `list#system` tuples can ever grant `system#superadmin`
    unless an explicit `system:<sysId>#superadmin` or `system:<sysId>#admin` tuple exists. -/
theorem lists_no_superadmin_escalation (tuples : List Tuple) (sysId did : String)
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "superadmin"))
    (hNoAdmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.objId = sysId ∧ t.rel = "admin")) :
    ¬ Derives Data.Lists.listsModel tuples "system" sysId "superadmin" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Lists.listsModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      rcases hmem with rfl | rfl
      · cases hinner with
        | directExact hm => exact hNoSuperadmin _ hm ⟨rfl, rfl, rfl⟩
        | directUserset hm _ => exact hNoSuperadmin _ hm ⟨rfl, rfl, rfl⟩
      · cases hinner with
        | computed hadmin =>
          cases hadmin with
          | step hlk2 hrw2 =>
            simp [lookupRewrite, Data.Lists.listsModel] at hlk2
            subst hlk2
            cases hrw2 with
            | directExact hm => exact hNoAdmin _ hm ⟨rfl, rfl, rfl⟩
            | directUserset hm _ => exact hNoAdmin _ hm ⟨rfl, rfl, rfl⟩

/-- Universal per-list `manage_subscribers` scope isolation (Lists): for ANY tuple graph
    where no tuple grants `list:<listId>#manage_subscribers`, `list:<listId>#system` edges
    are well-typed to `"system"`, and no system-wide `manage_subscribers`/`superadmin`/`admin`
    tuple exists, `did` can NEVER derive `list:<listId>#manage_subscribers`. -/
theorem lists_manage_subscribers_scope_isolation (tuples : List Tuple) (listId did : String)
    (hNoDirectList : ∀ t ∈ tuples, ¬(t.objType = "list" ∧ t.objId = listId ∧ t.rel = "manage_subscribers"))
    (hSystemEdgeTyped : ∀ t ∈ tuples, t.objType = "list" ∧ t.objId = listId ∧ t.rel = "system" → t.subjType = "system")
    (hNoSysManage : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "manage_subscribers"))
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "superadmin"))
    (hNoAdmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "admin")) :
    ¬ Derives Data.Lists.listsModel tuples "list" listId "manage_subscribers" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Lists.listsModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      rcases hmem with rfl | rfl
      · cases hinner with
        | directExact hm => exact hNoDirectList _ hm ⟨rfl, rfl, rfl⟩
        | directUserset hm _ => exact hNoDirectList _ hm ⟨rfl, rfl, rfl⟩
      · cases hinner with
        | tupleToUserset hm hsys =>
          have hSubjSys := hSystemEdgeTyped _ hm ⟨rfl, rfl, rfl⟩
          cases hsys with
          | step hlk2 hrw2 =>
            rcases lookup_lists_manage_subscribers hlk2 with ⟨hp, hr2⟩ | ⟨hp, _⟩
            · subst hp; subst hr2
              cases hrw2 with
              | union hmem2 hinner2 =>
                simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem2
                rcases hmem2 with rfl | rfl
                · cases hinner2 with
                  | directExact hm2 => exact hNoSysManage _ hm2 ⟨rfl, rfl⟩
                  | directUserset hm2 _ => exact hNoSysManage _ hm2 ⟨rfl, rfl⟩
                · cases hinner2 with
                  | computed hsup =>
                    cases hsup with
                    | step hlk3 hrw3 =>
                      rcases lookup_lists_superadmin hlk3 with ⟨_, hr3⟩
                      subst hr3
                      cases hrw3 with
                      | union hmem3 hinner3 =>
                        simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem3
                        rcases hmem3 with rfl | rfl
                        · cases hinner3 with
                          | directExact hm3 => exact hNoSuperadmin _ hm3 ⟨rfl, rfl⟩
                          | directUserset hm3 _ => exact hNoSuperadmin _ hm3 ⟨rfl, rfl⟩
                        · cases hinner3 with
                          | computed hadm =>
                            cases hadm with
                            | step hlk4 hrw4 =>
                              rcases lookup_lists_admin hlk4 with ⟨_, hr4⟩
                              subst hr4
                              cases hrw4 with
                              | directExact hm4 => exact hNoAdmin _ hm4 ⟨rfl, rfl⟩
                              | directUserset hm4 _ => exact hNoAdmin _ hm4 ⟨rfl, rfl⟩
            · simp at hSubjSys; rw [hSubjSys] at hp; exact absurd hp (by decide)

/-- Universal per-list `send_campaigns` scope isolation (Lists): for ANY tuple graph
    where no tuple grants `list:<listId>#send_campaigns`, `list:<listId>#system` edges
    are well-typed to `"system"`, and no system-wide `send_campaigns`/`superadmin`/`admin`
    tuple exists, `did` can NEVER derive `list:<listId>#send_campaigns`. -/
theorem lists_send_campaigns_scope_isolation (tuples : List Tuple) (listId did : String)
    (hNoDirectList : ∀ t ∈ tuples, ¬(t.objType = "list" ∧ t.objId = listId ∧ t.rel = "send_campaigns"))
    (hSystemEdgeTyped : ∀ t ∈ tuples, t.objType = "list" ∧ t.objId = listId ∧ t.rel = "system" → t.subjType = "system")
    (hNoSysSend : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "send_campaigns"))
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "superadmin"))
    (hNoAdmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "admin")) :
    ¬ Derives Data.Lists.listsModel tuples "list" listId "send_campaigns" "did" did := by
  intro h
  cases h with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Lists.listsModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      rcases hmem with rfl | rfl
      · cases hinner with
        | directExact hm => exact hNoDirectList _ hm ⟨rfl, rfl, rfl⟩
        | directUserset hm _ => exact hNoDirectList _ hm ⟨rfl, rfl, rfl⟩
      · cases hinner with
        | tupleToUserset hm hsys =>
          have hSubjSys := hSystemEdgeTyped _ hm ⟨rfl, rfl, rfl⟩
          cases hsys with
          | step hlk2 hrw2 =>
            rcases lookup_lists_send_campaigns hlk2 with ⟨hp, hr2⟩ | ⟨hp, _⟩
            · subst hp; subst hr2
              cases hrw2 with
              | union hmem2 hinner2 =>
                simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem2
                rcases hmem2 with rfl | rfl
                · cases hinner2 with
                  | directExact hm2 => exact hNoSysSend _ hm2 ⟨rfl, rfl⟩
                  | directUserset hm2 _ => exact hNoSysSend _ hm2 ⟨rfl, rfl⟩
                · cases hinner2 with
                  | computed hsup =>
                    cases hsup with
                    | step hlk3 hrw3 =>
                      rcases lookup_lists_superadmin hlk3 with ⟨_, hr3⟩
                      subst hr3
                      cases hrw3 with
                      | union hmem3 hinner3 =>
                        simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem3
                        rcases hmem3 with rfl | rfl
                        · cases hinner3 with
                          | directExact hm3 => exact hNoSuperadmin _ hm3 ⟨rfl, rfl⟩
                          | directUserset hm3 _ => exact hNoSuperadmin _ hm3 ⟨rfl, rfl⟩
                        · cases hinner3 with
                          | computed hadm =>
                            cases hadm with
                            | step hlk4 hrw4 =>
                              rcases lookup_lists_admin hlk4 with ⟨_, hr4⟩
                              subst hr4
                              cases hrw4 with
                              | directExact hm4 => exact hNoAdmin _ hm4 ⟨rfl, rfl⟩
                              | directUserset hm4 _ => exact hNoAdmin _ hm4 ⟨rfl, rfl⟩
            · simp at hSubjSys; rw [hSubjSys] at hp; exact absurd hp (by decide)

/-- Universal cross-list isolation across distinct lists `L1 ≠ L2` (Lists):
    for ANY tuple graph consisting solely of per-list grants on `L1` and well-typed
    `list:*#system@system:*` structural links, `did` can NEVER derive `manage_subscribers`
    or `send_campaigns` on any distinct list `L2 ≠ L1`, nor escalate to `system#superadmin`. -/
theorem lists_distinct_list_scope_isolation
    (tuples : List Tuple) (sysId L1 L2 did : String)
    (hNe : L1 ≠ L2)
    (hTuples : ∀ t ∈ tuples,
      (t.objType = "list" ∧ t.objId = L1) ∨
      (t.objType = "list" ∧ t.rel = "system" ∧ t.subjType = "system")) :
    ¬ Derives Data.Lists.listsModel tuples "list" L2 "manage_subscribers" "did" did ∧
    ¬ Derives Data.Lists.listsModel tuples "list" L2 "send_campaigns" "did" did ∧
    ¬ Derives Data.Lists.listsModel tuples "system" sysId "superadmin" "did" did := by
  have hNotSys : ∀ t ∈ tuples, t.objType ≠ "system" := by
    intro t ht hoT
    rcases hTuples t ht with ⟨hLst, _⟩ | ⟨hLst, _, _⟩ <;>
      (rw [hoT] at hLst; exact absurd hLst (by decide))
  refine ⟨?_, ?_, ?_⟩
  · apply lists_manage_subscribers_scope_isolation tuples L2 did
    · intro t ht ⟨_, hoI, hrel⟩
      rcases hTuples t ht with ⟨_, hL1⟩ | ⟨_, hSysRel, _⟩
      · exact hNe (hL1.symm.trans hoI)
      · rw [hrel] at hSysRel; exact absurd hSysRel (by decide)
    · intro t ht ⟨_, hoI, _⟩
      rcases hTuples t ht with ⟨_, hL1⟩ | ⟨_, _, hSubj⟩
      · exact absurd (hL1.symm.trans hoI) hNe
      · exact hSubj
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
  · apply lists_send_campaigns_scope_isolation tuples L2 did
    · intro t ht ⟨_, hoI, hrel⟩
      rcases hTuples t ht with ⟨_, hL1⟩ | ⟨_, hSysRel, _⟩
      · exact hNe (hL1.symm.trans hoI)
      · rw [hrel] at hSysRel; exact absurd hSysRel (by decide)
    · intro t ht ⟨_, hoI, _⟩
      rcases hTuples t ht with ⟨_, hL1⟩ | ⟨_, _, hSubj⟩
      · exact absurd (hL1.symm.trans hoI) hNe
      · exact hSubj
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
    · intro t ht ⟨hoT, _⟩; exact hNotSys t ht hoT
  · apply lists_no_superadmin_escalation tuples sysId did
    · intro t ht ⟨hoT, _, _⟩; exact hNotSys t ht hoT
    · intro t ht ⟨hoT, _, _⟩; exact hNotSys t ht hoT

/-- Universal capability separation (Lists): for ANY tuple graph lacking `send_campaigns`,
    `superadmin`, and `admin` tuples (even when `did` holds `system#manage_subscribers`
    and `list#manage_subscribers` on every list), `did` can NEVER derive `send_campaigns`
    on any list or on the system. -/
theorem lists_manage_subscribers_never_sends_campaigns
    (tuples : List Tuple) (sysId listId did : String)
    (hSystemEdgeTyped : ∀ t ∈ tuples, t.objType = "list" ∧ t.objId = listId ∧ t.rel = "system" → t.subjType = "system")
    (hNoSend : ∀ t ∈ tuples, t.rel ≠ "send_campaigns")
    (hNoSuperadmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "superadmin"))
    (hNoAdmin : ∀ t ∈ tuples, ¬(t.objType = "system" ∧ t.rel = "admin")) :
    ¬ Derives Data.Lists.listsModel tuples "list" listId "send_campaigns" "did" did ∧
    ¬ Derives Data.Lists.listsModel tuples "system" sysId "send_campaigns" "did" did := by
  refine ⟨?_, ?_⟩
  · apply lists_send_campaigns_scope_isolation tuples listId did
    · intro t ht ⟨_, _, hrel⟩; exact hNoSend t ht hrel
    · exact hSystemEdgeTyped
    · intro t ht ⟨_, hrel⟩; exact hNoSend t ht hrel
    · exact hNoSuperadmin
    · exact hNoAdmin
  · intro h
    cases h with
    | step hlk hrw =>
      simp [lookupRewrite, Data.Lists.listsModel] at hlk
      subst hlk
      cases hrw with
      | union hmem hinner =>
        simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
        rcases hmem with rfl | rfl
        · cases hinner with
          | directExact hm => exact hNoSend _ hm rfl
          | directUserset hm _ => exact hNoSend _ hm rfl
        · cases hinner with
          | computed hsup =>
            exact lists_no_superadmin_escalation tuples sysId did
              (fun t ht ⟨hoT, _, hr⟩ => hNoSuperadmin t ht ⟨hoT, hr⟩)
              (fun t ht ⟨hoT, _, hr⟩ => hNoAdmin t ht ⟨hoT, hr⟩)
              hsup

/-- No entity kind can manage News (News stays superadmin-only). -/
theorem harbour_no_entity_kind_manages_news :
    ∀ p ∈ Data.Harbour.entityAccessPolicies, p.manageNews = false := by
  decide

/-- Every entity kind can edit its own profile and publish its own content directly. -/
theorem harbour_all_kinds_direct_publish :
    ∀ p ∈ Data.Harbour.entityAccessPolicies, p.editSelf = true ∧ p.directPublish = true := by
  decide

/-- Only Company or Umbrella entities (e.g. techNL, Genesis) manage member companies and review member jobs. -/
theorem harbour_only_company_manages_companies :
    ∀ p ∈ Data.Harbour.entityAccessPolicies,
      (p.manageCompanies = true ↔ (p.kind = .company ∨ p.kind = .umbrella)) ∧
      (p.reviewMemberJobs = true ↔ (p.kind = .company ∨ p.kind = .umbrella)) := by
  decide

/-- Every canonical `EntityKind` has a matching policy entry whose `slug` equals `kind.slug`. -/
theorem harbour_all_entity_kinds_covered :
    ∀ k : Data.Harbour.EntityKind,
      ∃ p ∈ Data.Harbour.entityAccessPolicies, p.kind = k ∧ p.slug = k.slug := by
  intro k; cases k <;> decide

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

-- ---------------------------------------------------------------------------
-- Evaluator Soundness (`evalRebac = true → Derives`) & Meta-Auth Non-Escalation
-- ---------------------------------------------------------------------------

mutual
  private theorem evalRw_sound {fuel : Nat} {model : ModelSpec} {tuples : List Tuple}
      (ih : ∀ oT oI r sT sI, evalRebac fuel model tuples oT oI r sT sI = true →
            Derives model tuples oT oI r sT sI)
      (oT oI r sT sI : String) :
      (rw : Rewrite) → evalRw fuel model tuples oT oI r sT sI rw = true →
      DerivesRw model tuples oT oI r sT sI rw
    | .direct, h => by
      simp only [evalRw, List.any_eq_true] at h
      rcases h with ⟨⟨tObjT, tObjI, tRel, tSubjT, tSubjI, tSubjRel⟩, hmem, ht⟩
      by_cases head : ((tObjT == oT && tObjI == oI) && tRel == r) = true
      · simp only [head, ↓reduceIte] at ht
        simp only [Bool.and_eq_true, beq_iff_eq] at head
        rcases head with ⟨⟨hoT, hoI⟩, hr⟩
        subst hoT; subst hoI; subst hr
        cases tSubjRel with
        | none =>
          simp only [Bool.and_eq_true, beq_iff_eq] at ht
          rcases ht with ⟨hsT, hsI⟩
          subst hsT; subst hsI
          exact DerivesRw.directExact hmem
        | some uRel =>
          simp only at ht
          exact DerivesRw.directUserset hmem (ih tSubjT tSubjI uRel sT sI ht)
      · simp [head] at ht
    | .computed targetRel, h =>
      DerivesRw.computed (ih oT oI targetRel sT sI (by simpa [evalRw] using h))
    | .tupleToUserset tuplesetRel computedRel, h => by
      simp only [evalRw, List.any_eq_true] at h
      rcases h with ⟨⟨tObjT, tObjI, tRel, tSubjT, tSubjI, tSubjRel⟩, hmem, ht⟩
      cases tSubjRel with
      | some uRel => simp [Option.isNone] at ht
      | none =>
        simp only [Option.isNone, Bool.and_true, Bool.and_eq_true, beq_iff_eq] at ht
        rcases ht with ⟨⟨⟨hoT, hoI⟩, hr⟩, heval⟩
        subst hoT; subst hoI; subst hr
        exact DerivesRw.tupleToUserset hmem (ih tSubjT tSubjI computedRel sT sI heval)
    | .union rules, h =>
      let ⟨rw', hmem, hrw'⟩ := evalRwList_sound ih oT oI r sT sI rules (by simpa [evalRw] using h)
      DerivesRw.union hmem hrw'
  termination_by rw => sizeOf rw

  private theorem evalRwList_sound {fuel : Nat} {model : ModelSpec} {tuples : List Tuple}
      (ih : ∀ oT oI r sT sI, evalRebac fuel model tuples oT oI r sT sI = true →
            Derives model tuples oT oI r sT sI)
      (oT oI r sT sI : String) :
      (rs : List Rewrite) → evalRwList fuel model tuples oT oI r sT sI rs = true →
      ∃ rw ∈ rs, DerivesRw model tuples oT oI r sT sI rw
    | [], h => by simp [evalRwList] at h
    | rw :: rs, h => by
      simp only [evalRwList, Bool.or_eq_true] at h
      rcases h with hrw | hrs
      · exact ⟨rw, List.mem_cons_self .., evalRw_sound ih oT oI r sT sI rw hrw⟩
      · rcases evalRwList_sound ih oT oI r sT sI rs hrs with ⟨rw', hmem, hd⟩
        exact ⟨rw', List.mem_cons_of_mem rw hmem, hd⟩
  termination_by rs => sizeOf rs
end

/-- Universal soundness of the executable fuel-bounded evaluator: whenever `evalRebac`
    (or `check`) returns `true` for ANY fuel bound, `Derives` holds mathematically. -/
theorem evalRebac_sound (fuel : Nat) (model : ModelSpec) (tuples : List Tuple) :
    ∀ oT oI r sT sI,
      evalRebac fuel model tuples oT oI r sT sI = true →
      Derives model tuples oT oI r sT sI := by
  induction fuel with
  | zero =>
    intro oT oI r sT sI h
    simp [evalRebac] at h
  | succ fuel' ih =>
    intro oT oI r sT sI h
    simp only [evalRebac] at h
    cases hlk : lookupRewrite model oT r with
    | none => simp [hlk] at h
    | some rw =>
      simp only [hlk] at h
      exact Derives.step hlk (evalRw_sound ih oT oI r sT sI rw h)

theorem check_sound (store : Store) (actor : Subject) (rel : String) (obj : ObjectRef)
    (h : check store actor rel obj = true) :
    Derives store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId :=
  evalRebac_sound store.fuel store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId h

theorem check_eq_false_of_not_derives (store : Store) (actor : Subject) (rel : String) (obj : ObjectRef)
    (h : ¬ Derives store.model store.tuples obj.objType obj.objId rel actor.subjType actor.subjId) :
    check store actor rel obj = false := by
  cases hc : check store actor rel obj with
  | false => rfl
  | true => exact absurd (check_sound store actor rel obj hc) h

private theorem list_find?_mem {α : Type} (p : α → Bool) {x : α} :
    ∀ (xs : List α), xs.find? p = some x → x ∈ xs ∧ p x = true
  | [], h => by cases h
  | y :: ys, h => by
    simp only [List.find?] at h
    cases hpy : p y with
    | true =>
      simp [hpy] at h
      subst h
      exact ⟨List.mem_cons_self .., hpy⟩
    | false =>
      simp [hpy] at h
      rcases list_find?_mem p ys h with ⟨hm, hp⟩
      exact ⟨List.mem_cons_of_mem y hm, hp⟩

private theorem lookupRewrite_mem {model : ModelSpec} {oT rel : String} {rw : Rewrite}
    (h : lookupRewrite model oT rel = some rw) :
    ∃ rule ∈ model, rule.objType = oT ∧ rule.rel = rel ∧ rule.rewrite = rw := by
  unfold lookupRewrite at h
  cases hfind : model.find? (fun r => r.objType == oT && r.rel == rel) with
  | none => simp [hfind] at h
  | some rule =>
    simp only [hfind, Option.some.injEq] at h
    rcases list_find?_mem _ model hfind with ⟨hmem, hp⟩
    simp only [Bool.and_eq_true, beq_iff_eq] at hp
    exact ⟨rule, hmem, hp.1, hp.2, h⟩

mutual
  private def rwHasParent : Rewrite → Bool
    | .direct => false
    | .computed _ => false
    | .tupleToUserset tRel _ => tRel == "parent"
    | .union rs => rwListHasParent rs
  termination_by rw => sizeOf rw

  private def rwListHasParent : List Rewrite → Bool
    | [] => false
    | r :: rs => rwHasParent r || rwListHasParent rs
  termination_by rs => sizeOf rs
end

private theorem rwListHasParent_of_mem :
    ∀ {rs : List Rewrite} {rw : Rewrite}, rw ∈ rs → rwHasParent rw = true → rwListHasParent rs = true
  | [], _, hmem, _ => by simp at hmem
  | r :: rs, rw, hmem, hrw => by
    simp only [rwListHasParent, Bool.or_eq_true]
    rcases List.mem_cons.mp hmem with rfl | htail
    · exact Or.inl hrw
    · exact Or.inr (rwListHasParent_of_mem htail hrw)

private theorem lookup_harbour_parent_none (oT : String) (rw : Rewrite) :
    lookupRewrite Data.Harbour.harbourModel oT "parent" ≠ some rw := by
  intro h
  rcases lookupRewrite_mem h with ⟨rule, hmem, _, hrel, _⟩
  simp only [Data.Harbour.harbourModel, List.mem_cons, List.not_mem_nil, or_false] at hmem
  rcases hmem with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    simp at hrel

private theorem lookup_harbour_rwHasParent {oT rel : String} {rw : Rewrite}
    (hlk : lookupRewrite Data.Harbour.harbourModel oT rel = some rw)
    (hpar : rwHasParent rw = true) :
    oT = "entity" ∧ (rel = "moderator" ∨ rel = "manage_entities") := by
  rcases lookupRewrite_mem hlk with ⟨rule, hmem, hoT, hrel, hrw⟩
  subst hoT; subst hrel; subst hrw
  simp only [Data.Harbour.harbourModel, List.mem_cons, List.not_mem_nil, or_false] at hmem
  rcases hmem with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    simp [rwHasParent, rwListHasParent] at hpar ⊢

private theorem lookup_harbour_admin {pType : String} {rw : Rewrite}
    (h : lookupRewrite Data.Harbour.harbourModel pType "admin" = some rw) :
    pType = "entity" ∧ rw = .union [.direct, .tupleToUserset "system" "superadmin"] := by
  rcases lookupRewrite_mem h with ⟨rule, hmem, hoT, hrel, hrw⟩
  subst hoT; subst hrw
  simp only [Data.Harbour.harbourModel, List.mem_cons, List.not_mem_nil, or_false] at hmem
  rcases hmem with rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl | rfl <;>
    simp at hrel ⊢

private theorem harbour_superadmin_implies_manage_entities (tuples : List Tuple) (sysId sT sI : String)
    (h : Derives Data.Harbour.harbourModel tuples "system" sysId "superadmin" sT sI) :
    Derives Data.Harbour.harbourModel tuples "system" sysId "manage_entities" sT sI :=
  Derives.step (rw := .union [.direct, .computed "superadmin"]) rfl
    (DerivesRw.union (by simp) (DerivesRw.computed h))

private theorem harbour_admin_implies_moderator (tuples : List Tuple) (eId sT sI : String)
    (h : Derives Data.Harbour.harbourModel tuples "entity" eId "admin" sT sI) :
    Derives Data.Harbour.harbourModel tuples "entity" eId "moderator" sT sI :=
  Derives.step (rw := .union [.direct, .computed "admin", .tupleToUserset "parent" "moderator"]) rfl
    (DerivesRw.union (by simp) (DerivesRw.computed h))

private theorem harbour_manage_entities_implies_moderator
    (tuples : List Tuple) (sysId eId sT sI : String)
    (hSysTyped : ∀ t ∈ tuples,
      t.objType = "entity" ∧ t.rel = "system" → t.subjType = "system" ∧ t.subjId = sysId)
    (hNoSysManage : ¬ Derives Data.Harbour.harbourModel tuples "system" sysId "manage_entities" sT sI)
    (hManage : Derives Data.Harbour.harbourModel tuples "entity" eId "manage_entities" sT sI) :
    Derives Data.Harbour.harbourModel tuples "entity" eId "moderator" sT sI := by
  cases hManage with
  | step hlk hrw =>
    simp [lookupRewrite, Data.Harbour.harbourModel] at hlk
    subst hlk
    cases hrw with
    | union hmem hinner =>
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hmem
      rcases hmem with rfl | rfl | rfl
      · cases hinner with
        | computed hadmin => exact harbour_admin_implies_moderator tuples eId sT sI hadmin
      · cases hinner with
        | tupleToUserset hm hpa =>
          cases hpa with
          | step hlkA hrwA =>
            rcases lookup_harbour_admin hlkA with ⟨hpT, _⟩
            subst hpT
            have hpAdmin : Derives Data.Harbour.harbourModel tuples "entity" _ "admin" sT sI :=
              Derives.step hlkA hrwA
            have hpMod := harbour_admin_implies_moderator tuples _ sT sI hpAdmin
            exact Derives.step
              (rw := .union [.direct, .computed "admin", .tupleToUserset "parent" "moderator"]) rfl
              (DerivesRw.union (by simp) (DerivesRw.tupleToUserset hm hpMod))
      · cases hinner with
        | tupleToUserset hm hsys =>
          rcases hSysTyped _ hm ⟨rfl, rfl⟩ with ⟨hpT, hpI⟩
          simp at hpT hpI
          subst hpT; subst hpI
          exact absurd hsys hNoSysManage

private theorem harbour_authorized_parent_grant_preserves_derives
    (tuples : List Tuple) (childId parentId actorT actorI : String)
    (hMod : Derives Data.Harbour.harbourModel tuples "entity" childId "moderator" actorT actorI)
    (hManage : Derives Data.Harbour.harbourModel tuples "entity" childId "manage_entities" actorT actorI) :
    ∀ oT oI rel,
      Derives Data.Harbour.harbourModel (parentTuple childId parentId :: tuples) oT oI rel actorT actorI →
      Derives Data.Harbour.harbourModel tuples oT oI rel actorT actorI := by
  intro oT oI rel h
  exact (Derives.rec
    (motive_1 := fun oT oI rel sT sI _ =>
      sT = actorT → sI = actorI →
      Derives Data.Harbour.harbourModel tuples oT oI rel actorT actorI)
    (motive_2 := fun oT oI rel sT sI rw _ =>
      sT = actorT → sI = actorI →
      DerivesRw Data.Harbour.harbourModel tuples oT oI rel actorT actorI rw ∨
      (oT = "entity" ∧ oI = childId ∧ (rel = "parent" ∨ rwHasParent rw = true)))
    (fun {oT oI rel sT sI rw} hlk _ ih hsT hsI => by
      rcases ih hsT hsI with hrw' | ⟨hoT, hoI, hpar | hrwPar⟩
      · exact Derives.step hlk hrw'
      · subst hpar; exact absurd hlk (lookup_harbour_parent_none oT rw)
      · rcases lookup_harbour_rwHasParent hlk hrwPar with ⟨_, hrel | hrel⟩ <;>
          subst hoT <;> subst hoI <;> subst hrel
        · exact hMod
        · exact hManage)
    (fun {oT oI rel sT sI} hmem hsT hsI => by
      subst hsT; subst hsI
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
        rcases heq with ⟨hoT, hoI, hrel, _, _⟩
        exact Or.inr ⟨hoT, hoI, Or.inl hrel⟩
      · exact Or.inl (DerivesRw.directExact hmem'))
    (fun {oT oI rel uType uId uRel sT sI} hmem _ ih hsT hsI => by
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
      · have hd := ih hsT hsI
        subst hsT; subst hsI
        exact Or.inl (DerivesRw.directUserset hmem' hd))
    (fun _ ih hsT hsI => Or.inl (DerivesRw.computed (ih hsT hsI)))
    (fun {oT oI rel tuplesetRel computedRel pType pId sT sI} hmem _ ih hsT hsI => by
      rcases List.mem_cons.mp hmem with heq | hmem'
      · simp [parentTuple] at heq
        rcases heq with ⟨hoT, hoI, htRel, _, _⟩
        subst htRel
        exact Or.inr ⟨hoT, hoI, Or.inr (by simp [rwHasParent])⟩
      · have hd := ih hsT hsI
        subst hsT; subst hsI
        exact Or.inl (DerivesRw.tupleToUserset hmem' hd))
    (fun {oT oI rel sT sI rules rw} hmem_rw _ ih hsT hsI => by
      rcases ih hsT hsI with hrw' | ⟨hoT, hoI, hpar | hrwPar⟩
      · exact Or.inl (DerivesRw.union hmem_rw hrw')
      · exact Or.inr ⟨hoT, hoI, Or.inl hpar⟩
      · exact Or.inr ⟨hoT, hoI, Or.inr (by simp [rwHasParent, rwListHasParent_of_mem hmem_rw hrwPar])⟩)
    h) rfl rfl

/-- Direct unilateral hijack block: an actor lacking `system#manage_entities` (and `superadmin`)
    and lacking `entity:E2#manage_entities` can NEVER pass `canGrantParentTuple` with child `E2`. -/
theorem cannot_reparent_foreign_entity
    (store : Store) (actor : Subject) (E2 childKind parentId parentKind : String)
    (hNoSys : hasSystemManageEntities store actor = false)
    (hNoE2 : check store actor "manage_entities" { objType := "entity", objId := E2 } = false) :
    canGrantParentTuple store actor E2 childKind parentId parentKind = false := by
  simp [canGrantParentTuple, hNoSys, hNoE2]

/-- Single-entity admin isolation: an actor holding `manage_entities` ONLY on `E1`
    (and lacking `system#manage_entities`) cannot pass `canGrantParentTuple` for ANY
    `(childId, parentId)` pair, because distinct endpoints force at least one endpoint `≠ E1`. -/
theorem single_entity_admin_cannot_mint_parent
    (store : Store) (actor : Subject) (E1 : String)
    (hNoSys : hasSystemManageEntities store actor = false)
    (hOnlyE1 : ∀ e, e ≠ E1 → check store actor "manage_entities" { objType := "entity", objId := e } = false)
    (childId childKind parentId parentKind : String) :
    canGrantParentTuple store actor childId childKind parentId parentKind = false ∧
    stepGrantParentTuple store actor childId childKind parentId parentKind = none := by
  have hFalse : canGrantParentTuple store actor childId childKind parentId parentKind = false := by
    by_cases hc : childId = E1
    · subst hc
      by_cases hp : parentId = childId
      · subst hp; simp [canGrantParentTuple]
      · have hpFalse := hOnlyE1 parentId hp
        simp [canGrantParentTuple, hNoSys, hpFalse]
    · have hcFalse := hOnlyE1 childId hc
      simp [canGrantParentTuple, hNoSys, hcFalse]
  exact ⟨hFalse, by simp [stepGrantParentTuple, hFalse]⟩

/-- Universal non-escalation theorem (`no_unilateral_parent_escalation`):
    An actor holding `entity:E1#admin` (and not `system#manage_entities` and not
    `entity:E2#manage_entities`) can NEVER mint an `entity#parent` tuple via
    `stepGrantParentTuple` that flips `check(store, actor, r, entity:E2)` from `false`
    to `true` for any unrelated `E2 ≠ E1`. -/
theorem no_unilateral_parent_escalation
    (store store' : Store) (actor : Subject)
    (E1 E2 r childId childKind parentId parentKind : String)
    (_hNe : E2 ≠ E1)
    (hModel : store.model = Data.Harbour.harbourModel)
    (hSysTyped : ∀ t ∈ store.tuples,
      t.objType = "entity" ∧ t.rel = "system" →
      t.subjType = "system" ∧ t.subjId = store.systemId)
    (hNoSysManage : ¬ Derives Data.Harbour.harbourModel store.tuples
      "system" store.systemId "manage_entities" actor.subjType actor.subjId)
    (_hNoE2Manage : ¬ Derives Data.Harbour.harbourModel store.tuples
      "entity" E2 "manage_entities" actor.subjType actor.subjId)
    (hNotBefore : ¬ Derives Data.Harbour.harbourModel store.tuples
      "entity" E2 r actor.subjType actor.subjId)
    (hStep : stepGrantParentTuple store actor childId childKind parentId parentKind = some store') :
    check store actor r { objType := "entity", objId := E2 } = false ∧
    check store' actor r { objType := "entity", objId := E2 } = false := by
  have hBeforeFalse : check store actor r { objType := "entity", objId := E2 } = false := by
    apply check_eq_false_of_not_derives
    simpa [hModel] using hNotBefore
  have hNoSuper : ¬ Derives Data.Harbour.harbourModel store.tuples
      "system" store.systemId "superadmin" actor.subjType actor.subjId :=
    fun hSup => hNoSysManage (harbour_superadmin_implies_manage_entities _ _ _ _ hSup)
  have hSysFalse : hasSystemManageEntities store actor = false := by
    have h1 : check store actor "manage_entities" { objType := "system", objId := store.systemId } = false :=
      check_eq_false_of_not_derives _ _ _ _ (by simpa [hModel] using hNoSysManage)
    have h2 : check store actor "superadmin" { objType := "system", objId := store.systemId } = false :=
      check_eq_false_of_not_derives _ _ _ _ (by simpa [hModel] using hNoSuper)
    simp [hasSystemManageEntities, h1, h2]
  unfold stepGrantParentTuple at hStep
  cases hCan : canGrantParentTuple store actor childId childKind parentId parentKind with
  | false => simp [hCan] at hStep
  | true =>
    simp only [hCan, ↓reduceIte, Option.some.injEq] at hStep
    unfold canGrantParentTuple at hCan
    simp only [hSysFalse, Bool.false_or, Bool.and_eq_true] at hCan
    have hChildCheck : check store actor "manage_entities" { objType := "entity", objId := childId } = true :=
      hCan.1.2.1
    have hChildManage : Derives Data.Harbour.harbourModel store.tuples
        "entity" childId "manage_entities" actor.subjType actor.subjId := by
      simpa [hModel] using check_sound store actor "manage_entities" { objType := "entity", objId := childId } hChildCheck
    have hChildMod : Derives Data.Harbour.harbourModel store.tuples
        "entity" childId "moderator" actor.subjType actor.subjId :=
      harbour_manage_entities_implies_moderator store.tuples store.systemId childId
        actor.subjType actor.subjId hSysTyped hNoSysManage hChildManage
    have hNotAfter : ¬ Derives store'.model store'.tuples "entity" E2 r actor.subjType actor.subjId := by
      subst hStep
      simp only [Store.grant, hModel]
      intro hDerAfter
      exact hNotBefore
        (harbour_authorized_parent_grant_preserves_derives store.tuples childId parentId
          actor.subjType actor.subjId hChildMod hChildManage "entity" E2 r hDerAfter)
    exact ⟨hBeforeFalse, check_eq_false_of_not_derives store' actor r { objType := "entity", objId := E2 } hNotAfter⟩

end HarrhyFormal.Proofs.Zanzibar
