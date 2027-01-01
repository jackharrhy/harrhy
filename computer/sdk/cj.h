#ifndef COMPUTERJACK_GUEST_H
#define COMPUTERJACK_GUEST_H
#include "fe_posix.h"
#include "cj.gen.h"

/* Save and restore the current callback's host around nested guest calls.
   Wasm has one implicit host per instance. */
fe_host_h cj_enter(fe_host_h host);
int32_t cj_load_checkpoint(fe_host_h host, uint8_t *dst, uint32_t size);
int32_t cj_input(fe_host_h host, const char *path, CJ_Handle *reader, uint8_t *dst, uint32_t cap);
int32_t cj_publish(fe_host_h host, const char *path, const uint8_t *src, uint32_t len);
#endif
