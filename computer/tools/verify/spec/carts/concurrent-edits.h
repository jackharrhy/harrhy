static const int actors[] = { Ada, Jo, Ada, Jo, Ada, Jo };
static int step(State *p, unsigned i, fe_cmd_ring_t *ring) {
    CJ_Handle h = p->handle;
    if (i < 2) {
        p->handle = cj_open(DOC, RW);
        CHECK(STAT_IN(p->handle, p->seen) == 24 && p->seen.revision == 1);
    } else if (i == 2) {
        CHECK(cj_write(h, p->seen.revision, DATA("A")) == 0);
    } else if (i == 3) {
        CHECK(cj_write(h, p->seen.revision, DATA("B")) == -5);
        CHECK(cj_write(h, p->seen.revision, DATA("A")) == -5);
        CHECK(cj_changed(h) == 1 && cj_changed(h) == 0);
        CHECK(STAT_IN(h, p->seen) == 24 && p->seen.revision == 2);
        uint8_t b;
        CHECK(cj_read(h, 0, &b, 1) == 1 && b == 'A');
        CHECK(cj_write(h, 2, DATA("A")) == 0 && cj_changed(h) == 0);
    } else if (i == 4) {
        CHECK(cj_write(h, 2, DATA("B")) == 0);
        CHECK(cj_write(h, 3, DATA("A")) == 0);
    } else {
        CHECK(cj_changed(h) == 1 && cj_changed(h) == 0);
        CHECK(STAT_IN(h, p->seen) == 24 && p->seen.revision == 4);
        CHECK(cj_write(h, p->seen.revision, DATA("C")) == 0);
    }
    return 0;
}
