# `formal/harbour` — Lean 4 + Mathlib Schema & RBAC Proofs

Machine-checked formalization of the Silicon Harbour (`HarbourOrb`) relational database schema and partner authorization model using **Lean 4.36.0** (pinned in [`mise.toml`](../../mise.toml)) and **Mathlib**.

## What is proved

- **[`HarbourFormal/NormalForm.lean`](HarbourFormal/NormalForm.lean)** — Functional dependencies, Armstrong's axioms (`FDImplies`), executable attribute closure (`closure`) with soundness proofs (`subset_closure`, `closure_sound`, `fdImplies_of_subset_closure`), superkeys, candidate keys, 3NF, BCNF, `bcnf_implies_3nf`, Heath's lossless-join check, and foreign-key superkey integrity.
- **[`HarbourFormal/Harbour.lean`](HarbourFormal/Harbour.lean)** — All 15 normalized `HarbourOrb` tables and 18 foreign keys:
  - `harbour_all_bcnf` & `harbour_all_3nf`: every table satisfies BCNF (and 3NF).
  - `harbour_all_fks_valid`: every foreign key targets a superkey.
  - `legacy_jobs_violates_bcnf` & `legacy_jobs_decomposition_is_lossless`: counterexample proving why the legacy denormalized `jobs` table (`org_name`, `legacy_org_is_technl`) fails BCNF and that decomposing it is lossless.
- **[`HarbourFormal/RBAC.lean`](HarbourFormal/RBAC.lean)** — Cedar-style partner authorization proofs:
  - `anon_cannot_mutate`
  - `partner_job_isolation`: a `partner:<org>` principal can only moderate jobs for organizations actively affiliated with that partner.
  - `partner_policy_isolation` & `partner_affiliation_isolation`: partners can only mutate their own flood-lever policy and affiliations.

## Usage

On a fresh checkout, fetch prebuilt Mathlib `.olean`s once, then build & run:

```bash
cd formal/harbour
mise exec -- lake exe cache get
mise run formal
```

Not run in GitHub CI by default — intended as a fast local verification gate (~2s incremental builds once Mathlib cache is fetched).
