// Adapted from SFML 2.6.2 examples/sound/Sound.cpp. See docs/SFML.md.
// One nonblocking tick replaces the example's console polling and sleep.
constexpr int W = 464, H = 240;
#include "example.hpp"

namespace {
SoundBuffer buffer;
Sound sound;
Music music[3];
struct Track {
    const char *name;
    SoundSource &source;
    Time duration;
};
Track tracks[] = {
    {"killdeer.wav", sound, {}},
    {"doodle_pop.ogg", music[0], {}},
    {"ding.flac", music[1], {}},
    {"ding.mp3", music[2], {}},
};
constexpr int count = sizeof tracks / sizeof tracks[0];
int current;
bool started;

void play(int i) {
    tracks[current].source.stop();
    current = i;
    tracks[current].source.play();
    started = true;
}

void key(Keyboard::Key code) {
    auto &source = tracks[current].source;
    switch (code) {
    case Keyboard::Space:
        if (!started)
            play(0);
        else if (source.getStatus() == SoundSource::Playing)
            source.pause();
        else
            source.play();
        break;
    case Keyboard::Enter:
        play(0);
        break;
    case Keyboard::Left:
        play((current + count - 1) % count);
        break;
    case Keyboard::Right:
        play((current + 1) % count);
        break;
    default:
        break;
    }
}

void secondsAt(int x, int y, Time t, unsigned color) {
    const int cs = (t.asMilliseconds() + 5) / 10;
    char text[] = "00.00 s";
    text[0] += cs / 1000 % 10;
    text[1] += cs / 100 % 10;
    text[3] += cs / 10 % 10;
    text[4] += cs % 10;
    label(window, x, y, text, color);
}

void display() {
    constexpr unsigned ink = 0xeff1ec, dim = 0xa6b1bb, mint = 0x83efc0;
    const auto status = tracks[current].source.getStatus();
    const bool done = !started && current == count - 1;
    const char *state = done ? "Complete" : !started ? "Ready" :
                        status == SoundSource::Paused ? "Paused" : "Playing";
    window.clear(rgb(0x14191f));
    label(window, 20, 12, "Sound", ink, 2);
    label(window, 374, 22, state, mint);
    label(window, 20, 56, "Source", dim);
    label(window, 268, 56, "Elapsed", dim);
    label(window, 380, 56, "Length", dim);
    for (int i = 0; i < count; ++i) {
        const int y = 79 + 22 * i;
        const Track &track = tracks[i];
        const unsigned color = i == current ? mint : ink;
        if (i == current)
            label(window, 20, y, ">", mint);
        label(window, 38, y, track.name, color);
        if (done || i < current)
            secondsAt(268, y, track.duration, dim);
        else if (i == current)
            secondsAt(268, y, track.source.getPlayingOffset(), mint);
        secondsAt(380, y, track.duration, color);
    }
    label(window, 20, 175, "48000 Hz   1 channel   16-bit PCM", dim);
    label(window, 20, 207, "Space play/pause    < > track    Enter restart", ink);
    window.display();
}
} // namespace

bool setup() {
    if (!buffer.loadFromFile("killdeer.wav"))
        return false;
    sound.setBuffer(buffer);
    tracks[0].duration = buffer.getDuration();
    const char *paths[] = {"doodle_pop.wav", "ding_flac.wav", "ding_mp3.wav"};
    for (int i = 0; i < count - 1; ++i) {
        if (!music[i].openFromFile(paths[i]))
            return false;
        tracks[i + 1].duration = music[i].getDuration();
    }
    current = 0;
    started = false;
    return true;
}

void frame() {
    if (started && tracks[current].source.getStatus() == SoundSource::Stopped) {
        if (current + 1 < count)
            play(current + 1);
        else
            started = false;
    }
    Event event{};
    while (window.pollEvent(event))
        if (event.type == Event::KeyPressed)
            key(event.key.code);
    display();
}
