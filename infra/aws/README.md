# AWS

Pulumi manages Jack's AWS Organizations accounts and minimal production canary in `us-east-1`:

| Directory     | Project / stack              | Owns                                                                                     |
| ------------- | ---------------------------- | ---------------------------------------------------------------------------------------- |
| `foundation/` | `jack-foundation/management` | Protected production/sandbox member accounts and Jack's Identity Center access           |
| `mail/`       | `jack-mail/production`       | Production account canary (`jack-hello-world` Lambda); legacy SES/mail resources retired |

The `mail/` directory retains the `jack-mail` Pulumi project name so it maps cleanly to the existing `jack-mail/production` state backend without state surgery. All mailing lists now run through Nightmail on `harrhy.xyz` (`apps/hub`).

## Commands

Run from `newport` (where `aws`, `~/.pulumi/bin/pulumi`, and the local Pulumi state backend at `/home/jack/infra/aws` live):

```sh
bash -lc '
  set -a
  . /home/jack/infra/aws/.env
  set +a
  export PULUMI_BACKEND_URL=file:///home/jack/infra/aws
  export AWS_CONFIG_FILE=/home/jack/infra/aws/.runtime-secrets/aws-config
  aws sso login --profile jack-prod
  cd /path/to/harrhy/infra/aws/mail
  ~/.pulumi/bin/pulumi preview --stack production --diff
'
```

Owner profiles use Identity Center:

- `jack-admin` → management (`047260868862`)
- `jack-prod` → production (`714000190305`)
- `jack-sandbox` → sandbox (`070786154596`, for ephemeral game servers & experiments)
