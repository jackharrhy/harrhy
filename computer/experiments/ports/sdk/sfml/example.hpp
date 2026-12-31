#pragma once
// Each example supplies W, H, setup() and one iteration of its event loop.
#include <SFML/Graphics.hpp>
#include <SFML/Audio.hpp>
#include <SFML/Footbag/Device.hpp>

using namespace sf;
using fb_detail::min;
using fb_detail::max;

static RenderWindow window;
static Font font;
bool setup();
void frame();

static Color rgb(unsigned c, int a = 255) { return Color(c >> 16, c >> 8, c, a); }
void label(RenderTarget &d, int x, int y, const char *s, unsigned c, int scale = 1) {
    Text t(s, font, 16);
    t.setFillColor(rgb(c));
    t.setPosition(float(x), float(y));
    t.setScale(float(scale), float(scale));
    d.draw(t);
}
extern "C" {
#include "fe_clip.h"
void __wasm_call_ctors();
}

namespace {

constexpr int kVoiceOwner = 0;
constexpr fb_u32 kAudioRate = 48000U;
constexpr fb_u32 kAudioChannels = 2U;
constexpr fb_u32 kAudioFrames = 800U;
constexpr fb_u32 kPcmPayloadBytes = 16U + kAudioFrames * kAudioChannels * 4U;
constexpr fb_u32 kMinTxBytes = 256U + kPcmPayloadBytes + 16U;

static fb_u8 pcm[kPcmPayloadBytes];
// The window has a fixed logical view. Use one physical scale for both axes,
// and invert the same transform for pointer events, including live resize.
static fe_clip_fit_t fit{1, 0, 0, 1, 1};
static unsigned heldButtons = 0U;

static void updateViewport(unsigned w, unsigned h) {
    float width = float(max(1, min(16384, int(w))));
    float height = float(max(1, min(16384, int(h))));
    fit = fe_clip_fit(W, H, width, height);
}

// Map canonical USB HID Usage Page 0x07 codes to SFML Keyboard::Key.
static Keyboard::Key mapHidKey(unsigned code) {
    if (code >= 4U && code <= 29U)
        return Keyboard::Key(Keyboard::A + int(code - 4U));
    if (code >= 30U && code <= 38U)
        return Keyboard::Key(Keyboard::Num1 + int(code - 30U));
    if (code == 39U)
        return Keyboard::Num0;
    if (code >= 58U && code <= 69U)
        return Keyboard::Key(Keyboard::F1 + int(code - 58U));
    switch (code) {
    case 224U: return Keyboard::LControl;
    case 225U: return Keyboard::LShift;
    case 226U: return Keyboard::LAlt;
    case 228U: return Keyboard::RControl;
    case 229U: return Keyboard::RShift;
    case 230U: return Keyboard::RAlt;
    case 40U:
        return Keyboard::Enter;
    case 41U:
        return Keyboard::Escape;
    case 42U:
        return Keyboard::Backspace;
    case 43U:
        return Keyboard::Tab;
    case 44U:
        return Keyboard::Space;
    case 45U:
        return Keyboard::Hyphen;
    case 46U:
        return Keyboard::Equal;
    case 47U:
        return Keyboard::LBracket;
    case 48U:
        return Keyboard::RBracket;
    case 49U:
        return Keyboard::Backslash;
    case 51U:
        return Keyboard::Semicolon;
    case 52U:
        return Keyboard::Apostrophe;
    case 53U:
        return Keyboard::Grave;
    case 54U:
        return Keyboard::Comma;
    case 55U:
        return Keyboard::Period;
    case 56U:
        return Keyboard::Slash;
    case 73U:
        return Keyboard::Insert;
    case 74U:
        return Keyboard::Home;
    case 75U:
        return Keyboard::PageUp;
    case 76U:
        return Keyboard::Delete;
    case 77U:
        return Keyboard::End;
    case 78U:
        return Keyboard::PageDown;
    case 79U:
        return Keyboard::Right;
    case 80U:
        return Keyboard::Left;
    case 81U:
        return Keyboard::Down;
    case 82U:
        return Keyboard::Up;
    default:
        return Keyboard::Unknown;
    }
}

static void handleKey(const fe_rx_event_t &ev) {
    unsigned code = ev.u[0];
    unsigned state = ev.u[1];
    if (state == 2U)
        return;
    Keyboard::Key mapped = mapHidKey(code);
    if (mapped == Keyboard::Unknown)
        return;
    Event e{};
    e.type = state ? Event::KeyPressed : Event::KeyReleased;
    e.key.code = mapped;
    e.key.scancode = Keyboard::Scan::Unknown;
    e.key.shift = (ev.u[2] & FE_MOD_SHIFT) != 0U;
    e.key.control = (ev.u[2] & FE_MOD_CTRL) != 0U;
    e.key.alt = (ev.u[2] & FE_MOD_ALT) != 0U;
    e.key.system = (ev.u[2] & FE_MOD_META) != 0U;
    window.push(e);
}

static void handlePointer(const fe_rx_event_t &ev) {
    unsigned kind = ev.u[1];
    if (kind == FE_PTR_KIND_LEAVE) {
        window.releaseInput();
        heldButtons = 0U;
        return;
    }
    if (!(ev.f[0] >= -32768.0f && ev.f[0] <= 32768.0f &&
          ev.f[1] >= -32768.0f && ev.f[1] <= 32768.0f))
        return;

    int cx = int(fb_detail::floor((ev.f[0] - fit.left) / fit.scale));
    int cy = int(fb_detail::floor((ev.f[1] - fit.top) / fit.scale));
    if (!heldButtons && (cx < 0 || cx >= W || cy < 0 || cy >= H))
        return;
    cx = max(0, min(W - 1, cx));
    cy = max(0, min(H - 1, cy));

    Event e{};
    if (kind == FE_PTR_KIND_MOVE) {
        e.type = Event::MouseMoved;
        e.mouseMove.x = cx;
        e.mouseMove.y = cy;
        window.push(e);
    } else if (kind == FE_PTR_KIND_DOWN || kind == FE_PTR_KIND_UP) {
        unsigned next = ev.u[0] & 7U;
        unsigned changed = heldButtons ^ next;
        heldButtons = next;
        for (int b = 0; b < 3; b++) {
            if (changed & (1U << b)) {
                e.type = (heldButtons & (1U << b))
                             ? Event::MouseButtonPressed
                             : Event::MouseButtonReleased;
                e.mouseButton.button = Mouse::Button(b);
                e.mouseButton.x = cx;
                e.mouseButton.y = cy;
                window.push(e);
            }
        }
    } else if (kind == FE_PTR_KIND_WHEEL) {
        e.type = Event::MouseWheelScrolled;
        e.mouseWheelScroll.x = cx;
        e.mouseWheelScroll.y = cy;
        e.mouseWheelScroll.delta = -ev.f[5];
        window.push(e);
    }
}

static fb_i32 fe_cmd_audio_pcm_push(fe_cmd_ring_t *ring, fb_u32 rate, fb_u32 channels,
                                    fb_u32 frames, fb_u8 *buf, fb_u32 bufBytes) {
    fb_wr_u32(buf + 0U, rate);
    fb_wr_u32(buf + 4U, channels);
    fb_wr_u32(buf + 8U, frames);
    fb_wr_u32(buf + 12U, 0U);
    return fe_cmd_ring_push(ring, FE_CMD_AUDIO_PCM_PUSH, 0U, buf, bufBytes);
}

} // namespace

extern "C" fb_i32 fe_cart_init(fe_host_h h) {
#ifndef FE_WASM_CXX
    __wasm_call_ctors();
#endif
    fb_u8 req[4], rsp[FE_HOST_CAPS_BYTES];
    fe_host_caps_t caps;
    fb_wr_u32(req, FE_HOST_CAPS_SCHEMA);
    if (fe_sys(h, FE_SYS_HOST_CAPS, req, 4U, rsp, sizeof rsp) != FE_HOST_CAPS_BYTES ||
        fe_host_caps_decode(rsp, sizeof rsp, &caps) != FE_OK ||
        !(caps.granted_authority & FE_CAP_FILES) ||
        caps.max_tx_bytes < kMinTxBytes || caps.max_commands < 2 ||
        caps.max_pcm_frames < kAudioFrames ||
        caps.pcm_rate != kAudioRate)
        return FE_ERR_UNSUPPORTED;

    updateViewport(caps.display_width, caps.display_height);
    fb::initGraphics(caps);
    fb::initFiles(h);
    fb::resetAudio();
    fb::soundOwner(kVoiceOwner);
#ifdef FE_WASM_CXX
    // Full games may supply their own fonts instead of the example atlas.
    if (fb::read("spleen.tga").size && !font.loadFromFile("spleen.tga"))
#else
    if (!font.loadFromFile("spleen.tga"))
#endif
        return FE_ERR_NOT_FOUND;

    heldButtons = 0U;
    window.create(VideoMode(W, H));
    window.activate();
    window.setFramerateLimit(60);
    if (!setup())
        return FE_ERR_INVALID;
    fb_wr_u32(pcm + 0U, kAudioRate);
    fb_wr_u32(pcm + 4U, kAudioChannels);
    fb_wr_u32(pcm + 8U, kAudioFrames);
    fb_wr_u32(pcm + 12U, 0U);
    return FE_OK;
}

extern "C" fb_i32 fe_cart_tick(fe_host_h, const fb_u8 *rx, fb_u32 n, fb_u8 *out, fb_u32 cap) {
    fe_tick_in_t in;
    fb_u32 dropped = 0U;
    if (fe_rx_validate(rx, n, &in, &dropped) < 0 || in.dt_units_300 != FE_TIME_STEP_60HZ)
        return FE_ERR_INVALID;

    fe_cmd_ring_t ring;
    constexpr fb_u32 audioBytes = (FE_CMD_HEADER_BYTES + kPcmPayloadBytes + 15U) & ~15U;
    if (cap < kMinTxBytes)
        return FE_ERR_OVERFLOW;
    fe_cmd_ring_init(&ring, out, cap - audioBytes);
    window.beginTick(true, true);
    if (dropped) {
        window.releaseInput();
        heldButtons = 0U;
    }

    fb_u32 pos = FE_RX_HEADER_BYTES;
    while (pos < n) {
        fe_rx_event_t ev;
        if (fe_rx_next(rx, n, &pos, &ev))
            return FE_ERR_INVALID;
        if (ev.tag == FE_RX_VIEWPORT)
            updateViewport(ev.u[0], ev.u[1]);
        else if (ev.tag == FE_RX_HID_PTR)
            handlePointer(ev);
        else if (ev.tag == FE_RX_HID_KEY)
            handleKey(ev);
    }

    fb::beginFrame(&ring, fit.x, fit.y);
    fb::soundOwner(kVoiceOwner);
    window.activate();
    if (window.isOpen())
        frame();
    if (!window.isOpen()) {
        // Publish one terminal transaction. Never present a half-drawn frame
        // or keep ticking a closed window to imitate an idle application.
        fe_cmd_ring_init(&ring, out, cap);
        if (fe_cmd_push_ui(&ring, FE_UI_CLOSE, 1.f) != FE_OK)
            return FE_ERR_OVERFLOW;
        return fb_i32(ring.write_pos);
    }
    if (!window.presented())
        return FE_ERR_INVALID;

    fb::mix(pcm + 16U, kAudioFrames, kVoiceOwner);

    if (!fb::endFrame())
        return FE_ERR_OVERFLOW;
    ring.cap = cap;
    ++ring.budget.max_commands;
    if (fe_cmd_audio_pcm_push(&ring, kAudioRate, kAudioChannels, kAudioFrames, pcm,
                              sizeof pcm) != FE_OK)
        return FE_ERR_OVERFLOW;
    return fb_i32(ring.write_pos);
}

extern "C" void fe_cart_destroy() {}
