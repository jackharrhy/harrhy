static const int actors[] = { Owner };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    CJ_Handle a = cj_open(DOC, RW);
    CJ_Handle b = cj_open("project/notes", CJ_Rights_Observe);
    CJ_Handle c = cj_open(DOC, CJ_Rights_Read | CJ_Rights_Observe);
    CHECK(a.gen && b.gen && c.gen);
    CHECK(cj_changed(b) == 0 && cj_changed(c) == 0);
    CHECK(cj_write(a, 1, DATA("draft")) == 0);
    CHECK(cj_changed(c) == 1 && cj_changed(c) == 0);
    uint8_t buf[24] = {77};
    CHECK(cj_read(b, 0, buf, 1) == -3 && buf[0] == 77);
    CHECK(cj_stat(c, buf, 23) == -1 && buf[0] == 77);
    CHECK(cj_write(a, 1, DATA("draft")) == -5);
    CHECK(cj_write(a, 0, DATA("draft")) == 0);
    CHECK(cj_changed(b) == 1 && cj_changed(c) == 0);
    CHECK(cj_write(a, 0, DATA("new")) == 0);
    CHECK(STAT_IN(c, s->seen) == 24 && s->seen.revision == 3);
    CHECK(cj_read(c, 0, buf, 24) == 3 && buf[0] == 'n');
    CHECK(cj_changed(c) == 1 && cj_changed(b) == 1);
    cj_close(c);
    cj_close(b);
    cj_close(a);
    return 0;
}
