#ifndef FE_RAYLIB_RT_H
#define FE_RAYLIB_RT_H

/*
 * Freestanding FE-POSIX v1 Raylib 6.0 cartridge contract.
 * Every app defines raylib_app_init() and raylib_app_tick() so no Asyncify
 * or blocking main loop is required.
 */
void raylib_app_init(void);
void raylib_app_tick(void);

/* Optional teardown hook called by fe_cart_destroy() before CloseWindow(). */
void raylib_app_destroy(void);

#endif
