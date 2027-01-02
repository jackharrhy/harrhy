static const int actors[] = { Owner };
static int choose(CJ_Endpoint src, CJ_Endpoint dst, CJ_Stream_Profile *out) {
    return cj_negotiate(src, dst, (uint8_t *)out, sizeof *out);
}
static int step(State *s, unsigned i, fe_cmd_ring_t *ring) {
    CJ_Endpoint a = {CJ_Stream_Direction_Offer, CJ_Stream_Kind_Audio, {48000,2,50,33}};
    CJ_Endpoint b = {CJ_Stream_Direction_Request, CJ_Stream_Kind_Audio, a.profile};
    CJ_Stream_Profile result;
    CHECK(choose(a,b,&result) == 16 && result.formats == 32);
    a.profile.rate = b.profile.rate = 400;
    CHECK(choose(a,b,&result) == 16 && result.rate == 400 && result.formats == 32);
    b.profile.formats = 1;
    CHECK(choose(a,b,&result) == 16 && result.rate == 400 && result.formats == 1);
    b.profile.rate = 50;
    CHECK(choose(a,b,&result) == 16 && result.rate == 50 && result.formats == 1);
    b.profile.rate = 375;
    CHECK(choose(a,b,&result) == -6 && result.rate == 50);
    a.profile.rate = b.profile.rate = 50;
    b.profile.formats = 1;
    CHECK(choose(a,b,&result) == 16 && result.formats == 1);
    a.profile.formats = 32;
    CHECK(choose(a,b,&result) == -6 && result.formats == 1);
    /* Identical payloads with different declarations must still fail. */
    a.profile = b.profile;
    b.kind = CJ_Stream_Kind_Image;
    result.width = 77;
    CHECK(choose(a,b,&result) == -6 && result.width == 77);
    a.kind = CJ_Stream_Kind_Image;
    CHECK(choose(b,a,&result) == -6 && result.width == 77);
    CHECK(cj_negotiate(a,b,(uint8_t *)&result,15) == -1 && result.width == 77);
    CHECK(choose(a,b,&result) == 16 && result.width == 48000);
    a.profile = (CJ_Stream_Profile){1920,1080,60,18};
    b.profile = (CJ_Stream_Profile){640,480,30,2};
    CHECK(choose(a,b,&result) == -6);
    a.profile.formats = 2;
    CHECK(choose(a,b,&result) == 16);
    CHECK(result.width == 640 && result.height == 360 && result.rate == 30 && result.formats == 2);
    /* Send a black and white split through the selected codec. */
    a.profile.width = a.profile.height = 32;
    CHECK(choose(a,b,&result) == 16 && result.width == 32 && result.height == 32 && result.formats == 2);
    /* The private room extensions are outside the cartridge interface. */
    a.kind = b.kind = 2;
    a.profile = b.profile = (CJ_Stream_Profile){32768,0,1,64};
    CHECK(choose(a,b,&result) == -6 && result.width == 32);
    a.kind = b.kind = CJ_Stream_Kind_Audio;
    a.profile = (CJ_Stream_Profile){48000,2,50,161};
    b.profile = (CJ_Stream_Profile){48000,2,50,160};
    CHECK(choose(a,b,&result) == -6 && result.width == 32);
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
