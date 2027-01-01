// Each isolated pane has one trusted host heap. The guest still gets a
// separate instance and can only reach host services through fe_sys.
package main

import _ "../ports"
import _ "../../../core/validator/firmware"
