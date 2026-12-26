import HarrhyFormal.Data.Types

/-!
# Hosts

The machines everything runs on. `bowring` is the public edge: Caddy in front
of the hub and infra `workerd` processes. `newport` is the home server, reached
over Tailscale, still serving the side apps the hub hasn't absorbed.
-/

namespace HarrhyFormal.Data.Hosts

def newportAddr : String := "100.123.66.70"
def stashAddr : String := "100.84.176.41"
def remoteS3Port : Nat := 3900

def bowring : HostSpec :=
  { nodeId := "host:bowring", name := "bowring"
    provider := "OVH VPS", location := "Quebec"
    -- OVH's Beauharnois datacentre.
    coordsE2 := some (4531, -7387)
    role := "Public edge: Caddy, hub + infra on workerd, PDS"
    units := ["caddy", "tailscaled", "harrhy-hub", "harrhy-infra", "harrhy-pds", "harrhy-hostd"] }

def newport : HostSpec :=
  { nodeId := "host:newport", name := "newport"
    provider := "Home server", location := "over Tailscale"
    role := "Side apps not yet absorbed into the hub, game servers"
    tailnetAddr := some newportAddr
    units := ["tailscaled", "docker", "ssh", "harrhy-hostd"]
    proxiedHosts :=
      [ "worldview.harrhy.xyz", "footbag.harrhy.xyz"
      , "stackcoin.world", "big.burger.beauty", "notsca.red", "steve-letter-writ.ing"
      , "stickertrade.ca", "rotund.org", "seerr.rotund.org", "radarr.rotund.org"
      , "sonarr.rotund.org", "prowlarr.rotund.org", "qbittorrent.rotund.org"
      , "cleanuparr.rotund.org", "slskd.rotund.org"
      , "md.jackharrhy.dev", "miniflux.jackharrhy.dev", "lil-slug-crew.jackharrhy.dev"
      , "8ball.jackharrhy.dev", "cado.jackharrhy.dev", "adam-eats.jackharrhy.dev"
      , "executor.jackharrhy.dev", "lore.jackharrhy.dev", "auth.jackharrhy.dev" ] }

def stash : HostSpec :=
  { nodeId := "host:stash", name := "stash"
    provider := "Synology DS920+", location := "over Tailscale"
    role := "Bulk object storage (VersityGW S3 over Tailscale) and NAS backups"
    tailnetAddr := some stashAddr }

def allHosts : List HostSpec := [bowring, newport, stash]

/-- Canonical R2 bucket placement for `apps/hub`.
    `vps` is the default for speed; `remote` is for large, non-realtime archives
    backed by VersityGW S3 over Tailscale (currently `newport` terrabud, movable to `stash`). -/
def hubBuckets : List BucketSpec :=
  [ { binding := "MEDIA_BUCKET", bucketName := "harrhy-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "ANDREW_MEDIA_BUCKET", bucketName := "andrew-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "LUKE_MEDIA_BUCKET", bucketName := "luke-media", nodeId := "r2:site_media", tier := .vps }
  , { binding := "PLOW_BUCKET", bucketName := "harrhy-plow", nodeId := "r2:plow_archives", tier := .vps }
  , { binding := "FOURM_BUCKET", bucketName := "harrhy-fourm", nodeId := "r2:fourm_media", tier := .vps }
  , { binding := "ARTBIN_BUCKET", bucketName := "harrhy-artbin", nodeId := "r2:artbin_media", tier := .remote }
  ]

/-- Where hostd listens (loopback only) and keeps its alarm state. -/
def hostdAddr : String := "127.0.0.1:4230"
def hostdStateDir : String := "/var/lib/harrhy-hostd"
def nodeExporterAddr : String := "127.0.0.1:9100"
def caddyAdminAddr : String := "127.0.0.1:2019"
def tailscaledSocket : String := "/var/run/tailscale/tailscaled.sock"
def dataRoot : String := "/var/lib/harrhy"
def infraHostUrl : String := "https://infra.harrhy.xyz/v1/host"

/-- The host whose Caddy terminates every public request. -/
def edgeHost : HostSpec := bowring

/-- Hosts the edge reaches over Tailscale; hostd pings and probes each. -/
def edgePeers : List HostSpec :=
  allHosts.filter fun h => h.name != edgeHost.name && h.tailnetAddr.isSome

end HarrhyFormal.Data.Hosts
