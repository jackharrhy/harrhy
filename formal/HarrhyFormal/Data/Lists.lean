import OrbitFormal.Types

/-!
# `ListsOrb` Data Definitions (5 Tables)
Unified mailing list Hub Orb (`lists.harrhy.xyz`) — single source of truth for
lists, subscribers, double opt-in subscriptions, campaigns, audit logs, and
Nightmail delivery across all Hub apps (Plow, Silicon Harbour, Garden, etc.).
-/

namespace HarrhyFormal.Data.Lists

open OrbitFormal

def tableSpecs : List TableSpec :=
  [ { name := "lists"
      tsIdent := "listsTable"
      columns :=
        [ { name := "list_id", sqlType := .text }
        , { name := "name", sqlType := .text }
        , { name := "description", sqlType := .text }
        , { name := "from_email", sqlType := .text }
        , { name := "from_name", sqlType := .text }
        , { name := "nightmail_list_id", sqlType := .text, notNull := false }
        , { name := "default_consent_source", sqlType := .text }
        , { name := "public_signup", sqlType := .integer }
        , { name := "created_at", sqlType := .integer }
        , { name := "updated_at", sqlType := .integer }
        ]
      pk := ["list_id"] }
  , { name := "list_subscribers"
      tsIdent := "listSubscribers"
      columns :=
        [ { name := "subscriber_id", sqlType := .text }
        , { name := "email", sqlType := .text }
        , { name := "display_name", sqlType := .text, notNull := false }
        , { name := "nightmail_contact_id", sqlType := .text, notNull := false }
        , { name := "created_at", sqlType := .integer }
        , { name := "updated_at", sqlType := .integer }
        ]
      pk := ["subscriber_id"]
      uniqueCols := ["email"] }
  , { name := "list_subscriptions"
      tsIdent := "listSubscriptions"
      columns :=
        [ { name := "subscription_id", sqlType := .text }
        , { name := "list_id", sqlType := .text }
        , { name := "subscriber_id", sqlType := .text }
        , { name := "state", sqlType := .text }
        , { name := "confirm_token", sqlType := .text, notNull := false }
        , { name := "unsubscribe_token", sqlType := .text }
        , { name := "consent_source", sqlType := .text }
        , { name := "note", sqlType := .text, notNull := false }
        , { name := "metadata_json", sqlType := .text, notNull := false }
        , { name := "confirmed_at", sqlType := .integer, notNull := false }
        , { name := "unsubscribed_at", sqlType := .integer, notNull := false }
        , { name := "created_at", sqlType := .integer }
        , { name := "updated_at", sqlType := .integer }
        ]
      pk := ["subscription_id"]
      uniqueCols := ["unsubscribe_token"]
      indexes :=
        [ { name := "idx_list_subscriptions_list", columns := ["list_id"] }
        , { name := "idx_list_subscriptions_subscriber", columns := ["subscriber_id"] }
        ] }
  , { name := "list_campaigns"
      tsIdent := "listCampaigns"
      columns :=
        [ { name := "campaign_id", sqlType := .text }
        , { name := "list_id", sqlType := .text }
        , { name := "subject", sqlType := .text }
        , { name := "body", sqlType := .text }
        , { name := "state", sqlType := .text }
        , { name := "consent_source", sqlType := .text, notNull := false }
        , { name := "nightmail_campaign_id", sqlType := .text, notNull := false }
        , { name := "recipient_count", sqlType := .integer, notNull := false }
        , { name := "last_error", sqlType := .text, notNull := false }
        , { name := "created_by", sqlType := .text }
        , { name := "sent_at", sqlType := .integer, notNull := false }
        , { name := "created_at", sqlType := .integer }
        , { name := "updated_at", sqlType := .integer }
        ]
      pk := ["campaign_id"]
      indexes :=
        [ { name := "idx_list_campaigns_list", columns := ["list_id"] }
        ] }
  , { name := "list_audit_log"
      tsIdent := "listAuditLog"
      appendOnly := true
      columns :=
        [ { name := "audit_id", sqlType := .text }
        , { name := "list_id", sqlType := .text, notNull := false }
        , { name := "actor_did", sqlType := .text }
        , { name := "action", sqlType := .text }
        , { name := "target_id", sqlType := .text, notNull := false }
        , { name := "detail_json", sqlType := .text, notNull := false }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["audit_id"] }
  ]

/-- Typed intra-Orb relationships for `ListsOrb`. -/
def relations : List TableRelSpec :=
  [ { fromTable := "list_subscriptions", fromCol := "list_id"
      toTable := "lists", toCol := "list_id"
      label := "subscribes_to_list", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  , { fromTable := "list_subscriptions", fromCol := "subscriber_id"
      toTable := "list_subscribers", toCol := "subscriber_id"
      label := "held_by_subscriber", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  , { fromTable := "list_campaigns", fromCol := "list_id"
      toTable := "lists", toCol := "list_id"
      label := "sent_to_list", cardinality := .oneToMany, enforcedFk := true, onDelete := some "cascade" }
  , { fromTable := "list_audit_log", fromCol := "list_id"
      toTable := "lists", toCol := "list_id"
      label := "audits_list", cardinality := .oneToMany, enforcedFk := false }
  ]

/-- Canonical Zanzibar ReBAC model for `ListsOrb` (`lists.harrhy.xyz`). -/
def listsModel : ModelSpec :=
  [ { objType := "system", rel := "admin", rewrite := .direct }
  , { objType := "system", rel := "superadmin"
      rewrite := .union [.direct, .computed "admin"] }
  , { objType := "system", rel := "manage_subscribers"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "system", rel := "send_campaigns"
      rewrite := .union [.direct, .computed "superadmin"] }
  , { objType := "list", rel := "manage_subscribers"
      rewrite := .union [.direct, .tupleToUserset "system" "manage_subscribers"] }
  , { objType := "list", rel := "send_campaigns"
      rewrite := .union [.direct, .tupleToUserset "system" "send_campaigns"] }
  ]

end HarrhyFormal.Data.Lists
