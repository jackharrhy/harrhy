static const int actors[] = { Owner, Ada, Jo, Ada, Jo };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    /* A counter checkpoint contains no handles. A replacement must reopen it. */
    uint8_t state[4];
    if (i == 4) {
        CHECK(cj_read(s->handle, 0, state, 4) == 4 && fb_rd_u32(state) == 3);
        return 0;
    }
    if (i == 3) {
        CHECK(cj_write(s->handle, 0, DATA("late")) == -4);
        return 0;
    }
    s->handle = cj_open(DOC, RW);
    CHECK(STAT_IN(s->handle, s->seen) == 24);
    uint32_t counter = 0;
    if (i) {
        CHECK(cj_read(s->handle, 0, state, 4) == 4);
        counter = fb_rd_u32(state);
    }
    CHECK(counter == i);
    fb_wr_u32(state, counter + 1);
    CHECK(cj_write(s->handle, s->seen.revision, state, 4) == 0);
    return fe_cmd_push_surface_create(ring, FE_ALLOC_MAKE(1,1), counter + 1, 1);
}
