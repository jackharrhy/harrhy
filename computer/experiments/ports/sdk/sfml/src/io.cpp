#include <SFML/Footbag/Device.hpp>
#include <SFML/Graphics.hpp>
#include <SFML/Footbag/ClockImpl.hpp>
#include <SFML/Graphics/Font.hpp>

#ifdef FE_WASM_CXX
#include <map>
#endif
namespace fb {
static fe_host_h files;
#ifndef FE_WASM_CXX
static fb_u8 arena[2 * 1024 * 1024];
static unsigned used;
#endif
void initFiles(fe_host_h host) {
    files = host;
#ifndef FE_WASM_CXX
    used = 0;
#endif
}
File read(const char *path) {
    if (!path)
        return {};
    unsigned n = 0;
    while (n < 256 && path[n])
        n++;
    if (!n || n == 256)
        return {};
#ifdef FE_WASM_CXX
    // Keep backing bytes stable across state transitions and sound playback.
    static std::map<std::string, std::vector<fb_u8>, std::less<>> cache;
    auto it = cache.find(path);
    if (it != cache.end())
        return {it->second.data(), unsigned(it->second.size())};
#endif
    fb_u8 req[268], length[4];
    fb_wr_u32(req + 8, n);
    fb_mem_copy(req + 12, path, n);
    if (fe_sys(files, FE_SYS_VFS_STAT, req + 8, 4 + n, length, 4) != 4)
        return {};
    unsigned len = fb_rd_u32(length);
#ifdef FE_WASM_CXX
    if (!len) return {};
    std::vector<fb_u8> bytes(len);
    auto *p = bytes.data();
#else
    if (!len || len > sizeof(arena) - used)
        return {};
    auto *p = arena + used;
#endif
    fb_wr_u32(req, 0);
    fb_wr_u32(req + 4, len);
    if (fe_sys(files, FE_SYS_VFS_READ, req, 12 + n, p, len) != static_cast<int>(len))
        return {};
#ifdef FE_WASM_CXX
    cache.emplace(path, std::move(bytes));
#else
    used += (len + 15) & ~15U;
#endif
    return {p, len};
}
} // namespace fb
namespace sf {
static RenderWindow *active;
static Uint64 nextRevision;
Time priv::ClockImpl::getCurrentTime() { return microseconds(active ? active->timeUs() : 0); }
VideoMode::VideoMode() : width(0), height(0), bitsPerPixel(0) {}
VideoMode::VideoMode(unsigned w, unsigned h, unsigned bits)
    : width(w), height(h), bitsPerPixel(bits) {}
bool VideoMode::isValid() const {
    return width && height && width <= 2048 && height <= 2048 && bitsPerPixel == 32;
}
VideoMode VideoMode::getDesktopMode() {
    Vector2u d = active ? active->getSize() : Vector2u();
    return VideoMode(d.x, d.y);
}
void RenderWindow::create(VideoMode m) {
    if (!m.isValid())
        __builtin_trap();
    bind({m.width, m.height});
    open = true;
    ready = false;
    focus = false;
    elapsed = 0;
    releaseInput();
}
void RenderWindow::activate() { active = this; }
void RenderWindow::setFramerateLimit(unsigned hz) {
    if (hz && hz != 60)
        __builtin_trap();
}
void RenderWindow::beginTick(bool on, bool advance) {
    activate();
    if (advance)
        ++elapsed;
    count = readIndex = 0;
    ready = false;
    if (focus != on) {
        if (!on)
            releaseInput();
        focus = on;
        Event ev{};
        ev.type = on ? Event::GainedFocus : Event::LostFocus;
        push(ev);
    }
}
void RenderWindow::releaseInput() {
    count = readIndex = 0;
    for (bool &key : keys)
        key = false;
    for (bool &b : buttons)
        b = false;
}
void RenderWindow::push(const Event &e) {
    if (e.type == Event::KeyPressed || e.type == Event::KeyReleased) {
        if (unsigned(e.key.code) < Keyboard::KeyCount)
            keys[e.key.code] = e.type == Event::KeyPressed;
    }
    if (e.type == Event::MouseMoved) {
        pointer = {e.mouseMove.x, e.mouseMove.y};
        if (count && queue[count - 1].type == e.type) {
            queue[count - 1] = e;
            return;
        }
    }
    if (e.type == Event::MouseButtonPressed || e.type == Event::MouseButtonReleased) {
        if (unsigned(e.mouseButton.button) < Mouse::ButtonCount)
            buttons[e.mouseButton.button] = e.type == Event::MouseButtonPressed;
        pointer = {e.mouseButton.x, e.mouseButton.y};
    }
    if (count == 64) {
        releaseInput();
        return;
    }
    queue[count++] = e;
}
bool RenderWindow::pollEvent(Event &e) {
    if (readIndex == count)
        return false;
    e = queue[readIndex++];
    return true;
}
bool Keyboard::isKeyPressed(Key k) { return active && unsigned(k) < KeyCount && active->keys[k]; }
bool Mouse::isButtonPressed(Button b) {
    return active && unsigned(b) < ButtonCount && active->buttons[b];
}
Vector2i Mouse::getPosition() { return active ? active->pointer : Vector2i(); }
Vector2i Mouse::getPosition(const WindowBase &w) {
    return static_cast<const RenderWindow &>(w).pointer;
}
void Texture::bind(const Uint8 *p, unsigned w, unsigned h) {
#ifdef FE_WASM_CXX
    picture.reset();
#endif
    pixels = p;
    extent = {w, h};
    m_cacheId = ++nextRevision;
}
#ifndef FE_WASM_CXX
bool Texture::loadFromFile(const char *path) {
    auto f = fb::read(path);
    const auto *p = f.data;
    if (f.size < 18 || p[0] || p[1] || p[2] != 2 || p[16] != 32 || p[17] != 40)
        return false;
    unsigned w = fb_rd_u16(p + 12), h = fb_rd_u16(p + 14);
    if (!w || !h || w > 2048 || h > 2048 || f.size != 18 + 4 * w * h)
        return false;
    // Decode into this texture's private arena allocation once, before publication.
    opaque = true;
    for (unsigned i = 0; i < w * h; i++) {
        auto *texel = f.data + 18 + 4 * i;
        Uint8 b = texel[0];
        texel[0] = texel[2];
        texel[2] = b;
        if (texel[3] != 255)
            opaque = false;
    }
    bind(p + 18, w, h);
    return true;
}
#endif
#ifndef FE_WASM_CXX
bool Font::loadFromFile(const char *path) {
    return atlas.loadFromFile(path) && atlas.getSize() == Vector2u(160, 108);
}
const Glyph &Font::getGlyph(Uint32 c, unsigned size, bool bold, float outline) const {
    if (bold || outline || !size || size > 256)
        __builtin_trap();
    if (activeSize != size) {
        activeSize = size;
        for (int i = 0; i < 96; i++) {
            glyphs[i].advance = size * .5f;
            glyphs[i].bounds = {0, -float(size), size * .5f, float(size)};
            glyphs[i].textureRect = {i % 16 * 10 + 1, i / 16 * 18 + 1, 8, 16};
        }
    }
    return glyphs[c >= 32 && c <= 126 ? c - 32 : '?' - 32];
}
#endif
} // namespace sf
#ifndef FE_WASM_CXX
// Only the freestanding build lacks a heap.
void operator delete(void *) noexcept { __builtin_trap(); }
extern "C" void __cxa_pure_virtual() { __builtin_trap(); }
#endif
