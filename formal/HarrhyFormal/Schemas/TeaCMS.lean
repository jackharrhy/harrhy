import HarrhyFormal.Core.DrizzleCodegen
import HarrhyFormal.Core.Zanzibar

/-!
# TeaCMS (`SiteOrb`) & Hub Plugins (`ContactFormOrb`, `GuestbookOrb`) Canonical Schemas & ReBAC Proofs
-/

namespace HarrhyFormal.Schemas.TeaCMS

open HarrhyFormal
open HarrhyFormal.Zanzibar

def sitePagesSpec : TableSpec :=
  { name := "site_pages"
    tsIdent := "sitePages"
    columns :=
      [ { name := "rkey", sqlType := .text }
      , { name := "path", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "subtitle", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "og_image", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "custom_layout", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "content", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "visibility", sqlType := .text, tsType := some "\"public\" | \"private\"", defaultVal := some "\"public\"" }
      , { name := "theme", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "created_at", sqlType := .text }
      , { name := "updated_at", sqlType := .integer }
      , { name := "published_uri", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "space_uri", sqlType := .text, defaultVal := some "\"\"" }
      ]
    pk := ["rkey"]
    indexes := [{ name := "idx_site_pages_path", columns := ["path"] }] }

def siteAssetsSpec : TableSpec :=
  { name := "site_assets"
    tsIdent := "siteAssets"
    columns :=
      [ { name := "name", sqlType := .text }
      , { name := "mime_type", sqlType := .text }
      , { name := "size_bytes", sqlType := .integer }
      , { name := "r2_key", sqlType := .text }
      , { name := "uploaded_at", sqlType := .text }
      ]
    pk := ["name"] }

def siteSettingsSpec : TableSpec :=
  { name := "site_settings"
    tsIdent := "siteSettings"
    columns :=
      [ { name := "key", sqlType := .text }
      , { name := "value", sqlType := .text }
      ]
    pk := ["key"] }

def siteMembersSpec : TableSpec :=
  { name := "site_members"
    tsIdent := "siteMembers"
    columns :=
      [ { name := "did", sqlType := .text }
      , { name := "handle", sqlType := .text }
      , { name := "role", sqlType := .text, tsType := some "OrbRole" }
      , { name := "joined_at", sqlType := .integer }
      ]
    pk := ["did"] }

def contactSubmissionsSpec : TableSpec :=
  { name := "contact_submissions"
    tsIdent := "contactSubmissions"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "email", sqlType := .text }
      , { name := "subject", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "message", sqlType := .text }
      , { name := "status", sqlType := .text, defaultVal := some "\"unread\"" }
      , { name := "created_at", sqlType := .text }
      ]
    pk := ["id"] }

def guestbookEntriesSpec : TableSpec :=
  { name := "guestbook_entries"
    tsIdent := "guestbookEntries"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "author", sqlType := .text }
      , { name := "website", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "message", sqlType := .text }
      , { name := "status", sqlType := .text, defaultVal := some "\"pending\"" }
      , { name := "created_at", sqlType := .text }
      ]
    pk := ["id"] }

def siteTableSpecs : List TableSpec :=
  [sitePagesSpec, siteAssetsSpec, siteSettingsSpec, siteMembersSpec]

def allTableSpecs : List TableSpec :=
  siteTableSpecs ++ [contactSubmissionsSpec, guestbookEntriesSpec]

def tables : List (RelSchema String) := allTableSpecs.map TableSpec.toRelSchema

theorem teacms_all_bcnf : tables.all isBCNF = true := by decide

theorem teacms_all_3nf : tables.all is3NF = true := by
  rw [List.all_eq_true]
  intro S hS
  exact bcnf_implies_3nf S ((List.all_eq_true.mp teacms_all_bcnf) S hS)

def emitSiteDrizzle : String :=
  emitDrizzleModule "TeaCMS" "siteSchema" siteTableSpecs
    (exportIndividual := true)
    (extraImports := ["import type { OrbRole } from \"@harrhy/orbit\";"])

def emitContactFormDrizzle : String :=
  emitDrizzleModule "TeaCMS" "contactFormSchema" [contactSubmissionsSpec] (exportIndividual := true)

def emitGuestbookDrizzle : String :=
  emitDrizzleModule "TeaCMS" "guestbookSchema" [guestbookEntriesSpec] (exportIndividual := true)

/-!
## TeaCMS Zanzibar ReBAC Model & Isolation Proofs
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
  , { objType := "folder", objId := "jack:/blog", rel := "editor", subjType := "did", subjId := "did:plc:carol" }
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

theorem teacms_cycle_safe :
    let cyclicTuples : List Tuple :=
      [ { objType := "folder", objId := "a", rel := "parent", subjType := "folder", subjId := "b" }
      , { objType := "folder", objId := "b", rel := "parent", subjType := "folder", subjId := "a" }
      ]
    check teacmsModel cyclicTuples "folder" "a" "editor" "did" "did:plc:nobody" = false := by
  decide

end HarrhyFormal.Schemas.TeaCMS
