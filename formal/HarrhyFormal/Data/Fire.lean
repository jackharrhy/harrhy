import OrbitFormal.Types

/-!
# `FireOrb` Data Definitions (5 Tables)
The hub's own small firewall: IP blocklist feeds (Spamhaus DROP, FireHOL
level1), tripwire bans for scanners probing paths no hub site serves, an
operator allow list, per-layer modes, and daily hit counters. The worker never
asks the DO per request: it caches the compiled table in memory.
-/

namespace HarrhyFormal.Data.Fire

open OrbitFormal

def tableSpecs : List TableSpec :=
  [ { name := "fire_settings"
      tsIdent := "fireSettings"
      columns :=
        [ { name := "key", sqlType := .text }
        , { name := "value", sqlType := .text }
        , { name := "updated_at", sqlType := .integer }
        ]
      pk := ["key"] }
  , { name := "fire_feeds"
      tsIdent := "fireFeeds"
      columns :=
        [ { name := "feed_id", sqlType := .text }
        , { name := "cidrs", sqlType := .text }
        , { name := "entries", sqlType := .integer }
        , { name := "fetched_at", sqlType := .integer, notNull := false }
        , { name := "ok_at", sqlType := .integer, notNull := false }
        , { name := "error", sqlType := .text, notNull := false }
        ]
      pk := ["feed_id"] }
  , { name := "fire_bans"
      tsIdent := "fireBans"
      columns :=
        [ { name := "ip_key", sqlType := .text }
        , { name := "ip", sqlType := .text }
        , { name := "reason", sqlType := .text }
        , { name := "path", sqlType := .text, notNull := false }
        , { name := "user_agent", sqlType := .text, notNull := false }
        , { name := "hits", sqlType := .integer }
        , { name := "created_at", sqlType := .integer }
        , { name := "expires_at", sqlType := .integer }
        ]
      pk := ["ip_key"] }
  , { name := "fire_allow"
      tsIdent := "fireAllow"
      columns :=
        [ { name := "cidr", sqlType := .text }
        , { name := "note", sqlType := .text, notNull := false }
        , { name := "created_at", sqlType := .integer }
        ]
      pk := ["cidr"] }
  , { name := "fire_hits"
      tsIdent := "fireHits"
      columns :=
        [ { name := "day", sqlType := .text }
        , { name := "rule", sqlType := .text }
        , { name := "action", sqlType := .text }
        , { name := "count", sqlType := .integer }
        ]
      pk := ["day", "rule", "action"] }
  ]

def relations : List TableRelSpec := []

end HarrhyFormal.Data.Fire
