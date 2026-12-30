/* Layer S FBA1 adapter. Define FB_HAL_IMPLEMENTATION and
 * FB_BIOS_IMPLEMENTATION before including this header in one chip TU.
 * Boards with different wiring translate pin levels at the call site.
 * A running payload may call fb_bios_bus_changed at a safe boundary. */
#ifndef FB_BIOS_H
#define FB_BIOS_H
#include "fboard_hal.h"
#ifndef FB_BIOS_TRANSPORT_FBA1
#define FB_BIOS_TRANSPORT_FBA1
#endif
#define FB_BIOS_ROM_CHANGE(pins) ((fb_u8)((pins) & FB_ROM_PIN_CHG))
#define FB_BIOS_BUS_CHANGE(pins) ((fb_u8)((((pins) >> FB_PIN_BUS_CHG) & 1U) != 0U))
#include "../fb_bios_core.h"
#endif
