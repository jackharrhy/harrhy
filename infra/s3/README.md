# Remote S3 Gateway (VersityGW)

Runs [VersityGW](https://github.com/versity/versitygw) (`posix` backend) over Tailscale for Lean-declared `remote`-tier Hub R2 buckets (currently `ARTBIN_BUCKET` -> `harrhy-artbin`).

Host-agnostic: runs identically on `newport` (`/mnt/terrabud/r2` on `100.123.66.70:3900`) or `stash` (`/volume1/r2` on `100.84.176.41:3900`).

## Usage

Create `.env` next to `compose.yml`:

```env
S3_BIND_ADDR=100.123.66.70
S3_PORT=3900
S3_DATA_DIR=/mnt/terrabud/r2
REMOTE_S3_ACCESS_KEY=<random-key-id>
REMOTE_S3_SECRET_KEY=<random-secret-key>
```

Start:

```sh
docker compose up -d
```

On `bowring` (`/etc/harrhy/hub.env`):

```env
REMOTE_S3_URL=http://100.123.66.70:3900
REMOTE_S3_ACCESS_KEY=<random-key-id>
REMOTE_S3_SECRET_KEY=<random-secret-key>
```

Optional per-bucket backend override: `REMOTE_S3_URL_<BINDING>` (e.g. `REMOTE_S3_URL_ARTBIN_BUCKET=http://100.84.176.41:3900`).
