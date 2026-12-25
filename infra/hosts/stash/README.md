# `stash` (Synology DS920+) — Bulk R2 Object Storage

Runs [VersityGW](https://github.com/versity/versitygw) (`posix` backend) over Tailscale (`100.84.176.41:3900`) for Lean-declared `stash`-tier R2 buckets (currently `ARTBIN_BUCKET` -> `/volume1/r2/harrhy-artbin`).

## Setup

1. Create shared folder `/volume1/r2` in DSM (with subdirectory `harrhy-artbin`).
2. Create a Container Manager project pointing at `compose.yml` with `.env`:
   ```env
   STASH_S3_ACCESS_KEY=<random-key-id>
   STASH_S3_SECRET_KEY=<random-secret-key>
   ```
3. Add the same credentials to `/etc/harrhy/hub.env` on `bowring`:
   ```env
   STASH_S3_URL=http://100.84.176.41:3900
   STASH_S3_ACCESS_KEY=<random-key-id>
   STASH_S3_SECRET_KEY=<random-secret-key>
   ```
4. Restart `harrhy-hub.service` on `bowring`. `ARTBIN_BUCKET` now reads/writes to `stash` with local `caches.default` read-through caching on `bowring`'s NVMe.
