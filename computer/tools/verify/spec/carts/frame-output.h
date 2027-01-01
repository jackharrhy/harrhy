static const int actors[] = { Owner };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    /* Use private aligned storage to test errors without failing this tick. */
    _Alignas(16) uint8_t out[64];
    fe_cmd_ring_t r;
    uint32_t h = FE_ALLOC_MAKE(1, 1);
    uint8_t pixel[4] = {11, 22, 33, 44};
    fe_cmd_ring_init(&r, out, sizeof out);
    CHECK(fe_cmd_push_surface_create(&r, h, 1, 1) == FE_OK);
    CHECK(r.write_pos == 32 && r.count == 1);
    CHECK(fe_cmd_push_surface_upload_rect(&r, h, 0, 0, 1, 1, pixel, 4) == FE_ERR_OVERFLOW);
    CHECK(r.write_pos == 32 && r.count == 1);
    CHECK(fe_cmd_push_surface_destroy(&r, h) == FE_ERR_OVERFLOW);
    fe_cmd_ring_init(&r, out, sizeof out);
    CHECK(fe_cmd_push_surface_upload_rect(&r, h, 0, 0, 1, 1, pixel, 4) == FE_OK);
    pixel[0] = 0;
    CHECK(r.write_pos == 48 && fb_rd_u32(out + 4) == 28);
    CHECK(out[32] == 11 && out[35] == 44);
    for (unsigned j = 36; j < 48; j++) CHECK(out[j] == 0);
    CHECK(fe_cmd_push_surface_destroy(&r, h) == FE_OK);
    CHECK(r.write_pos == 64 && r.count == 2);
    return 0;
}
