static const int actors[] = { Owner };

static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    /* Construct the bytes independently of the encoder. */
    uint8_t rx[144] = {0};
    fe_tick_in_t tick;
    uint32_t dropped = 0;
    fb_wr_u32(rx, 42);
    fb_wr_u32(rx + 4, 100);
    fb_wr_u32(rx + 12, 1);
    fb_wr_u32(rx + 16, 1);
    fb_wr_u32(rx + 28, 42);
    fb_wr_u32(rx + 72, 64);
    fb_wr_u32(rx + 76, 3);
    for (unsigned at = 80; at < sizeof rx; at += 32) {
        fb_wr_u16(rx + at, 2);
        fb_wr_u32(rx + at + 4, 1);
        fb_wr_u32(rx + at + 8, 3334);
        fb_wr_u32(rx + at + 12, at == 80 ? 0xffffffffu : 1);
        rx[at + 16] = 'A';
    }
    CHECK(fe_rx_validate(rx, sizeof rx, &tick, &dropped) == 2);
    CHECK(tick.tick == 42 && tick.time_units_300 == 100 && dropped == 3);
    fb_wr_u32(rx + 84, 2);
    rx[96] = 0xc2;
    rx[97] = 0x80;
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == FE_ERR_INVALID);
    rx[97] = 0x9f;
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == FE_ERR_INVALID);
    rx[97] = 0xa0;
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == 2);
    fb_wr_u32(rx + 124, 0xffffffffu);
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == FE_ERR_INVALID);
    fb_wr_u32(rx + 124, 1);
    fb_wr_u32(rx + 120, 3335);
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == FE_ERR_INVALID);
    fb_wr_u32(rx + 120, 3334);
    rx[143] = 1;
    CHECK(fe_rx_validate(rx, sizeof rx, 0, 0) == FE_ERR_INVALID);
    rx[143] = 0;
    CHECK(fe_rx_validate(rx, sizeof rx - 1, 0, 0) == FE_ERR_INVALID);
    CHECK(fe_tick_decode(rx, 72, &tick) == FE_OK);
    rx[12] = 0;
    CHECK(fe_tick_decode(rx, 72, &tick) == FE_ERR_INVALID);
    rx[12] = 30;
    CHECK(fe_tick_decode(rx, 72, &tick) == FE_OK);
    rx[12] = 31;
    CHECK(fe_tick_decode(rx, 72, &tick) == FE_ERR_INVALID);
    rx[12] = 1;
    rx[28] = 41;
    CHECK(fe_tick_decode(rx, 72, &tick) == FE_ERR_INVALID);
    return 0;
}
