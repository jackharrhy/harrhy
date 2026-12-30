#include <stddef.h>
#include "fe_posix.h"
#ifdef _WIN32
#include <windows.h>
#else
#include <sys/mman.h>
#endif
#ifdef FB_CART_PLUGIN
#include "plugin.h"
#else
extern fb_i32 direct_service(fe_host_h,fb_u32,const fb_u8 *,fb_u32,fb_u8 *,fb_u32);
#endif
fb_i32 fe_sys(fe_host_h h,fb_u32 op,const fb_u8 *q,fb_u32 n,fb_u8 *p,fb_u32 cap) {
    return direct_service(h,op,q,n,p,cap);
}
/* Reserve the FE address range without committing the full arena. */
void *fe_wasm_arena(fb_u32 n) {
    static void *base;
#ifdef _WIN32
    if (!base) base = VirtualAlloc(NULL,1ULL<<32,MEM_RESERVE,PAGE_READWRITE);
    if (!base || !VirtualAlloc(base,n,MEM_COMMIT,PAGE_READWRITE)) return NULL;
#else
    if (!base) base = mmap(NULL,1ULL<<32,PROT_READ|PROT_WRITE,MAP_PRIVATE|MAP_ANON,-1,0);
    if (base == MAP_FAILED) return NULL;
    (void)n;
#endif
    return base;
}

#if !defined(FB_NO_LINKED_ROOT) && !defined(FB_CART_PLUGIN)
/* These exports may be defined in the linked Odin object itself. */
void linked_cart_destroy(void) { fe_cart_destroy(); }
fb_i32 linked_cart_tick(fe_host_h host, const fb_u8 *rx, fb_u32 size, fb_u8 *tx, fb_u32 cap) {
    return fe_cart_tick(host, rx, size, tx, cap);
}
#endif
