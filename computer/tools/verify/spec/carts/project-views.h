/* Ada follows the first instance. Jo joins after its receiver switches
   to another source. Neither view can see or modify the topology. */
static const int actors[] = { Ada, Ada, Jo, Ada, Jo, Ada, Jo, Jo };
static int step(State *p, unsigned i, fe_cmd_ring_t *ring) {
    const char *path = "/mnt/parent/song";
    if (i == 0 || i == 2) {
        CHECK(!cj_open("/proc/1/routes", CJ_Rights_Read).gen);
        CHECK(!cj_open(path, CJ_Rights_Write).gen);
        p->handle = cj_open(path, CJ_Rights_Read | CJ_Rights_Observe);
        CHECK(p->handle.gen);
    }
    uint8_t data[64];
    if (i == 5) {
        CHECK(cj_read(p->handle, 0, data, sizeof data) == -4);
        CHECK(cj_changed(p->handle) == -4);
        CHECK(!cj_open(path, CJ_Rights_Read).gen);
        return 0;
    }
    if (i == 7) {
        cj_close(p->handle);
        CHECK(cj_read(p->handle, 0, data, sizeof data) < 0);
        return 0;
    }
    /* Joining starts at the published revision. A later rewire
       changes the counts once for each existing observer. */
    CHECK(cj_changed(p->handle) == (i == 1 || i == 3 || i == 4));
    CHECK(cj_changed(p->handle) == 0);
    const char *expected = i == 1 || i == 2 ? "inputs 0 outputs 0" : "inputs 0 outputs 1";
    int n = cj_read(p->handle, 0, data, sizeof data);
    CHECK(n == sizeof("inputs 0 outputs 1") - 1);
    for (int j = 0; j < n; ++j) CHECK(data[j] == expected[j]);
    return 0;
}
