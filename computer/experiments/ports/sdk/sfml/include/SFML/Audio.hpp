#pragma once
#include <SFML/Config.hpp>
#ifdef FE_WASM_CXX
#include <string>
#endif
#include <SFML/System/Time.hpp>
namespace sf {
class SoundBuffer {
    const Uint8 *samples = nullptr;
    unsigned count = 0;

  public:
#ifdef FE_WASM_CXX
    bool loadFromFile(const std::string &s) { return loadFromFile(s.c_str()); }
#endif
    bool loadFromFile(const char *path);
    unsigned getSampleCount() const { return count; }
    unsigned getSampleRate() const { return samples ? 48000 : 0; }
    unsigned getChannelCount() const { return samples ? 1 : 0; }
    Time getDuration() const { return microseconds(Int64(count) * 1000000 / 48000); }
    float sample(unsigned n) const;
};
class SoundSource {
    const SoundBuffer *buffer = nullptr;
    float volume = 100, pitch = 1;
    unsigned serial = 0;

  protected:
    SoundSource() = default;
    explicit SoundSource(const SoundBuffer &source) : buffer(&source) {}
    void setBuffer(const SoundBuffer &source) {
        stop();
        buffer = &source;
    }

  public:
    enum Status { Stopped, Paused, Playing };
    void setVolume(float value) { volume = value < 0 ? 0 : value > 100 ? 100 : value; }
    void setPitch(float value) { pitch = value >= 0.125f && value <= 8 ? value : 1; }
    float getPitch() const { return pitch; }
    float getVolume() const { return volume; }
    void play();
    void pause();
    void stop();
    Status getStatus() const;
    Time getPlayingOffset() const;
};
class Sound : public SoundSource {
  public:
    Sound() = default;
#ifdef FE_WASM_CXX
    ~Sound() { stop(); }
#endif
    explicit Sound(const SoundBuffer &source) : SoundSource(source) {}
    using SoundSource::setBuffer;
};
// This profile reads predecoded WAV from the same init-time file arena as
// SoundBuffer. Playback itself never needs filesystem access.
class Music : public SoundSource {
    SoundBuffer track;

  public:
    Music() = default;
    Music(const Music &) = delete;
    Music &operator=(const Music &) = delete;
    bool openFromFile(const char *path) {
        stop();
        if (!track.loadFromFile(path))
            return false;
        setBuffer(track);
        return true;
    }
    Time getDuration() const { return track.getDuration(); }
    unsigned getSampleRate() const { return track.getSampleRate(); }
    unsigned getChannelCount() const { return track.getChannelCount(); }
};
} // namespace sf
