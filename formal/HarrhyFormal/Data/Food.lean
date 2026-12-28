import OrbitFormal.Types

/-!
# Food Inspections Data Definitions (`FoodOrb`)

Service NL public food premises inspection report metadata retained permanently
in SQLite.
-/

namespace HarrhyFormal.Data.Food

open OrbitFormal

def foodInspectionsSpec : TableSpec :=
  { name := "food_inspections"
    tsIdent := "foodInspections"
    columns :=
      [ { name := "report_id", sqlType := .text }
      , { name := "name", sqlType := .text }
      , { name := "location", sqlType := .text }
      , { name := "region", sqlType := .text }
      , { name := "report_url", sqlType := .text }
      , { name := "lat", sqlType := .real, notNull := false }
      , { name := "lon", sqlType := .real, notNull := false }
      , { name := "first_seen_at", sqlType := .integer }
      ]
    pk := ["report_id"]
    indexes :=
      [ { name := "idx_food_inspections_region", columns := ["region"] }
      , { name := "idx_food_inspections_seen", columns := ["first_seen_at"] } ] }

/-- Tables owned by the singleton `FoodOrb`. -/
def foodTableSpecs : List TableSpec :=
  [foodInspectionsSpec]

def foodRelations : List TableRelSpec := []

end HarrhyFormal.Data.Food
