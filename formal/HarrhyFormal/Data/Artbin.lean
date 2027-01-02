import OrbitFormal.Types

/-!
# `ArtbinOrb` Data Definitions (4 Tables)
Game asset archive, folder organizer, tagging, and R2 media store (`artbin.harrhy.xyz`).
Auth and CLI sessions are owned by Hub (`auth.harrhy.xyz`); no local user/session tables.
-/

namespace HarrhyFormal.Data.Artbin

open OrbitFormal

def tableSpecs : List TableSpec :=
  [ { name := "artbin_folders"
      tsIdent := "artbinFolders"
      columns :=
        [ { name := "id", sqlType := .text }
        , { name := "name", sqlType := .text }
        , { name := "slug", sqlType := .text }
        , { name := "description", sqlType := .text, notNull := false }
        , { name := "preview_path", sqlType := .text, notNull := false }
        , { name := "parent_id", sqlType := .text, notNull := false }
        , { name := "owner_did", sqlType := .text, notNull := false }
        , { name := "file_count", sqlType := .integer }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["id"]
      uniqueCols := ["slug"]
      indexes :=
        [ { name := "idx_artbin_folders_parent_id", columns := ["parent_id"] }
        ] }
  , { name := "artbin_files"
      tsIdent := "artbinFiles"
      columns :=
        [ { name := "id", sqlType := .text }
        , { name := "path", sqlType := .text }
        , { name := "name", sqlType := .text }
        , { name := "ext", sqlType := .text, defaultVal := some "\"\"" }
        , { name := "mime_type", sqlType := .text }
        , { name := "size", sqlType := .integer }
        , { name := "kind", sqlType := .text }
        , { name := "width", sqlType := .integer, notNull := false }
        , { name := "height", sqlType := .integer, notNull := false }
        , { name := "has_preview", sqlType := .integer }
        , { name := "folder_id", sqlType := .text }
        , { name := "uploader_did", sqlType := .text, notNull := false }
        , { name := "source", sqlType := .text, notNull := false }
        , { name := "source_archive", sqlType := .text, notNull := false }
        , { name := "sha256", sqlType := .text, notNull := false }
        , { name := "status", sqlType := .text }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["id"]
      uniqueCols := ["path"]
      indexes :=
        [ { name := "idx_artbin_files_folder_status_name", columns := ["folder_id", "status", "name", "id"] }
        , { name := "idx_artbin_files_status_kind_created", columns := ["status", "kind", "created_at"] }
        , { name := "idx_artbin_files_status_created", columns := ["status", "created_at"] }
        , { name := "idx_artbin_files_status_dims_kind", columns := ["status", "width", "height", "kind"] }
        , { name := "idx_artbin_files_status_ext_created", columns := ["status", "ext", "created_at"] }
        , { name := "idx_artbin_files_status_size", columns := ["status", "size"] }
        , { name := "idx_artbin_files_status_sha256", columns := ["status", "sha256"] }
        , { name := "idx_artbin_files_status_source", columns := ["status", "source"] }
        ] }
  , { name := "artbin_tags"
      tsIdent := "artbinTags"
      columns :=
        [ { name := "id", sqlType := .text }
        , { name := "name", sqlType := .text }
        , { name := "slug", sqlType := .text }
        ]
      pk := ["id"]
      uniqueCols := ["name", "slug"] }
  , { name := "artbin_file_tags"
      tsIdent := "artbinFileTags"
      columns :=
        [ { name := "file_id", sqlType := .text }
        , { name := "tag_id", sqlType := .text }
        ]
      pk := ["file_id", "tag_id"]
      indexes :=
        [ { name := "idx_artbin_file_tags_tag_file", columns := ["tag_id", "file_id"] }
        ] }
  ]

def relations : List TableRelSpec :=
  [ { fromTable := "artbin_folders", fromCol := "parent_id", toTable := "artbin_folders", toCol := "id", label := "parent", onDelete := some "restrict" }
  , { fromTable := "artbin_files", fromCol := "folder_id", toTable := "artbin_folders", toCol := "id", label := "folder", onDelete := some "restrict" }
  , { fromTable := "artbin_file_tags", fromCol := "file_id", toTable := "artbin_files", toCol := "id", label := "file", onDelete := some "cascade" }
  , { fromTable := "artbin_file_tags", fromCol := "tag_id", toTable := "artbin_tags", toCol := "id", label := "tag", onDelete := some "cascade" }
  ]

end HarrhyFormal.Data.Artbin
