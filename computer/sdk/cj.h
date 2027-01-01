#ifndef COMPUTERJACK_GUEST_H
#define COMPUTERJACK_GUEST_H
#include "fe_posix.h"
#include "cj.gen.h"

/* Save and restore the current callback's host around nested guest calls.
   Wasm has one implicit host per instance. */
fe_host_h cj_enter(fe_host_h host);
int32_t cj_load_checkpoint(fe_host_h host, uint8_t *dst, uint32_t size);
#endif
