static const int actors[] = { Owner, Ada, Jo, Viewer, Ada, Viewer, Jo, Ada };
static int step(State *p, unsigned i, fe_cmd_ring_t *ring) {
    uint8_t b;
    if (i == 0) {
        CJ_Handle root = cj_open(DOC, RW);
        CHECK(cj_write(root, 1, DATA("A")) == 0);
        cj_close(root);
    } else if (i <= 3) {
        p->handle = cj_open(DOC, CJ_Rights_Read | CJ_Rights_Observe);
        CHECK(cj_read(p->handle, 0, &b, 1) == 1 && b == 'A');
    } else if (i <= 5) {
        /* The host has revoked Ada's grant. Viewer was bound through Ada. */
        CHECK(cj_read(p->handle, 0, &b, 1) == -4);
        CHECK(cj_changed(p->handle) == -4);
        CHECK(!cj_open(DOC, CJ_Rights_Read).gen);
    } else if (i == 6) {
        CHECK(cj_read(p->handle, 0, &b, 1) == 1 && b == 'A');
    } else {
        /* Restoring the name gives Ada a new lease. */
        CHECK(cj_read(p->handle, 0, &b, 1) == -4);
        CJ_Handle fresh = cj_open(DOC, CJ_Rights_Read);
        CHECK(cj_read(fresh, 0, &b, 1) == 1 && b == 'A');
    }
    return 0;
}
