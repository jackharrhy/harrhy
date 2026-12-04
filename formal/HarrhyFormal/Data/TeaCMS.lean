import HarrhyFormal.Data.Types

/-!
# TeaCMS (`SiteOrb`) & Hub Plugin (`ContactFormOrb`, `GuestbookOrb`) Data Definitions
-/

namespace HarrhyFormal.Data.TeaCMS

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

def relations : List TableRelSpec :=
  [ { fromTable := "site_pages", fromCol := "og_image"
      toTable := "site_assets", toCol := "name"
      label := "embeds_media_asset", cardinality := .manyToMany, enforcedFk := false }
  ]

/-- Canonical TeaCMS ReBAC model (emitted directly to `packages/orbit/src/rebac-models.gen.ts`). -/
def teacmsModel : ModelSpec :=
  [ { objType := "system", rel := "superadmin", rewrite := .direct }
  , { objType := "site", rel := "owner"
      rewrite := .union [.direct, .tupleToUserset "system" "superadmin"] }
  , { objType := "site", rel := "editor"
      rewrite := .union [.direct, .computed "owner"] }
  , { objType := "folder", rel := "editor"
      rewrite := .union [.direct, .tupleToUserset "parent" "editor", .tupleToUserset "site" "editor"] }
  , { objType := "plugin", rel := "viewer"
      rewrite := .union [.direct, .tupleToUserset "site" "owner"] }
  ]

end HarrhyFormal.Data.TeaCMS
