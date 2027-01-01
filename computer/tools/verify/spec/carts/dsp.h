static const int actors[] = { Owner, Owner };
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    /* One-sample stereo delay. The impulse falls on the last input frame. */
    uint8_t pcm[16 + 128*8];
    fb_wr_u32(pcm, 48000);
    fb_wr_u32(pcm+4, 2);
    fb_wr_u32(pcm+8, 128);
    fb_wr_u32(pcm+12, 0);
    for (unsigned frame = 0; frame < 128; frame++) {
        float input = i == 0 && frame == 127 ? 0.5f : 0;
        fb_wr_f32(pcm+16+frame*8, input);
        fb_wr_f32(pcm+20+frame*8, s->delay);
        s->delay = input;
    }
    CHECK(!fe_cmd_ring_push(ring, FE_CMD_AUDIO_PCM_PUSH, 0, pcm, sizeof pcm));
    CHECK(fe_tx_validate(ring->buf, ring->write_pos, 0) == (int)ring->count);
    fb_wr_u32(ring->buf+24, 0x7fc00000);
    CHECK(fe_tx_validate(ring->buf, ring->write_pos, 0) < 0);
    fb_wr_u32(ring->buf+24, 0);
    return 0;
}
