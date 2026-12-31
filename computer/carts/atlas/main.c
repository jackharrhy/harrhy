#include "fe_posix.h"
/* Desktop-only services are supplied by the installed trusted native cart. */
#ifndef FB_CART_PLUGIN
void atlas_stop(void) {}
void atlas_request(const double *view) { (void)view; }
int atlas_read(void *dst, unsigned n, double *view) {
    (void)dst;
    (void)n;
    (void)view;
    return -1;
}
int atlas_saved(int dir, char *name, double *location) {
    (void)dir;
    (void)name;
    (void)location;
    return 0;
}
int atlas_action(int kind, const char *name, const double *location) {
    (void)kind;
    (void)name;
    (void)location;
    return -1;
}
#endif
