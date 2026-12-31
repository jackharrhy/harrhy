/* Raylib's custom platform. rlgl calls the guest GL adapter directly. */
#include "rcore.c"
#include "gl/fe_gl.h"

#include "fe_clip.h"
#include "fe_raylib_rt.h"
#include <fb_libc.h>

/* --- Freestanding POSIX shims required by upstream Raylib --- */

char *asctime(const struct tm *t) {
    static char value[64];
    static const char days[] = "SunMonTueWedThuFriSat";
    static const char months[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
    if (!t || t->tm_wday < 0 || t->tm_wday > 6 || t->tm_mon < 0 || t->tm_mon > 11) {
        return NULL;
    }
    snprintf(value, sizeof(value), "%.3s %.3s %2d %02d:%02d:%02d %04d\n",
             days + t->tm_wday * 3, months + t->tm_mon * 3,
             t->tm_mday, t->tm_hour, t->tm_min, t->tm_sec, t->tm_year + 1900);
    return value;
}

char *getcwd(char *buf, size_t size) {
    if (!buf || size < 2U) {
        return NULL;
    }
    buf[0] = '/';
    buf[1] = '\0';
    return buf;
}

int chdir(const char *path) {
    if (!path) return -1;
    if (strcmp(path, "/") == 0 || strcmp(path, ".") == 0) return 0;
    return -1;
}

int access(const char *path, int mode) {
    (void)path;
    (void)mode;
    return -1;
}

int stat(const char *path, struct stat *buf) {
    (void)path;
    (void)buf;
    return -1;
}

int mkdir(const char *path, int mode) {
    (void)path;
    (void)mode;
    return -1;
}

int usleep(unsigned int usec) {
    (void)usec;
    return 0;
}

int InitPlatform(void) {
    CORE.Window.render = CORE.Window.screen;
    CORE.Window.currentFbo = CORE.Window.screen;
    fe_gl_init(GetScreenWidth(), GetScreenHeight());
    CORE.Window.ready = true;
    InitTimer();
    CORE.Storage.basePath = GetWorkingDirectory();
    return 0;
}

void ClosePlatform(void) { fe_gl_shutdown(); }

Vector2 GetWindowScaleDPI(void) { return (Vector2){1, 1}; }

double GetTime(void) {
    return (double)fb_libc_time_units_300() / 300.0;
}

bool WindowShouldClose(void) {
    return CORE.Window.shouldClose;
}

void DrawFPS(int posX, int posY) {
    (void)posX;
    (void)posY;
}

__attribute__((weak)) void raylib_app_destroy(void) {}

/* --- Runtime state --- */

static fe_host_caps_t g_caps;
static fe_clip_fit_t fit;
static fb_u32 g_inited;
static fb_u32 g_prev_legacy_buttons;

static char g_held_keys[MAX_KEYBOARD_KEYS];
static char g_held_mouse[MAX_MOUSE_BUTTONS];

/* --- USB HID Usage Page 0x07 -> Raylib KeyboardKey --- */

static int hid_usage_to_raylib(fb_u32 usage) {
    if (usage >= 4U && usage <= 29U) {
        return KEY_A + (int)(usage - 4U);
    }
    if (usage >= 30U && usage <= 38U) {
        return KEY_ONE + (int)(usage - 30U);
    }
    if (usage >= 58U && usage <= 69U) {
        return KEY_F1 + (int)(usage - 58U);
    }
    switch (usage) {
    case 39U: return KEY_ZERO;
    case 40U: return KEY_ENTER;
    case 41U: return KEY_ESCAPE;
    case 42U: return KEY_BACKSPACE;
    case 43U: return KEY_TAB;
    case 44U: return KEY_SPACE;
    case 45U: return KEY_MINUS;
    case 46U: return KEY_EQUAL;
    case 47U: return KEY_LEFT_BRACKET;
    case 48U: return KEY_RIGHT_BRACKET;
    case 49U: return KEY_BACKSLASH;
    case 51U: return KEY_SEMICOLON;
    case 52U: return KEY_APOSTROPHE;
    case 53U: return KEY_GRAVE;
    case 54U: return KEY_COMMA;
    case 55U: return KEY_PERIOD;
    case 56U: return KEY_SLASH;
    case 73U: return KEY_INSERT;
    case 74U: return KEY_HOME;
    case 75U: return KEY_PAGE_UP;
    case 76U: return KEY_DELETE;
    case 77U: return KEY_END;
    case 78U: return KEY_PAGE_DOWN;
    case 79U: return KEY_RIGHT;
    case 80U: return KEY_LEFT;
    case 81U: return KEY_DOWN;
    case 82U: return KEY_UP;
    case 224U: return KEY_LEFT_CONTROL;
    case 225U: return KEY_LEFT_SHIFT;
    case 226U: return KEY_LEFT_ALT;
    case 227U: return KEY_LEFT_SUPER;
    case 228U: return KEY_RIGHT_CONTROL;
    case 229U: return KEY_RIGHT_SHIFT;
    case 230U: return KEY_RIGHT_ALT;
    case 231U: return KEY_RIGHT_SUPER;
    default: return KEY_NULL;
    }
}

static float normalize_wheel(float raw) {
    float v;
    if (raw == 0.0f) return 0.0f;
    /* Browser wheel deltaY > 0 scrolls down; Raylib wheel < 0 scrolls down. */
    v = -raw;
    if (v > 10.0f || v < -10.0f) {
        v /= 40.0f;
        if (v > 0.0f && v < 1.0f) v = 1.0f;
        if (v < 0.0f && v > -1.0f) v = -1.0f;
    } else if (v > 0.0f && v < 1.0f) {
        v = 1.0f;
    } else if (v < 0.0f && v > -1.0f) {
        v = -1.0f;
    }
    if (v > 4.0f) v = 4.0f;
    if (v < -4.0f) v = -4.0f;
    return v;
}

static void queue_key_pressed(int key) {
    if (CORE.Input.Keyboard.keyPressedQueueCount < MAX_KEY_PRESSED_QUEUE) {
        CORE.Input.Keyboard.keyPressedQueue[CORE.Input.Keyboard.keyPressedQueueCount++] = key;
    }
}

static void queue_char_pressed(int ch) {
    if (CORE.Input.Keyboard.charPressedQueueCount < MAX_CHAR_PRESSED_QUEUE) {
        CORE.Input.Keyboard.charPressedQueue[CORE.Input.Keyboard.charPressedQueueCount++] = ch;
    }
}

static void apply_legacy_button(fb_u32 cur, fb_u32 pressed, fb_u32 mask, int rk, char *tap_keys) {
    if ((pressed & mask) != 0U) {
        tap_keys[rk] = 1;
        queue_key_pressed(rk);
    }
    g_held_keys[rk] = ((cur & mask) != 0U) ? 1 : 0;
}

/* The cart projects logical units. Stitch owns physical coverage. */
static void resize_window(fb_u32 w, fb_u32 h) {
#ifdef FE_RAYLIB_FIXED_GRID
    fit = fe_clip_fit(GetScreenWidth(), GetScreenHeight(), w, h);
    fe_gl_fit(fit.x, fit.y);
#else
    if (w == CORE.Window.screen.width && h == CORE.Window.screen.height) return;
    fe_gl_resize(w, h);
    CORE.Window.previousScreen = CORE.Window.screen;
    CORE.Window.screen = (Size){w,h};
    CORE.Window.currentFbo = CORE.Window.screen;
    CORE.Window.resizedLastFrame = true;
    rlSetFramebufferWidth(w);
    rlSetFramebufferHeight(h);
    SetupViewport(w,h);
#endif
}

static void process_input(const fe_tick_in_t *tin, const fb_u8 *src, fb_u32 size, fb_u32 dropped) {
    char tap_keys[MAX_KEYBOARD_KEYS];
    char tap_mouse[MAX_MOUSE_BUTTONS];
    int fb_w = GetScreenWidth();
    int fb_h = GetScreenHeight();
    int k;

    memcpy(CORE.Input.Keyboard.previousKeyState, CORE.Input.Keyboard.currentKeyState,
           sizeof(CORE.Input.Keyboard.currentKeyState));
    memset(CORE.Input.Keyboard.keyRepeatInFrame, 0, sizeof(CORE.Input.Keyboard.keyRepeatInFrame));
    CORE.Input.Keyboard.keyPressedQueueCount = 0;
    CORE.Input.Keyboard.charPressedQueueCount = 0;

    memcpy(CORE.Input.Mouse.previousButtonState, CORE.Input.Mouse.currentButtonState,
           sizeof(CORE.Input.Mouse.currentButtonState));
    CORE.Input.Mouse.previousPosition = CORE.Input.Mouse.currentPosition;
    CORE.Input.Mouse.previousWheelMove = CORE.Input.Mouse.currentWheelMove;
    CORE.Input.Mouse.currentWheelMove = (Vector2){ 0.0f, 0.0f };

    memset(tap_keys, 0, sizeof(tap_keys));
    memset(tap_mouse, 0, sizeof(tap_mouse));

    if (dropped > 0U) {
        memset(g_held_keys, 0, sizeof(g_held_keys));
        memset(g_held_mouse, 0, sizeof(g_held_mouse));
    }

    if (size >= FE_RX_HEADER_BYTES) {
        fb_u32 cursor = FE_RX_HEADER_BYTES;
        fe_rx_event_t ev;
        while (cursor < size) {
            if (fe_rx_next(src, size, &cursor, &ev) != FE_OK) {
                break;
            }
            if (ev.tag == FE_RX_HID_KEY) {
                int rk = hid_usage_to_raylib(ev.u[0]);
                fb_u32 st = ev.u[1];
                if (rk > 0 && rk < MAX_KEYBOARD_KEYS) {
                    if (st == 1U) {
                        if (!g_held_keys[rk]) {
                            tap_keys[rk] = 1;
                            queue_key_pressed(rk);
                        }
                        g_held_keys[rk] = 1;
                    } else if (st == 2U) {
                        g_held_keys[rk] = 1;
                        CORE.Input.Keyboard.keyRepeatInFrame[rk] = 1;
                    } else {
                        g_held_keys[rk] = 0;
                    }
                }
            } else if (ev.tag == FE_RX_HID_TEXT) {
                fb_u32 i;
                for (i = 0U; i < ev.len; ++i) {
                    unsigned char ch = src[ev.off + i];
                    if (ch >= 0x20U && ch < 0x7FU) {
                        queue_char_pressed((int)ch);
                    }
                }
            } else if (ev.tag == FE_RX_HID_PTR) {
                float px = ev.f[0];
                float py = ev.f[1];
                float wx = ev.f[4];
                float wy = ev.f[5];
                fb_u32 btns = ev.u[0];
                fb_u32 kind = ev.u[1];
                float sx = (px - fit.left) / fit.scale;
                float sy = (py - fit.top) / fit.scale;

                if (sx < 0.0f) sx = 0.0f;
                if (fb_w > 0 && sx > (float)(fb_w - 1)) sx = (float)(fb_w - 1);
                if (sy < 0.0f) sy = 0.0f;
                if (fb_h > 0 && sy > (float)(fb_h - 1)) sy = (float)(fb_h - 1);

                if (kind == FE_PTR_KIND_LEAVE) {
                    CORE.Input.Mouse.cursorOnScreen = false;
                    g_held_mouse[MOUSE_BUTTON_LEFT] = 0;
                    g_held_mouse[MOUSE_BUTTON_RIGHT] = 0;
                    g_held_mouse[MOUSE_BUTTON_MIDDLE] = 0;
                } else {
                    int b;
                    CORE.Input.Mouse.cursorOnScreen = true;
                    CORE.Input.Mouse.currentPosition = (Vector2){ sx, sy };
                    for (b = 0; b < 3; ++b) {
                        char down = ((btns & (1U << b)) != 0U) ? 1 : 0;
                        if (kind == FE_PTR_KIND_DOWN && down && !g_held_mouse[b]) {
                            tap_mouse[b] = 1;
                        }
                        g_held_mouse[b] = down;
                    }
                    if (kind == FE_PTR_KIND_WHEEL) {
                        float dx = normalize_wheel(wx);
                        float dy = normalize_wheel(wy);
                        CORE.Input.Mouse.currentWheelMove.x += dx;
                        CORE.Input.Mouse.currentWheelMove.y += dy;
                        if (CORE.Input.Mouse.currentWheelMove.x > 4.0f) CORE.Input.Mouse.currentWheelMove.x = 4.0f;
                        if (CORE.Input.Mouse.currentWheelMove.x < -4.0f) CORE.Input.Mouse.currentWheelMove.x = -4.0f;
                        if (CORE.Input.Mouse.currentWheelMove.y > 4.0f) CORE.Input.Mouse.currentWheelMove.y = 4.0f;
                        if (CORE.Input.Mouse.currentWheelMove.y < -4.0f) CORE.Input.Mouse.currentWheelMove.y = -4.0f;
                    }
                }
            }
        }
    }

    if ((tin->buttons | tin->buttons_pressed | g_prev_legacy_buttons) != 0U) {
        fb_u32 active = tin->buttons | tin->buttons_pressed;
        apply_legacy_button(active, tin->buttons_pressed, FE_BTN_JUMP, KEY_SPACE, tap_keys);
        apply_legacy_button(active, tin->buttons_pressed, FE_BTN_ALT_1, KEY_R, tap_keys);
        apply_legacy_button(active, tin->buttons_pressed, FE_BTN_ALT_2, KEY_P, tap_keys);
        apply_legacy_button(active, tin->buttons_pressed, FE_BTN_INTERACT, KEY_ENTER, tap_keys);
        g_prev_legacy_buttons = tin->buttons;
    }

    for (k = 0; k < MAX_KEYBOARD_KEYS; ++k) {
        CORE.Input.Keyboard.currentKeyState[k] = g_held_keys[k] | tap_keys[k];
    }
    for (k = 0; k < 3; ++k) {
        CORE.Input.Mouse.currentButtonState[k] = g_held_mouse[k] | tap_mouse[k];
    }
}

/* --- FE-POSIX v1 cartridge entrypoints --- */

fb_i32 fe_cart_init(fe_host_h host) {
    fb_u8 req[4];
    fb_u8 rsp[FE_HOST_CAPS_BYTES];
    int w, h;

    fb_mem_zero(&g_caps, (fb_u32)sizeof(g_caps));
    memset(g_held_keys, 0, sizeof(g_held_keys));
    memset(g_held_mouse, 0, sizeof(g_held_mouse));
    g_prev_legacy_buttons = 0U;
    g_inited = 0U;

    fb_wr_u32(req, FE_HOST_CAPS_SCHEMA);
    if (fe_sys(host, FE_SYS_HOST_CAPS, req, 4U, rsp, (fb_u32)sizeof(rsp)) == (fb_i32)FE_HOST_CAPS_BYTES) {
        (void)fe_host_caps_decode(rsp, (fb_u32)sizeof(rsp), &g_caps);
    }

    if (g_caps.bytes != FE_HOST_CAPS_BYTES) return FE_ERR_UNSUPPORTED;
    fe_gl_texture_budget(g_caps.max_live_asset_bytes);
    fit = (fe_clip_fit_t){1, 0, 0, 1, 1};

    raylib_app_init();
#ifdef FE_RAYLIB_RESUME
    {
        extern int raylib_app_resume(fe_host_h);
        if (raylib_app_resume(host) != FE_OK) return FE_ERR_INVALID;
    }
#endif

    if (!IsWindowReady()) {
        return FE_ERR_INVALID;
    }
    w = GetScreenWidth();
    h = GetScreenHeight();
    if (w <= 0 || h <= 0) {
        return FE_ERR_INVALID;
    }

    CORE.Time.current = GetTime();
    CORE.Time.previous = CORE.Time.current;
    CORE.Time.frame = 1.0 / 60.0;
    g_inited = 1U;
    return FE_OK;
}

fb_i32 fe_cart_tick(fe_host_h host, const fb_u8 *src, fb_u32 size, fb_u8 *dst, fb_u32 cap) {
    fe_tick_in_t tin;
    fb_u32 dropped = 0U;
    fe_cmd_ring_t ring;
    int rc;

    (void)host;
    if (!g_inited || !src || !dst) {
        return FE_ERR_INVALID;
    }
    if (size == FE_TICK_BYTES) {
        if (fe_tick_decode(src, size, &tin) != FE_OK) {
            return FE_ERR_INVALID;
        }
    } else if (size >= FE_RX_HEADER_BYTES) {
        if (fe_rx_validate(src, size, &tin, &dropped) < 0) {
            return FE_ERR_INVALID;
        }
    } else {
        return FE_ERR_INVALID;
    }

    CORE.Time.previous = CORE.Time.current;
    CORE.Time.current = GetTime();
    CORE.Time.frame = (tin.dt_sec > 0.0f) ? (double)tin.dt_sec : (1.0 / 60.0);

    CORE.Window.resizedLastFrame = false;
    if (size >= FE_RX_HEADER_BYTES) {
        fb_u32 cursor = FE_RX_HEADER_BYTES, vw = 0U, vh = 0U;
        fe_rx_event_t ev;
        while (cursor < size && fe_rx_next(src, size, &cursor, &ev) == FE_OK) {
            if (ev.tag == FE_RX_VIEWPORT) { vw = ev.u[0]; vh = ev.u[1]; }
        }
        if (vw && vh) resize_window(vw,vh);
    }
    process_input(&tin, src, size, dropped);

    fe_gl_begin_frame();
    raylib_app_tick();
    fe_cmd_ring_init(&ring, dst, cap);
    ring.budget.max_commands = g_caps.max_commands;
    rc = fe_gl_submit(&ring);
#ifdef FE_RAYLIB_FIXED_GRID
    if (rc == FE_OK) {
        fe_clip_t bars;
        fe_clip_begin(&bars, &ring);
        if (!fe_clip_matte(&bars, fit.x, fit.y) || !fe_clip_finish(&bars)) return FE_ERR_OVERFLOW;
    }
#endif
    return rc == FE_OK ? (fb_i32)ring.write_pos : rc;
}

void fe_cart_destroy(void) {
    if (!g_inited) return;
    raylib_app_destroy();
    CloseWindow();
    g_inited = 0U;
}
