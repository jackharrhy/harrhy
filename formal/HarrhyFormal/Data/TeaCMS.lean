import OrbitFormal.Types

/-!
# TeaCMS (`SiteOrb`) & Hub Plugin (`ContactFormOrb`, `GuestbookOrb`) Data Definitions
-/

namespace HarrhyFormal.Data.TeaCMS

open OrbitFormal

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
      , { name := "visibility", sqlType := .text, defaultVal := some "\"public\"", enumValues := ["public", "private"] }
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
      , { name := "role", sqlType := .text, enumValues := ["viewer", "editor", "owner"] }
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

def refBoardsSpec : TableSpec :=
  { name := "ref_boards"
    tsIdent := "refBoards"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "created_at", sqlType := .integer }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["id"] }

def refNodesSpec : TableSpec :=
  { name := "ref_nodes"
    tsIdent := "refNodes"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "board_id", sqlType := .text }
      , { name := "type", sqlType := .text, enumValues := ["text", "file", "link", "group"] }
      , { name := "x", sqlType := .integer }
      , { name := "y", sqlType := .integer }
      , { name := "width", sqlType := .integer }
      , { name := "height", sqlType := .integer }
      , { name := "z_index", sqlType := .integer, defaultVal := some "0" }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "text", sqlType := .text, notNull := false }
      , { name := "file", sqlType := .text, notNull := false }
      , { name := "subpath", sqlType := .text, notNull := false }
      , { name := "url", sqlType := .text, notNull := false }
      , { name := "label", sqlType := .text, notNull := false }
      , { name := "background", sqlType := .text, notNull := false }
      , { name := "background_style", sqlType := .text, notNull := false }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [{ name := "idx_ref_nodes_board", columns := ["board_id", "z_index"] }] }

def refEdgesSpec : TableSpec :=
  { name := "ref_edges"
    tsIdent := "refEdges"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "board_id", sqlType := .text }
      , { name := "from_node", sqlType := .text }
      , { name := "from_side", sqlType := .text, notNull := false }
      , { name := "from_end", sqlType := .text, notNull := false }
      , { name := "to_node", sqlType := .text }
      , { name := "to_side", sqlType := .text, notNull := false }
      , { name := "to_end", sqlType := .text, notNull := false }
      , { name := "color", sqlType := .text, notNull := false }
      , { name := "label", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_ref_edges_board", columns := ["board_id"] }
      , { name := "idx_ref_edges_from_node", columns := ["from_node"] }
      , { name := "idx_ref_edges_to_node", columns := ["to_node"] }
      ] }

def refLinkPreviewsSpec : TableSpec :=
  { name := "ref_link_previews"
    tsIdent := "refLinkPreviews"
    columns :=
      [ { name := "url", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "description", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "image_url", sqlType := .text, notNull := false }
      , { name := "video_url", sqlType := .text, notNull := false }
      , { name := "site_name", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "fetched_at", sqlType := .integer }
      ]
    pk := ["url"] }

def refTableSpecs : List TableSpec :=
  [refBoardsSpec, refNodesSpec, refEdgesSpec, refLinkPreviewsSpec]

def slideDecksSpec : TableSpec :=
  { name := "slide_decks"
    tsIdent := "slideDecks"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "slug", sqlType := .text }
      , { name := "title", sqlType := .text }
      , { name := "draft_json", sqlType := .text }
      , { name := "published_json", sqlType := .text }
      , { name := "draft_revision", sqlType := .integer, defaultVal := some "1" }
      , { name := "published_revision", sqlType := .integer, defaultVal := some "1" }
      , { name := "current_slide_id", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "alternate_mode", sqlType := .integer, defaultVal := some "0" }
      , { name := "created_at", sqlType := .integer }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["id"]
    uniqueCols := ["slug"] }

def slidesTableSpecs : List TableSpec := [slideDecksSpec]

def letterIssuesSpec : TableSpec :=
  { name := "letter_issues"
    tsIdent := "letterIssues"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "title", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "response", sqlType := .text, defaultVal := some "\"\"" }
      , { name := "state", sqlType := .text, defaultVal := some "\"draft\"", enumValues := ["draft", "published"] }
      , { name := "created_at", sqlType := .integer }
      , { name := "updated_at", sqlType := .integer }
      , { name := "published_at", sqlType := .integer, notNull := false }
      ]
    pk := ["id"] }

def letterSubmissionsSpec : TableSpec :=
  { name := "letter_submissions"
    tsIdent := "letterSubmissions"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "author", sqlType := .text }
      , { name := "email", sqlType := .text, notNull := false }
      , { name := "body", sqlType := .text }
      , { name := "font_key", sqlType := .text, defaultVal := some "\"handwritten\"", enumValues := ["handwritten", "book", "plain"] }
      , { name := "can_publish", sqlType := .integer, defaultVal := some "1" }
      , { name := "state", sqlType := .text, defaultVal := some "\"inbox\"", enumValues := ["inbox", "draft", "published", "archived"] }
      , { name := "issue_id", sqlType := .text, notNull := false }
      , { name := "created_at", sqlType := .integer }
      ]
    pk := ["id"]
    indexes :=
      [ { name := "idx_letter_submissions_state", columns := ["state", "created_at"] }
      , { name := "idx_letter_submissions_issue", columns := ["issue_id"] }
      ] }

def letterSettingsSpec : TableSpec :=
  { name := "letter_settings"
    tsIdent := "letterSettings"
    columns :=
      [ { name := "id", sqlType := .text }
      , { name := "is_enabled", sqlType := .integer, defaultVal := some "0" }
      , { name := "updated_at", sqlType := .integer }
      ]
    pk := ["id"] }

def lettersTableSpecs : List TableSpec :=
  [letterIssuesSpec, letterSubmissionsSpec, letterSettingsSpec]

def lettersRelations : List TableRelSpec :=
  [ { fromTable := "letter_submissions", fromCol := "issue_id"
      toTable := "letter_issues", toCol := "id"
      label := "published_in", enforcedFk := false }
  ]

def siteTableSpecs : List TableSpec :=
  [sitePagesSpec, siteAssetsSpec, siteSettingsSpec, siteMembersSpec]

def allTableSpecs : List TableSpec :=
  siteTableSpecs ++ [contactSubmissionsSpec, guestbookEntriesSpec] ++ refTableSpecs ++ slidesTableSpecs ++ lettersTableSpecs

def siteRelations : List TableRelSpec :=
  [ { fromTable := "site_pages", fromCol := "og_image"
      toTable := "site_assets", toCol := "name"
      label := "embeds_media_asset", cardinality := .manyToMany, enforcedFk := false }
  ]

def refRelations : List TableRelSpec :=
  [ { fromTable := "ref_nodes", fromCol := "board_id"
      toTable := "ref_boards", toCol := "id"
      label := "on_board", onDelete := some "cascade" }
  , { fromTable := "ref_edges", fromCol := "board_id"
      toTable := "ref_boards", toCol := "id"
      label := "on_board", onDelete := some "cascade" }
  , { fromTable := "ref_edges", fromCol := "from_node"
      toTable := "ref_nodes", toCol := "id"
      label := "from", onDelete := some "cascade" }
  , { fromTable := "ref_edges", fromCol := "to_node"
      toTable := "ref_nodes", toCol := "id"
      label := "to", onDelete := some "cascade" }
  ]

def relations : List TableRelSpec := siteRelations ++ refRelations ++ lettersRelations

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
