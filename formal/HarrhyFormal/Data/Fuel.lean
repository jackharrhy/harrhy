import OrbitFormal.Types

/-!
# Fuel Data Definitions (`FuelOrb`)

NL Public Utilities Board weekly regulated maximum petroleum prices, stored
permanently in SQLite for historical fuel price series.
-/

namespace HarrhyFormal.Data.Fuel

open OrbitFormal

def fuelPricesSpec : TableSpec :=
  { name := "fuel_prices"
    tsIdent := "fuelPrices"
    columns :=
      [ { name := "effective_date", sqlType := .text }
      , { name := "product_id", sqlType := .text }
      , { name := "label", sqlType := .text }
      , { name := "zone", sqlType := .text }
      , { name := "cents_per_litre", sqlType := .real }
      , { name := "excludes_taxes", sqlType := .integer }
      , { name := "pdf_url", sqlType := .text, notNull := false }
      , { name := "observed_at", sqlType := .integer }
      ]
    pk := ["effective_date", "product_id"]
    indexes :=
      [ { name := "idx_fuel_prices_observed", columns := ["observed_at"] }
      , { name := "idx_fuel_prices_product_obs", columns := ["product_id", "observed_at"] } ] }

/-- Tables owned by the singleton `FuelOrb`. -/
def fuelTableSpecs : List TableSpec :=
  [fuelPricesSpec]

def fuelRelations : List TableRelSpec := []

end HarrhyFormal.Data.Fuel
