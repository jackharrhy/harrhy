import OrbitFormal.Types

/-!
# `FourmOrb` Data Definitions (13 Tables, 18 Enforced Intra-Orb FKs)
First-class community Hub Orb (`4orm.harrhy.xyz`) authenticated via ATProto DIDs (`auth.harrhy.xyz`).
-/

namespace HarrhyFormal.Data.Fourm

open OrbitFormal

def tableSpecs : List TableSpec :=
  [ { name := "fourm_site_settings"
      tsIdent := "fourmSiteSettings"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "banner_enabled", sqlType := .integer }
        , { name := "banner_html", sqlType := .text }
        , { name := "banner_css", sqlType := .text }
        ]
      pk := ["id"] }
  , { name := "fourm_users"
      tsIdent := "fourmUsers"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "did", sqlType := .text, notNull := false }
        , { name := "username", sqlType := .text }
        , { name := "display_name", sqlType := .text }
        , { name := "content", sqlType := .text }
        , { name := "content_format", sqlType := .text }
        , { name := "avatar_media_id", sqlType := .integer, notNull := false }
        , { name := "custom_css", sqlType := .text }
        , { name := "custom_html", sqlType := .text }
        , { name := "layout", sqlType := .text }
        , { name := "guestbook_css", sqlType := .text }
        , { name := "guestbook_html", sqlType := .text }
        , { name := "counter_css", sqlType := .text }
        , { name := "counter_html", sqlType := .text }
        , { name := "in_webring", sqlType := .integer }
        , { name := "status_emoji", sqlType := .text }
        , { name := "status_text", sqlType := .text }
        , { name := "status_updated_at", sqlType := .text, notNull := false }
        , { name := "status_css", sqlType := .text }
        , { name := "status_html", sqlType := .text }
        , { name := "player_css", sqlType := .text }
        , { name := "player_html", sqlType := .text }
        , { name := "forum_signature", sqlType := .text }
        , { name := "is_admin", sqlType := .integer }
        , { name := "has_accepted_trust", sqlType := .integer }
        , { name := "notifications_enabled", sqlType := .integer }
        , { name := "watch_all_threads", sqlType := .integer }
        , { name := "is_disabled", sqlType := .integer }
        , { name := "invited_by_user_id", sqlType := .integer, notNull := false }
        , { name := "invite_id", sqlType := .integer, notNull := false }
        , { name := "created_at", sqlType := .text }
        , { name := "updated_at", sqlType := .text }
        ]
      pk := ["id"]
      uniqueCols := ["username"]
      indexes :=
        [ { name := "idx_fourm_users_avatar_media", columns := ["avatar_media_id"] }
        , { name := "idx_fourm_users_invited_by", columns := ["invited_by_user_id"] }
        , { name := "idx_fourm_users_invite", columns := ["invite_id"] }
        ] }
  , { name := "fourm_invites"
      tsIdent := "fourmInvites"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "code", sqlType := .text }
        , { name := "created_by_user_id", sqlType := .integer }
        , { name := "used_by_user_id", sqlType := .integer, notNull := false }
        , { name := "max_uses", sqlType := .integer }
        , { name := "uses_count", sqlType := .integer }
        , { name := "expires_at", sqlType := .text, notNull := false }
        , { name := "disabled", sqlType := .integer }
        , { name := "created_at", sqlType := .text }
        , { name := "used_at", sqlType := .text, notNull := false }
        ]
      pk := ["id"]
      uniqueCols := ["code"]
      indexes :=
        [ { name := "idx_fourm_invites_created_by", columns := ["created_by_user_id"] }
        , { name := "idx_fourm_invites_used_by", columns := ["used_by_user_id"] }
        ] }
  , { name := "fourm_media"
      tsIdent := "fourmMedia"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "user_id", sqlType := .integer }
        , { name := "storage_path", sqlType := .text }
        , { name := "mime_type", sqlType := .text }
        , { name := "width", sqlType := .integer, notNull := false }
        , { name := "height", sqlType := .integer, notNull := false }
        , { name := "size_bytes", sqlType := .integer }
        , { name := "alt_text", sqlType := .text }
        , { name := "created_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes := [{ name := "idx_fourm_media_user", columns := ["user_id"] }] }
  , { name := "fourm_pages"
      tsIdent := "fourmPages"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "user_id", sqlType := .integer }
        , { name := "slug", sqlType := .text }
        , { name := "title", sqlType := .text }
        , { name := "content", sqlType := .text }
        , { name := "content_format", sqlType := .text }
        , { name := "layout", sqlType := .text }
        , { name := "is_public", sqlType := .integer }
        , { name := "created_at", sqlType := .text }
        , { name := "updated_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes := [{ name := "idx_fourm_pages_user", columns := ["user_id"] }] }
  , { name := "fourm_profile_cards"
      tsIdent := "fourmProfileCards"
      columns :=
        [ { name := "user_id", sqlType := .integer }
        , { name := "headline", sqlType := .text }
        , { name := "content", sqlType := .text }
        , { name := "content_format", sqlType := .text }
        , { name := "accent_color", sqlType := .text }
        , { name := "border_style", sqlType := .text }
        , { name := "card_css", sqlType := .text }
        , { name := "updated_at", sqlType := .text }
        ]
      pk := ["user_id"] }
  , { name := "fourm_visitor_counters"
      tsIdent := "fourmVisitorCounters"
      columns :=
        [ { name := "user_id", sqlType := .integer }
        , { name := "total_views", sqlType := .integer }
        , { name := "updated_at", sqlType := .text }
        ]
      pk := ["user_id"] }
  , { name := "fourm_guestbook_entries"
      tsIdent := "fourmGuestbookEntries"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "user_id", sqlType := .integer }
        , { name := "author_id", sqlType := .integer }
        , { name := "message", sqlType := .text }
        , { name := "created_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes :=
        [ { name := "idx_fourm_guestbook_user", columns := ["user_id"] }
        , { name := "idx_fourm_guestbook_author", columns := ["author_id"] }
        ] }
  , { name := "fourm_playlist_items"
      tsIdent := "fourmPlaylistItems"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "user_id", sqlType := .integer }
        , { name := "media_id", sqlType := .integer }
        , { name := "position", sqlType := .integer }
        , { name := "title", sqlType := .text, notNull := false }
        ]
      pk := ["id"]
      indexes :=
        [ { name := "idx_fourm_playlist_user", columns := ["user_id"] }
        , { name := "idx_fourm_playlist_media", columns := ["media_id"] }
        ] }
  , { name := "fourm_forum_threads"
      tsIdent := "fourmForumThreads"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "author_id", sqlType := .integer }
        , { name := "title", sqlType := .text }
        , { name := "custom_css", sqlType := .text }
        , { name := "custom_html", sqlType := .text }
        , { name := "is_pinned", sqlType := .integer }
        , { name := "is_locked", sqlType := .integer }
        , { name := "reply_count", sqlType := .integer }
        , { name := "last_reply_at", sqlType := .text, notNull := false }
        , { name := "last_reply_by_id", sqlType := .integer, notNull := false }
        , { name := "created_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes :=
        [ { name := "idx_fourm_threads_author", columns := ["author_id"] }
        , { name := "idx_fourm_threads_last_reply_by", columns := ["last_reply_by_id"] }
        ] }
  , { name := "fourm_forum_posts"
      tsIdent := "fourmForumPosts"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "thread_id", sqlType := .integer }
        , { name := "author_id", sqlType := .integer }
        , { name := "content", sqlType := .text }
        , { name := "content_format", sqlType := .text }
        , { name := "quoted_post_id", sqlType := .integer, notNull := false }
        , { name := "quoted_content", sqlType := .text, notNull := false }
        , { name := "quoted_content_format", sqlType := .text, notNull := false }
        , { name := "quoted_author", sqlType := .text, notNull := false }
        , { name := "is_edited", sqlType := .integer }
        , { name := "created_at", sqlType := .text }
        , { name := "updated_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes :=
        [ { name := "idx_fourm_posts_thread", columns := ["thread_id"] }
        , { name := "idx_fourm_posts_author", columns := ["author_id"] }
        ] }
  , { name := "fourm_thread_watchers"
      tsIdent := "fourmThreadWatchers"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "user_id", sqlType := .integer }
        , { name := "thread_id", sqlType := .integer }
        , { name := "created_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes :=
        [ { name := "idx_fourm_watchers_user", columns := ["user_id"] }
        , { name := "idx_fourm_watchers_thread", columns := ["thread_id"] }
        ] }
  , { name := "fourm_chat_messages"
      tsIdent := "fourmChatMessages"
      columns :=
        [ { name := "id", sqlType := .integer }
        , { name := "author_id", sqlType := .integer }
        , { name := "message", sqlType := .text }
        , { name := "created_at", sqlType := .text }
        ]
      pk := ["id"]
      indexes := [{ name := "idx_fourm_chat_author", columns := ["author_id"] }] }
  ]

def relations : List TableRelSpec :=
  [ { fromTable := "fourm_users", fromCol := "avatar_media_id", toTable := "fourm_media", toCol := "id", label := "avatar", onDelete := some "set null" }
  , { fromTable := "fourm_users", fromCol := "invited_by_user_id", toTable := "fourm_users", toCol := "id", label := "invited_by", onDelete := some "set null" }
  , { fromTable := "fourm_users", fromCol := "invite_id", toTable := "fourm_invites", toCol := "id", label := "invite", onDelete := some "set null" }
  , { fromTable := "fourm_invites", fromCol := "created_by_user_id", toTable := "fourm_users", toCol := "id", label := "created_by", onDelete := some "cascade" }
  , { fromTable := "fourm_invites", fromCol := "used_by_user_id", toTable := "fourm_users", toCol := "id", label := "used_by", onDelete := some "set null" }
  , { fromTable := "fourm_media", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "owner", onDelete := some "cascade" }
  , { fromTable := "fourm_pages", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "owner", onDelete := some "cascade" }
  , { fromTable := "fourm_profile_cards", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "card_of", onDelete := some "cascade" }
  , { fromTable := "fourm_visitor_counters", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "counter_of", onDelete := some "cascade" }
  , { fromTable := "fourm_guestbook_entries", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "target", onDelete := some "cascade" }
  , { fromTable := "fourm_guestbook_entries", fromCol := "author_id", toTable := "fourm_users", toCol := "id", label := "author", onDelete := some "cascade" }
  , { fromTable := "fourm_playlist_items", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "owner", onDelete := some "cascade" }
  , { fromTable := "fourm_playlist_items", fromCol := "media_id", toTable := "fourm_media", toCol := "id", label := "track", onDelete := some "cascade" }
  , { fromTable := "fourm_forum_threads", fromCol := "author_id", toTable := "fourm_users", toCol := "id", label := "author", onDelete := some "cascade" }
  , { fromTable := "fourm_forum_threads", fromCol := "last_reply_by_id", toTable := "fourm_users", toCol := "id", label := "last_replier", onDelete := some "set null" }
  , { fromTable := "fourm_forum_posts", fromCol := "thread_id", toTable := "fourm_forum_threads", toCol := "id", label := "in_thread", onDelete := some "cascade" }
  , { fromTable := "fourm_forum_posts", fromCol := "author_id", toTable := "fourm_users", toCol := "id", label := "author", onDelete := some "cascade" }
  , { fromTable := "fourm_thread_watchers", fromCol := "user_id", toTable := "fourm_users", toCol := "id", label := "watcher", onDelete := some "cascade" }
  , { fromTable := "fourm_thread_watchers", fromCol := "thread_id", toTable := "fourm_forum_threads", toCol := "id", label := "watches", onDelete := some "cascade" }
  , { fromTable := "fourm_chat_messages", fromCol := "author_id", toTable := "fourm_users", toCol := "id", label := "author", onDelete := some "cascade" }
  ]

end HarrhyFormal.Data.Fourm
