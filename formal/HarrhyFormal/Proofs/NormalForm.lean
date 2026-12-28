import OrbitFormal.Semantics.NormalForm
import HarrhyFormal.Data.TeaCMS
import HarrhyFormal.Data.Telemetry
import HarrhyFormal.Data.Harbour
import HarrhyFormal.Data.Plow
import HarrhyFormal.Data.Fourm
import HarrhyFormal.Data.Fire
import HarrhyFormal.Data.Cameras
import HarrhyFormal.Data.Weather
import HarrhyFormal.Data.Streets
import HarrhyFormal.Data.Power
import HarrhyFormal.Data.Closures
import HarrhyFormal.Data.Transit
import HarrhyFormal.Data.Marine
import HarrhyFormal.Data.Fuel
import HarrhyFormal.Data.Council
import HarrhyFormal.Data.Food

/-!
# Harrhy App Domain Schema & Foreign-Key Normal Form Proofs
-/

namespace HarrhyFormal.Proofs.NormalForm

open OrbitFormal.Semantics.NormalForm

theorem teacms_tables_bcnf : Data.TeaCMS.allTableSpecs.all isBCNF = true := by decide
theorem telemetry_tables_bcnf : Data.Telemetry.tableSpecs.all isBCNF = true := by decide
theorem harbour_tables_bcnf : Data.Harbour.tableSpecs.all isBCNF = true := by decide
theorem plow_tables_bcnf : Data.Plow.tableSpecs.all isBCNF = true := by decide
theorem plow_source_tables_bcnf : Data.Plow.sourceTableSpecs.all isBCNF = true := by decide
theorem plow_camera_tables_bcnf : Data.Cameras.cameraTableSpecs.all isBCNF = true := by decide
theorem plow_weather_tables_bcnf : Data.Weather.weatherTableSpecs.all isBCNF = true := by decide
theorem plow_streets_tables_bcnf : Data.Streets.streetsTableSpecs.all isBCNF = true := by decide
theorem plow_power_tables_bcnf : Data.Power.powerTableSpecs.all isBCNF = true := by decide
theorem plow_closures_tables_bcnf : Data.Closures.closuresTableSpecs.all isBCNF = true := by decide
theorem plow_transit_tables_bcnf : Data.Transit.transitTableSpecs.all isBCNF = true := by decide
theorem marine_tables_bcnf : Data.Marine.marineTableSpecs.all isBCNF = true := by decide
theorem fuel_tables_bcnf : Data.Fuel.fuelTableSpecs.all isBCNF = true := by decide
theorem council_tables_bcnf : Data.Council.councilTableSpecs.all isBCNF = true := by decide
theorem food_tables_bcnf : Data.Food.foodTableSpecs.all isBCNF = true := by decide
theorem fourm_tables_bcnf : Data.Fourm.tableSpecs.all isBCNF = true := by decide
theorem fire_tables_bcnf : Data.Fire.tableSpecs.all isBCNF = true := by decide

theorem teacms_rels_valid : Data.TeaCMS.relations.all (tableRelValid Data.TeaCMS.allTableSpecs) = true := by decide
theorem telemetry_rels_valid : Data.Telemetry.relations.all (tableRelValid Data.Telemetry.tableSpecs) = true := by decide
theorem harbour_fks_valid : Data.Harbour.relations.all (tableRelValid Data.Harbour.tableSpecs) = true := by decide
theorem plow_source_rels_valid : Data.Plow.sourceRelations.all (tableRelValid Data.Plow.sourceTableSpecs) = true := by decide
theorem plow_camera_rels_valid : Data.Cameras.cameraRelations.all (tableRelValid Data.Cameras.cameraTableSpecs) = true := by decide
theorem fourm_rels_valid : Data.Fourm.relations.all (tableRelValid Data.Fourm.tableSpecs) = true := by decide

end HarrhyFormal.Proofs.NormalForm
