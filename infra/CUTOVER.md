# Canonical Cutover & Readiness Checklist (`mug` → `bowring` + `harrhy`)

Single source of truth tracking every app, UI/admin sign-off, domain, backup, migration, and infra step required before flipping live DNS from **`mug`** (DigitalOcean, `142.93.144.29`) to **`bowring`** (OVH, `51.222.138.167`) and destroying `mug`.

---

## 1. App Readiness & Stamp of Approval (`~/repos/personal/harrhy`)

Every surface must pass **functionality**, **UI/admin polish**, and **Jack's explicit stamp of approval** before cutover.

### A. Core Hub (`@harrhy/hub` on `workerd` `:4200`)

| App / Surface                                | Target Domain(s)                                    | Current Code Status                                                                                                                                            | Needs Before Stamp                                                                                                     | Stamp |
| -------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----- |
| **Personal Site / Garden + 8mb**             | `harrhy.xyz` (`jackharrhy.dev/com` → 301)           | Landed in Hub                                                                                                                                                  | Review live content, vault sync/publishing flow, 8mb routes, and `/bar` + `/urandom` fate                              | [ ]   |
| **Where the Plow**                           | `plow.harrhy.xyz` (`plow.jackharrhy.dev` → 301)     | Merged to `main` (`#466`, `#468`)                                                                                                                              | Merge `plow-manage-login-changelog` branch, verify live feeds + cameras + `PLOW_BUCKET` R2                             | [ ]   |
| **Silicon Harbour × TechNL**                 | `siliconharbour.dev`                                | Live on `bowring` (179 companies, 361 people, 15 groups, 4 education, 99 technologies, 92 jobs, 300 events, 62 news, 46 ATS import sources, 535/535 R2 images) | Live on `bowring`                                                                                                      | [x]   |
| **Andrew Gosse Site**                        | `andrewgossecomposer.com`, `andrew.harrhy.xyz`      | Live on `bowring` (22 pages + chrome + 74/74 media assets + 17 YouTube embeds verified)                                                                        | `andrewgossecomposer.com` DNS flipped to `bowring`                                                                     | [x]   |
| **Luke Site**                                | `luke.harrhy.xyz` (`luke.jackharrhy.dev` → 301)     | Live on `bowring` (7 pages + chrome + 3/3 media assets + 3 YouTube + 3 SoundCloud embeds verified)                                                             | Live on `bowring`                                                                                                      | [x]   |
| **TeaCMS Operator**                          | `teacms.harrhy.xyz` (`teacms.jackharrhy.dev` → 301) | Landed in Hub                                                                                                                                                  | Review multi-site admin UX and backup/export flow                                                                      | [ ]   |
| **Ref (JSON Canvas 1.0)**                    | Hub / TeaCMS plugin (`ref.harrhy.xyz`)              | 4 boards (86 nodes, 66 link previews, 76 R2 blobs) imported into `teacms.harrhy.xyz/jack/plugins/ref/boards`                                                   | Eyeball imported boards in TeaCMS, then switch `ref.harrhy.xyz` off `newport` & retire `ref-celld`                     | [ ]   |
| **Auth / Spaces**                            | `auth.harrhy.xyz`                                   | Hub `AUTH_STORE` + native `pds.harrhy.xyz` (62/62 ZITADEL users migrated)                                                                                      | `4orm.harrhy.xyz` migrated to `FourmOrb` + `auth.harrhy.xyz`; ZITADEL only remains for `rotund.org` & `*arr` admin UIs | [x]   |
| **4orm Community**                           | `4orm.harrhy.xyz`                                   | Lean-verified `FourmOrb` + `FOURM_BUCKET` R2 inside `@harrhy/hub`                                                                                              | Live on `bowring` with full UI/CSS/widget parity (62 members, 21 pages, 22 threads, 131 posts, 91 chat, 147 uploads)   | [x]   |
| **Home-Cooked RSS** _(optional for cutover)_ | `harrhy.xyz` (Hub plugin/route)                     | Not built yet                                                                                                                                                  | Build in Hub if retiring `miniflux` before cutover (otherwise keep `miniflux` proxied to `newport` temporarily)        | [ ]   |

### B. Telemetry (`@harrhy/infra` on `workerd` `:4220`)

- [ ] Review `infra.harrhy.xyz` UI, OTLP ingestion from Hub, and retention/budget limits
- [ ] Confirm `beszel.jackharrhy.dev` can be fully retired (no alert gaps)
- [ ] **Stamp of approval:** `@harrhy/infra` ready for prod

---

## 2. Domains & DNS Audit (`dns/zones/` — 14 Zones)

Verify every zone file before switching A/AAAA records to `bowring` (`51.222.138.167` / `2607:5300:205:200::c7e2`):

- [x] **`harrhy.xyz`** — Primary canonical zone (`@`, `plow`, `teacms`, `telemetry`, `auth`, `andrew`, `luke`, `ui`, plus proxied `4orm`, `artbin`, `ref`, `footbag`, and 301s for `jack.*`) _(Wave 1 flipped to `bowring` + Fastmail & Nightmail DNS live)_
- [x] **`jackharrhy.dev`** — 301 redirect apex + `plow`, `teacms`, `andrew`, `luke` → `harrhy.xyz`; keep `/bar`, `/urandom`, `8ball`, `cado`, `adam-eats`, `executor`, `md`, `miniflux`, `lil-slug-crew`, `lore` proxied to `newport` until absorbed/retired; retire `beszel`, `lists`, `auth` _(Wave 1 flipped to `bowring`)_
- [x] **`jackharrhy.com`** — 301 redirect web → `harrhy.xyz` (**do NOT touch Fastmail MX / SPF / DKIM / DMARC records!**) _(Wave 1 flipped to `bowring`)_
- [x] **`siliconharbour.dev`** — Pointed to `bowring` (Hub `HarbourOrb`); email/Nightmail MX/SPF/DKIM/DMARC records preserved
- [x] **`andrewgossecomposer.com`** — Point `@` + `www` to `bowring` (Hub TeaCMS); preserves `google-site-verification` TXT _(flipped to `bowring`)_
- [x] **`rotund.org`** — Retire media subdomains (`jellyfin`, `seerr`, `sonarr`, `radarr`, `prowlarr`, `qbittorrent`, `cleanuparr`, `slskd`, `music`); keep `@` proxied to `newport` until absorbed _(Wave 3 flipped to `bowring`, `jellyfin`/`slskd` deleted)_
- [x] **Kept `newport`-proxied domains** _(Wave 3 flipped `mug` → `bowring`, Caddy proxies over Tailscale)_:
  - [x] `stackcoin.world` _(future migration target)_
  - [x] `burger.beauty` (`big.burger.beauty`)
  - [x] `notsca.red`
  - [x] `steve-letter-writ.ing` _(cut over to Hub TeaCMS `steve` site + `letters` plugin)_
  - [x] `stickertrade.ca` _(future Hub absorption)_
- [ ] **Other zones to verify** (check if still pointing at `mug`, `newport`, or external):
  - [ ] `cheesetown.rocks`
  - [x] `compscibois.com` _(Wave 3 flipped to `bowring`)_
  - [ ] `tracks.lat`

---

## 3. Data Migration & Backup Strategy (Nothing Lost Off `mug`!)

### A. Stateful Volumes Currently on `mug` (Account for Every One Before Destroying `mug`)

| Volume / Path on `mug`                                                                                                                                        |           Size | Migration / Archive Decision                                                                                                                       | Done |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------: | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `volumes/siliconharbour`                                                                                                                                      |          65 MB | Migrated into `HarbourOrb` + `MEDIA_BUCKET` R2 (535/535 images) on `bowring`                                                                       | [x]  |
| `volumes/teacms` + `volumes/teacms_backups`                                                                                                                   | 17 MB + 114 MB | Migrated Andrew (22 pages + 74 assets) & Luke (7 pages + 3 assets) into Hub `SiteOrb` + R2; archive old backups to `stash` before destroying `mug` | [x]  |
| `volumes/andrewsite_strapi_uploads` + `andrewsite_tea_data`                                                                                                   |  30 MB + 16 MB | Media migrated to `ANDREW_MEDIA_BUCKET` R2 (74/74 assets live on `bowring`); archive raw copy to `stash` before destroying `mug`                   | [x]  |
| `volumes/garden-content`                                                                                                                                      |         1.5 MB | All 124 public Garden pages + 241 assets live on `harrhy.xyz`                                                                                      | [x]  |
| `volumes/plow`                                                                                                                                                |         3.0 GB | Archived to `/mnt/stash/newport/mug-archive/2026-12-24/`                                                                                           | [x]  |
| `volumes/radio_celld_tea`                                                                                                                                     |         4.4 GB | Retired — archived to `/mnt/stash/newport/mug-archive/2026-12-24/`                                                                                 | [x]  |
| `~/backups` + `volumes/lists_tea_backups` + misc old volumes (`burger_radio_assets`, `sluggers_super_draft`, `stackcoin`, `stickertrade`, `dunce_data`, etc.) |        ~200 MB | Archived 8.2 GB (`backups/` + `volumes/`) to `/mnt/stash/newport/mug-archive/2026-12-24/`                                                          | [x]  |

### B. Ongoing Backups on `bowring` (New Canonical Backup Plan)

- [x] **DO SQLite state (`/var/lib/harrhy/hub` + `/var/lib/harrhy/telemetry` + `/var/lib/pds` + `/etc/harrhy` + `/etc/pds`):** Daily `bowring-backup.timer` (`04:15 UTC`) on `newport` pulling 14-day hardlinked rsync snapshots over Tailscale to `/mnt/stash/newport/bowring-backups/` (verified `465M` initial snapshot)
- [ ] **R2 media buckets (`harrhy-media`, `harrhy-media-andrew`, `harrhy-media-luke`, `harrhy-plow`):** Verify periodic mirror or versioning strategy for critical site media (Silicon Harbour, Andrew, Luke)
- [ ] **Secrets backup:** Confirm `/etc/harrhy/{hub,telemetry}.env` are safely stored in 1Password / SOPS

---

## 4. Infrastructure & CI Setup (`bowring` + `newport`)

### A. `bowring` (OVH VPS — Pure Caddy + `workerd`, Zero Docker)

- [x] Run `hosts/bowring/bootstrap.sh` (2G swap, Caddy `v2.11.9`, standalone `workerd`, Tailscale, UFW — zero Docker, zero Node/git)
- [x] Join `bowring` to Tailscale (`100.116.49.66`, `tag:bowring`, Tailscale SSH enabled, verified `bowring` → `newport:80`)
- [x] Create Tailscale OAuth client (`tag:ci`) and add `TS_OAUTH_CLIENT_ID` + `TS_OAUTH_SECRET` to both `infra` and `harrhy` GitHub repo secrets _(ACL + SSH rules saved)_
- [x] Verify Tailscale SSH from Mac & close public port 22 (`sudo ufw delete allow 22/tcp`)
- [x] Populate `/etc/harrhy/hub.env` and `/etc/harrhy/telemetry.env` (11/11 Hub vars + `TELEMETRY_TOKEN`; injected into tmpfs `wrangler.json` via `harrhy-run`)
- [x] Copy `hosts/bowring/WORKFLOW_HARRHY_EXAMPLE.yml` into `harrhy/.github/workflows/deploy-bowring.yml` (merged in `harrhy#475`)
- [x] Test real `@harrhy/hub` + `@harrhy/infra` deploy on `bowring` (CI deploys in 35s; Caddyfile installed; Wave 1 HTTPS + redirects + `newport` proxy verified live)

### B. `newport` (Home Server Cleanup)

- [x] Install & verify **`nexxeln/torrential`** (Tailscale-only, `http://newport.hedgehog-python.ts.net:47919`, systemd user service with linger enabled; Jellyfin untouched)
- [ ] Deploy trimmed `hosts/newport/compose.yml` (removes 14 Jellyfin/`*arr`/music containers, ZITADEL `jack-auth-*`, 7 `oauth2-proxy` sidecars, `beszel-agent`)
- [ ] Retire `ref-celld` on `newport` once Ref canvases are imported into Hub
- [ ] Future waves: progressively absorb `artbin`, `marky`, `sluggers`, `steve`, `stickertrade`, `rotund`, `miniflux`, and `stackcoin` — deleting each domain from `hosts/bowring/Caddyfile` as it moves

---

## 5. Final Cutover & Decommission `mug`

- [x] Lower DNS TTLs on `mug`-pointed zones (`default_ttl: 3600` → `300`, synced live via `octoDNS`)
- [x] Verify every domain in Section 2 responds cleanly on `bowring` using `curl --resolve <domain>:443:51.222.138.167`
- [x] Apply `octoDNS` DNS switch (`142.93.144.29` → `51.222.138.167`)
- [x] Verify live TLS certs, 301 redirects (`jackharrhy.dev/com` → `harrhy.xyz`), Silicon Harbour, Plow, Andrew, Luke, Steve, Telemetry, and `newport`-proxied apps
- [x] Let `mug` sit idle and confirm zero real traffic in Traefik logs
- [x] Archive `mug` volumes & backups tarball to `stash` NAS (`/mnt/stash/newport/mug-archive/2026-12-24/`)
- [x] **Destroy `mug` droplet on DigitalOcean** (saves ~\$17/mo — destroyed 2026-12-27!)
- [x] Fold `infra-v2` into `harrhy/infra/` + unified `deploy-bowring.yml` CI syncing Caddyfile, scripts, systemd units, and bundles in one run
