#pragma once
extern "C" {
#include "fe_posix.h"
}
namespace fb {
void initFiles(fe_host_h host);
struct File {
    unsigned char *data;
    unsigned size;
};
File read(const char *path);
void initGraphics(const fe_host_caps_t &);
void beginFrame(fe_cmd_ring_t *, float scaleX, float scaleY);
bool endFrame();
void resetAudio();
void soundOwner(int index);
#ifdef FE_WASM_CXX
// Pull interleaved stereo samples on the guest clock before mixing effects.
using Stream = void (*)(float *, unsigned);
void setStream(Stream);
#endif
void mix(fb_u8 *stereo, unsigned frames, int audible);
} // namespace fb
