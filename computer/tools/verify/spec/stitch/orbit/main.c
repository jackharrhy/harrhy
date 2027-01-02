/* Matched workload for limbo/orbit.b. Keep even the literal lettering
   identical so the two command streams can be compared instance by instance. */
#include "cj.h"
#include "fb_vec.h"
extern double sin(double);

static fb_u8 arena[128 * 1024], slab[128 * 1024];
static fb_vec_builder_t b;
static fb_u32 rect;
static int mode;
static double width, height;
#define Mint 0xffe8eb54u
#define Pink 0xff9272ffu
#define White 0xfff7f0eeu
#define Muted 0xffa19689u

static void box(int x, int y, int w, int h, fb_u32 ink) {
    fb_vec_add_instance(&b, 0, rect, x, y, w, 0, 0, h, ink);
}
static void line(double x, double y, double u, double v, fb_u32 ink) {
    double dx = u - x, dy = v - y, n = __builtin_sqrt(dx * dx + dy * dy);
    if (n < 0.001)
        return;
    double a = -dy * 2 / n, c = dx * 2 / n;
    fb_vec_add_instance(&b, 0, rect, x - a * .5, y - c * .5, dx * 1.08, a, dy * 1.08, c, ink);
}
static void label(int x, int y, int size, fb_u32 ink, const char *s) {
    static const char chars[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:/- ";
    static const unsigned glyphs[] = {
        0x7b6f, 0x2c97, 0x73e7, 0x73cf, 0x5bc9, 0x79cf, 0x79ef, 0x7249, 0x7bef, 0x7bcf,
        0x7bed, 0x6bae, 0x7927, 0x6b6e, 0x79e7, 0x79e4, 0x796f, 0x5bed, 0x7497, 0x124f,
        0x5bad, 0x4927, 0x5fed, 0x5ffd, 0x7b6f, 0x7be4, 0x7b7b, 0x7bab, 0x79cf, 0x7492,
        0x5b6f, 0x5b6a, 0x5bfd, 0x5aad, 0x5a92, 0x72a7, 0x0410, 0x12a4, 0x01c0, 0};
    for (; *s; s++, x += 4 * size) {
        int j = 0;
        while (chars[j] && chars[j] != *s)
            j++;
        if (chars[j])
            for (int k = 0; k < 15; k++)
                if (glyphs[j] & (1 << (14 - k)))
                    box(x + k % 3 * size, y + k / 3 * size, size, size, ink);
    }
}
static void draw(int tick) {
    int i;
    box(0, 0, 960, 540, 0xff181210);
    box(22, 22, 636, 496, 0xff100c0a);
    for (i = 0; i < 15; i++)
        box(46 + i * 42, 39, 1, 462, 0xff27201b);
    for (i = 0; i < 12; i++)
        box(46, 39 + i * 42, 589, 1, 0xff27201b);
    box(46, 270, 589, 1, 0xff463831);
    box(340, 39, 1, 462, 0xff463831);
    label(58, 52, 2, Muted, "XY / 01");
    label(688, 48, 8, White, "ORBIT");
    label(689, 107, 2, Mint, "XY / PHASE");
    box(688, 143, 242, 1, 0xff463831);
    label(688, 169, 2, Muted, "FREQUENCY RATIO");
    static const char *ratios[] = {"2 : 3", "3 : 5", "5 : 7"};
    for (i = 0; i < 3; i++) {
        int y = 201 + 64 * i;
        fb_u32 bg = 0xff2a211d;
        fb_u32 fg = White;
        if (i == mode) {
            bg = Mint;
            fg = 0xff181210;
        }
        box(688, y, 242, 52, bg);
        label(708, y + 16, 4, fg, ratios[i]);
        if (i == mode)
            box(898, y + 21, 10, 10, fg);
    }
    label(688, 430, 2, Muted, "PHASE");
    for (i = 0; i < 40; i++) {
        fb_u32 ink = 0xff463831;
        if (i <= tick % 240 / 6)
            ink = Pink;
        box(688 + i * 6, 458, 3, 21, ink);
    }
    const double a[] = {2., 3., 5.}, f[] = {3., 5., 7.}, pi = 3.141592653589793;
    const fb_u32 pen[] = {0xff443360, Pink, Mint};
    double phase = tick % 240 * pi / 120., x = 0, y = 0;
    for (int layer = 0; layer < 3; layer++)
        for (i = 0; i <= 416; i++) {
            double t = i * pi / 208.;
            double u = 340. + 257. * sin(a[mode] * t + phase + 0.11 * (2 - layer));
            double v = 270. + 189. * sin(f[mode] * t);
            if (i)
                line(x, y, u, v, pen[layer]);
            x = u;
            y = v;
        }
}
int32_t fe_cart_init(fe_host_h h) {
    mode = 0;
    width = 960;
    height = 540;
    return FE_OK;
}
void fe_cart_destroy(void) {}

int32_t fe_cart_tick(fe_host_h h, const uint8_t *rx, uint32_t n, uint8_t *out, uint32_t cap) {
    fe_tick_in_t tick;
    if (fe_rx_validate(rx, n, &tick, 0) < 0)
        return FE_ERR_INVALID;
    for (unsigned i = 80; i < n;) {
        const fb_u8 *r = rx + i;
        unsigned type = fb_rd_u32(r), size = fb_rd_u32(r + 4);
        if (type == 5 && size == 16) {
            width = fb_rd_u32(r + 16);
            height = fb_rd_u32(r + 20);
            if (!width || !height)
                return FE_ERR_INVALID;
        }
        if (type == 3 && size == 32 && fb_rd_u32(r + 44) == 1) {
            double x = (double)fb_rd_f32(r + 16) * 960. / width;
            double y = (double)fb_rd_f32(r + 20) * 540. / height;
            for (int j = 0; j < 3; j++)
                if (x >= 688 && x < 930 && y >= 201 + 64 * j && y < 253 + 64 * j)
                    mode = j;
        }
        i = (i + 16 + size + 15) & ~15u;
    }
    fb_arena_t a;
    fb_arena_init(&a, arena, sizeof arena);
    if (!fb_vec_begin_caps(&b, &a, 9600, 5400, FB_PLOT_MED_DISPLAY_UI, 0, 8, 1, 2048, 0, 0))
        return FE_ERR_INVALID;
    rect = fb_vec_unit_rect(&b);
    draw(tick.tick % 240);
    fb_u32 bytes;
    if (!fb_vec_finish(&b, slab, sizeof slab, &bytes))
        return FE_ERR_INVALID;
    fe_cmd_ring_t ring;
    fe_cmd_ring_init(&ring, out, cap);
    if (fe_cmd_push_vector_slab(&ring, 0, 1, b.instance_count, 11, slab, bytes) < 0)
        return FE_ERR_INVALID;
    return ring.write_pos;
}
