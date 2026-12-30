/* C SDK bindings for the command ring, ROM font and QOA decoder. */
#include "fe_posix.h"
#include "board/fb_bios_font.h"
#include "board/fb_qoa.h"

fb_u32 instances_left(const fe_cmd_ring_t *ring) {
  return ring->budget.max_frame_instances - ring->instances;
}

fb_u32 engine_decode_stereo(const fb_u8 *src, fb_u32 size, fb_i16 *dst) {
  fb_qoa_desc_t q;
  fb_u32 frames;
  q.channels = 2;
  q.samplerate = 48000;
  if (fb_qoa_decode_frame(src, size, &q, dst, &frames) != size)
    return 0;
  return frames;
}

const fb_u8 *engine_font(void) { return fb_spleen_8x16; }

#include "odin/posix/frame.h"

void fe_cart_destroy(void) {}
