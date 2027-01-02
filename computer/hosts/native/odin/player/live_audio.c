#include <opus/opus.h>

// Keep the variadic libopus control call on the C side of the ABI.
int cj_opus_live_rate(OpusEncoder *encoder) {
    return opus_encoder_ctl(encoder, OPUS_SET_BITRATE(96000));
}
