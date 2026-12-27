# Cloudflare IaC (OpenTofu)

Declarative management for Jack's personal Cloudflare account (`7a5ff04b3bb6b2612f631bfd318cb6ca`):

- All **15 DNS zones** (the 14 domains migrating off DigitalOcean + `jack.camera`)
- All static **DNS records** (DNS-only / `proxied = false` for `bowring` & `newport`; proxied for `jack.camera` Pages)
- **R2 buckets** (`jack-camera`, `hyper-localized`, `jacks-garden`) + custom domains
- **Cloudflare Pages** (`jack-camera`)

Dynamic A records (`home.jackharrhy.dev`, `cheesetown.rocks`) are updated directly from `newport` by `infra/hosts/newport/ddns/cf-ddns.sh`.

## Required API token permissions

Create a scoped API token in the personal Cloudflare dashboard with:

- **Account** → **Account Settings: Read**, **Workers R2 Storage: Edit**, **Cloudflare Pages: Edit**
- **Zone** → **Zone: Edit**, **DNS: Edit** (All zones)

## Usage

```bash
export CLOUDFLARE_API_TOKEN="..."
cd infra/cloudflare
mise exec -- tofu init
mise exec -- tofu plan
mise exec -- tofu apply
```

`tofu apply` will import the pre-existing `jack.camera` zone, Pages project, and 3 R2 buckets in place, create the 14 remaining zones with all DNS records mirrored, and print `zone_nameservers` for registrar cutover.

## Zero-downtime DigitalOcean cutover checklist

1. Run `tofu apply` to provision all 14 zones & records in Cloudflare (while DigitalOcean still serves live DNS).
2. Verify records against the assigned Cloudflare nameservers:
   ```bash
   dig @<cf-ns> harrhy.xyz A +short
   dig @<cf-ns> harrhy.xyz MX +short
   ```
3. Canary 1 low-stakes domain (e.g. `notsca.red` or `rotund.org`) by flipping its registrar nameservers to the `zone_nameservers` output.
4. Flip the remaining 13 domains at the registrar.
5. Swap ACME DNS-01 providers to Cloudflare:
   - `bowring`: `sudo caddy add-package github.com/caddy-dns/cloudflare`, switch `acme_dns digitalocean {env.DO_AUTH_TOKEN}` → `acme_dns cloudflare {env.CF_API_TOKEN}` in `infra/hosts/bowring/Caddyfile`.
   - `newport`: switch `dnschallenge.provider=digitalocean` → `cloudflare` in `infra/hosts/newport/compose.yml`, swap `DO_AUTH_TOKEN` → `CF_DNS_API_TOKEN`, and run `infra/hosts/newport/ddns/cf-ddns.sh` on a 5-minute timer.
6. Delete `infra/dns/` (OctoDNS + `digitalocean.enc.yaml`) and close the DigitalOcean account.
