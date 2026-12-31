#include <SFML/Footbag/Device.hpp>
#include <SFML/Audio.hpp>
namespace {
struct Voice {
    const sf::SoundBuffer *buffer;
    float cursor, pitch, gain;
    unsigned id;
    int owner;
    bool paused;
};
Voice voices[16];
unsigned sequence;
int current;
Voice *voice(unsigned id) {
    if (id)
        for (auto &v : voices)
            if (v.buffer && v.id == id)
                return &v;
    return nullptr;
}
} // namespace
namespace sf {
bool SoundBuffer::loadFromFile(const char *path) {
    auto f = fb::read(path);
    auto p = f.data;
    if (f.size < 46 || fb_rd_u32(p) != 0x46464952 || fb_rd_u32(p + 4) != f.size - 8 ||
        fb_rd_u32(p + 8) != 0x45564157 || fb_rd_u32(p + 12) != 0x20746d66 ||
        fb_rd_u32(p + 16) != 16 || fb_rd_u16(p + 20) != 1 || fb_rd_u16(p + 22) != 1 ||
        fb_rd_u32(p + 24) != 48000 || fb_rd_u16(p + 34) != 16 || fb_rd_u32(p + 36) != 0x61746164 ||
        fb_rd_u32(p + 40) != f.size - 44 || (f.size & 1))
        return false;
    samples = p + 44;
    count = (f.size - 44) / 2;
    return true;
}
float SoundBuffer::sample(unsigned i) const {
    if (i >= count)
        return 0;
    int u = fb_rd_u16(samples + 2 * i);
    return (u >= 32768 ? u - 65536 : u) * (1.f / 32768);
}
SoundSource::Status SoundSource::getStatus() const {
    auto *v = voice(serial);
    return v ? (v->paused ? Paused : Playing) : Stopped;
}
Time SoundSource::getPlayingOffset() const {
    auto *v = voice(serial);
    return v ? seconds(v->cursor / 48000.f) : Time::Zero;
}
void SoundSource::pause() {
    if (auto *v = voice(serial))
        v->paused = true;
}
void SoundSource::stop() {
    if (auto *v = voice(serial))
        v->buffer = nullptr;
    serial = 0;
}
void SoundSource::play() {
    if (auto *v = voice(serial)) {
        if (v->paused) {
            v->paused = false;
            return;
        }
        stop();
    }
    if (!buffer || !buffer->getSampleCount())
        return;
    serial = ++sequence;
    Voice *free = &voices[serial % 16];
    for (auto &v : voices)
        if (!v.buffer) {
            free = &v;
            break;
        }
    *free = {buffer, 0, pitch, volume * .01f, serial, current, false};
}
} // namespace sf
namespace fb {
void resetAudio() {
    for (auto &v : voices)
        v = {};
    sequence = 0;
    current = 0;
}
void soundOwner(int index) { current = index; }
#ifdef FE_WASM_CXX
static Stream stream;
void setStream(Stream source) { stream = source; }
#endif
void mix(fb_u8 *dst, unsigned frames, int audible) {
#ifdef FE_WASM_CXX
    float music[1600]{};
    if (stream && frames <= 800) stream(music, frames);
#endif
    for (unsigned i = 0; i < frames; i++) {
        float sum = 0;
        for (auto &v : voices) {
            if (!v.buffer || v.paused)
                continue;
            unsigned pos = unsigned(v.cursor);
            if (v.owner == audible) {
                float a = v.buffer->sample(pos), b = v.buffer->sample(pos + 1);
                sum += (a + (b - a) * (v.cursor - pos)) * v.gain;
            }
            v.cursor += v.pitch;
            if (v.cursor >= v.buffer->getSampleCount())
                v.buffer = nullptr;
        }
#ifdef FE_WASM_CXX
        for (unsigned channel = 0; channel < 2; ++channel) {
            float v = sum + (i < 800 ? music[2 * i + channel] : 0);
            fb_wr_f32(dst + 8*i + 4*channel, v > 1 ? 1 : v < -1 ? -1 : v);
        }
#else
        sum = sum > 1 ? 1 : sum < -1 ? -1 : sum;
        fb_wr_f32(dst + 8 * i, sum);
        fb_wr_f32(dst + 8 * i + 4, sum);
#endif
    }
}
} // namespace fb
