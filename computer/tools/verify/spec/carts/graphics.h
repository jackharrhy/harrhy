static const int actors[] = { Owner };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    uint8_t rgba[] = {255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255};
    uint32_t id = FE_ALLOC_MAKE(1, 1);
    CHECK(!fe_cmd_push_surface_create(ring, id, 2, 2));
    CHECK(!fe_cmd_push_surface_upload_rect(ring, id, 0, 0, 2, 2, rgba, sizeof rgba));
    CHECK(fb_rd_u32(ring->buf+4) == 24);
    CHECK(fe_tx_validate(ring->buf, ring->write_pos, 0) == (int)ring->count);
    CHECK(fe_tx_validate(ring->buf, ring->write_pos-16, 0) < 0);
    fb_wr_u32(ring->buf+4, 0xffffffff);
    CHECK(fe_tx_validate(ring->buf, ring->write_pos, 0) < 0);
    fb_wr_u32(ring->buf+4, 24);
    return 0;
}
