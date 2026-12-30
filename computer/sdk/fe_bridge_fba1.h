/* Guest-side FE-POSIX v1 runtime. A board preset may supply media and panel
 * bindings at link time via a strong fe_fba1_cart override; otherwise the
 * bridge uses its generic FB-FE1 default. None of these symbols cross FBA1. */
#ifndef FE_BRIDGE_FBA1_H
#define FE_BRIDGE_FBA1_H
#include "fe_posix.h"
#include "board/fb_abi.h"

#ifndef FE_UI_PROP_ALERT
#define FE_UI_PROP_ALERT 101U
#endif

typedef struct {
    const char *board_code;
    const char *palette, *screen, *mix, *rom, *heap;
    const char *(*mount)(const fb_u8 *, fb_u32);
    void (*actions)(const fe_tick_in_t *, const fb_u8 *, fb_u32);
    int (*alert)(void);
} fe_fba1_cart_t;

extern const fe_fba1_cart_t fe_fba1_cart;
void *fe_fba1_alloc(fb_u32 bytes);
void fe_fba1_free(void *ptr);

/* A single-file cartridge may read its VFS image in place in DMA SRAM. */
fb_u8 *fe_fba1_rom(void);
#endif
