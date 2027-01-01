static const int actors[] = { Owner };
static int choose(unsigned kind, uint32_t *src, uint32_t *dst, uint32_t *out) {
    return cj_negotiate(kind, (uint8_t *)src, (uint8_t *)dst, (uint8_t *)out);
}
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    uint32_t a[] = {48000,2,50,33}, b[] = {48000,2,50,33}, result[4];
    CHECK(choose(1,a,b,result) == 16 && result[3] == 32);
    b[3] = 1;
    CHECK(choose(1,a,b,result) == 16 && result[3] == 1);
    a[3] = 32;
    CHECK(choose(1,a,b,result) == -6 && result[3] == 1);
    uint32_t src[] = {1920,1080,60,18}, dst[] = {640,480,30,2};
    CHECK(choose(0,src,dst,result) == -6);
    src[3] = 2;
    CHECK(choose(0,src,dst,result) == 16);
    CHECK(result[0] == 640 && result[1] == 360 && result[2] == 30 && result[3] == 2);
    /* Send a black and white split through the selected codec. */
    src[0] = src[1] = 32;
    CHECK(choose(0,src,dst,result) == 16 && result[0] == 32 && result[1] == 32 && result[3] == 2);
    uint8_t pixels[32*32*4];
    for (unsigned j = 0; j < sizeof pixels; j += 4) {
        pixels[j] = pixels[j+1] = pixels[j+2] = j % 128 < 64 ? 0 : 255;
        pixels[j+3] = 255;
    }
    uint32_t surface = FE_ALLOC_MAKE(1,1);
    CHECK(!fe_cmd_push_surface_create(ring, surface, 32, 32));
    CHECK(!fe_cmd_push_surface_upload_rect(ring, surface, 0, 0, 32, 32, pixels, sizeof pixels));
    return 0;
}
