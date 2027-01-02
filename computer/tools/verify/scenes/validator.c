#include "fe_posix.h"
#include <assert.h>
#include <stdio.h>

static int check(fe_gpu_state_t *s, int first) {
    _Alignas(64) fb_u8 data[2048];
    fe_cmd_ring_t r = {0};
    fe_cmd_ring_init(&r, data, sizeof data);
    fe_draw_instance_t item = {0};
    item.rot[3] = 1;
    item.scale[0] = item.scale[1] = item.scale[2] = 1;
    for (int i = 0; i < 2; i++) {
        if (i == first)
            assert(fe_cmd_gpu_state(&r, NULL, NULL, 0, 1, s) >= 0);
        assert(fe_cmd_gpu_run(&r, 1, 0, 0, 0, 0, 0, (float[4]){0}) >= 0);
        assert(fe_cmd_push_draw_instances(&r, 1, 0, 0, 0, &item, 1) >= 0);
    }
    return fe_tx_validate(data, r.write_pos, 0);
}

int main(void) {
    for (int first = 0; first < 2; first++) {
        fe_gpu_state_t s;
        fe_gpu_state_init(&s);
        s.color_mask = 0;
        assert(check(&s, first) == 5);
        s.format = FE_DEPTH_D16;
        assert(check(&s, first) == FE_ERR_INVALID);
        s.format = FE_DEPTH_D32;
        s.clear_depth = 0.5f;
        assert(check(&s, first) == FE_ERR_INVALID);
        s.clear_depth = 1;
        s.clear_rgba8 = 0;
        assert(check(&s, first) == FE_ERR_INVALID);
    }
    puts("Validated implicit and explicit depth attachments in both orders");
}
