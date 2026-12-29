import OrbitFormal.Types

/-!
# AWS Data Definitions (`AwsOrb`)

Tracks free-tier AWS CloudWatch `AWS/Billing` `EstimatedCharges` snapshots,
`aws.harrhy.xyz` Lambda canary checks, and spend-spike alerts in SQLite.
-/

namespace HarrhyFormal.Data.Aws

open OrbitFormal

def awsBillingReadingsSpec : TableSpec :=
  { name := "aws_billing_readings"
    tsIdent := "awsBillingReadings"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "month", sqlType := .text }
      , { name := "account_id", sqlType := .text }
      , { name := "service_name", sqlType := .text }
      , { name := "currency", sqlType := .text }
      , { name := "estimated_usd", sqlType := .real }
      , { name := "first_seen_at", sqlType := .integer }
      , { name := "last_seen_at", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [] }

def awsCanaryChecksSpec : TableSpec :=
  { name := "aws_canary_checks"
    tsIdent := "awsCanaryChecks"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "checked_at", sqlType := .integer }
      , { name := "ok", sqlType := .integer }
      , { name := "status", sqlType := .integer, notNull := false }
      , { name := "latency_ms", sqlType := .integer }
      , { name := "region", sqlType := .text, notNull := false }
      , { name := "cold_start", sqlType := .integer, notNull := false }
      , { name := "error", sqlType := .text, notNull := false }
      ]
    pk := ["id"]
    indexes := [] }

def awsSpendAlertsSpec : TableSpec :=
  { name := "aws_spend_alerts"
    tsIdent := "awsSpendAlerts"
    columns :=
      [ { name := "id", sqlType := .integer }
      , { name := "alerted_at", sqlType := .integer }
      , { name := "month", sqlType := .text }
      , { name := "total_usd", sqlType := .real }
      , { name := "delta_24h_usd", sqlType := .real }
      , { name := "reason", sqlType := .text }
      , { name := "email_sent", sqlType := .integer }
      ]
    pk := ["id"]
    indexes := [] }

/-- Tables owned by the singleton `AwsOrb`. -/
def tableSpecs : List TableSpec :=
  [awsBillingReadingsSpec, awsCanaryChecksSpec, awsSpendAlertsSpec]

def relations : List TableRelSpec := []

end HarrhyFormal.Data.Aws
