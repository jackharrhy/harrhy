# AWS

Pulumi manages Jack's AWS Organizations accounts and minimal production canary in `us-east-1`:

| Directory     | Project / stack              | Owns                                                                                     |
| ------------- | ---------------------------- | ---------------------------------------------------------------------------------------- |
| `foundation/` | `jack-foundation/management` | Protected production/sandbox member accounts and Jack's Identity Center access           |
| `mail/`       | `jack-mail/production`       | Production account canary (`jack-hello-world` Lambda); legacy SES/mail resources retired |

The `mail/` directory retains the `jack-mail` Pulumi project name so it maps cleanly to the existing `jack-mail/production` state backend without state surgery. All mailing lists now run through Nightmail on `harrhy.xyz` (`apps/hub`).

## Commands

Everything runs directly from `infra/aws/` using `mise` (`awscli` + `pulumi`) and the local gitignored `.pulumi/`, `.env`, and `.runtime-secrets/aws-config`:

```sh
cd infra/aws
mise install
set -a && source .env && set +a
export PULUMI_BACKEND_URL="file://$PWD"
export AWS_CONFIG_FILE="$PWD/.runtime-secrets/aws-config"

mise exec -- aws sso login --profile jack-prod
cd mail
mise exec -- pulumi preview --stack production --diff
mise exec -- pulumi up --stack production
```

Owner profiles use Identity Center:

- `jack-admin` → management (`047260868862`)
- `jack-prod` → production (`714000190305`)
- `jack-sandbox` → sandbox (`070786154596`, for ephemeral game servers & experiments)
