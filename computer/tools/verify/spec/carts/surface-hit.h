static const int actors[] = { Owner };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    fe_surf_composite_t c = {0};
    c.src_x = 10; c.src_y = 20; c.src_w = 8; c.src_h = 4;
    c.dst_x = -4; c.dst_y = 2; c.dst_w = 16; c.dst_h = 8;
    c.clip_x = 0; c.clip_y = 0; c.clip_w = 10; c.clip_h = 12;
    uint32_t x = 99, y = 99;
    CHECK(!fe_surface_locate(-1, 2, &c, &x, &y));
    CHECK(!fe_surface_locate(10, 2, &c, &x, &y));
    CHECK(!fe_surface_locate(0, 10, &c, &x, &y));
    CHECK(x == 99 && y == 99);
    CHECK(fe_surface_locate(0, 2, &c, &x, &y) && x == 12 && y == 20);
    CHECK(fe_surface_locate(9, 9, &c, &x, &y) && x == 16 && y == 23);
    c.clip_w = 0;
    CHECK(!fe_surface_locate(0, 2, &c, &x, &y));
    return 0;
}
