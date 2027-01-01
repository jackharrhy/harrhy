static const int actors[] = { Ada, Jo, Ada, Jo };
static int step(State *p, unsigned i, fe_cmd_ring_t *ring) {
    enum { Length = 4096 };
    uint8_t bytes[Length];
    for (unsigned k = 0; k < Length; ++k) bytes[k] = (uint8_t)(k + k/256);
    if (i < 2) p->handle = cj_open(DOC, RW);
    CJ_Handle h = p->handle;
    CHECK(h.gen);
    struct { CJ_Page page; uint8_t data[256]; } reply;
    uint8_t *dst = (uint8_t *)&reply;
    if (i == 0) {
        CHECK(cj_read_version(h, 0, dst, 16) == 16);
        CHECK(reply.page.revision == 1 && reply.page.size == 0);
        CHECK(cj_write(h, 1, bytes, Length) == 0);
    } else if (i == 1) {
        CHECK(cj_read_version(h, 0, dst, sizeof reply) == sizeof reply);
        CHECK(reply.page.revision == 2 && reply.page.size == Length);
        p->seen.revision = reply.page.revision;
        for (unsigned k = 0; k < 256; ++k) CHECK(reply.data[k] == bytes[k]);
    } else if (i == 2) {
        CHECK(cj_write(h, 2, DATA("short")) == 0);
        CHECK(cj_write(h, 3, bytes, Length) == 0);
    } else {
        CHECK(cj_read_version(h, 256, dst, sizeof reply) == sizeof reply);
        CHECK(reply.page.revision == 4 && reply.page.size == Length);
        CHECK(cj_changed(h) == 1 && cj_changed(h) == 0);
        CHECK(cj_write(h, p->seen.revision, bytes, Length) == -5);
        CHECK(cj_write(h, 4, bytes, Length) == 0 && cj_changed(h) == 0);
        for (unsigned at = 0; at < Length; at += 256) {
            CHECK(cj_read_version(h, at, dst, sizeof reply) == sizeof reply);
            CHECK(reply.page.revision == 4 && reply.page.size == Length);
            for (unsigned k = 0; k < 256; ++k) CHECK(reply.data[k] == bytes[at+k]);
        }
        CHECK(cj_read_version(h, Length, dst, 16) == 16);
        CHECK(cj_read_version(h, Length+1, dst, sizeof reply) == -1);
        CHECK(cj_read_version(h, 0, dst, 16) == -7);
        CHECK(reply.page.revision == 4 && reply.page.size == Length);
    }
    if (i >= 2) cj_close(h);
    return 0;
}
