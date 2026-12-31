/* KMQuake II platform entry. The client, game module, server, loopback and
 * mixer are linked into one Wasm instance. No OS clock, network or threads. */
#include "client/client.h"
#include "client/snd_loc.h"
#include "ui/ui_local.h"
#include "fe_posix.h"
#include <stdlib.h>
#include <stdio.h>
#include <stdarg.h>
#include <stdint.h>
#include <ctype.h>
#include <time.h>
#include "fe_gl.h"
extern void km_viewport(unsigned, unsigned);
extern int km_frame_ready(void);
extern void *GetGameAPI(void *);
static unsigned elapsed;
static unsigned char held[256];
static int quitting;
static char log_text[32768];
static unsigned log_count;
int curtime, mx, my;
float controller_leftx, controller_lefty, controller_rightx, controller_righty;
unsigned sys_frame_time;
static unsigned heap_pos;
extern unsigned char __heap_end;

/* WASI libc owns the initial heap up to __heap_end. Grow beyond it. */
extern int fe_wasm_grow_to(unsigned);
void *__wrap_sbrk(intptr_t delta) {
    if (!heap_pos)
        heap_pos = (uintptr_t)&__heap_end;
    unsigned p = heap_pos;
    if (delta < 0 || (unsigned)delta > 0xffffffffu - p || !fe_wasm_grow_to(p + (unsigned)delta))
        return (void *)-1;
    heap_pos += delta;
    return (void *)(uintptr_t)p;
}
__attribute__((export_name("km_log"))) const char *km_log(void) {
    return log_text;
}
__attribute__((export_name("km_status"))) int km_status(void) {
    return cls.state | (cls.key_dest << 4) | (Cvar_VariableValue("commentary") != 0 ? 256 : 0);
}
__attribute__((export_name("km_scene"))) const char *km_scene(void) {
    return cl.configstrings[CS_NAME];
}
__attribute__((export_name("km_heap"))) unsigned km_heap(void) {
    return heap_pos;
}
static void note(const char *msg) {
    size_t n = strlen(msg);
    if (n >= sizeof(log_text))
        return;
    if (log_count + n >= sizeof(log_text))
        log_count = 0;
    memcpy(log_text + log_count, msg, n + 1);
    log_count += n;
}
void Sys_ConsoleOutput(char *s) {
    note(s);
}
void Sys_Printf(char *fmt, ...) {
    va_list ap;
    char buf[2048];
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    note(buf);
}
void Sys_Error(const char *fmt, ...) {
    va_list ap;
    char buf[2048];
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    note(buf);
    __builtin_trap();
}
void Sys_Quit(void) {
    quitting = 1;
}
void Sys_Init(void) {
}
void Sys_AppActivate(void) {
}
void Sys_ShowConsole(qboolean v) {
    (void)v;
}
void Sys_Sleep(int ms) {
    (void)ms;
}
int Sys_Milliseconds(void) {
    return curtime = (int)elapsed;
}
unsigned Sys_TickCount(void) {
    return elapsed;
}
char *Sys_ConsoleInput(void) {
    return NULL;
}
char *Sys_GetClipboardData(void) {
    return NULL;
}
qboolean Sys_IsGameConsole(void) {
    return false;
}
qboolean ShowGamepadIcons(void) {
    return false;
}
void Sys_UnloadGame(void) {
}
void *Sys_GetGameAPI(void *api) {
    return GetGameAPI(api);
}
void Sys_SendKeyEvents(void) {
    sys_frame_time = elapsed;
}
void IN_Activate(qboolean enabled) {
    (void)enabled;
}
char *strlwr(char *p) {
    for (char *s = p; *s; ++s)
        *s = tolower((unsigned char)*s);
    return p;
}
char *__wrap_getenv(const char *key) {
    (void)key;
    return NULL;
}
int __wrap_putenv(char *p) {
    (void)p;
    return -1;
}
time_t __wrap_time(time_t *p) {
    time_t t = elapsed / 1000;
    if (p)
        *p = t;
    return t;
}
int setjmp(void *p) {
    (void)p;
    return 0;
}
void longjmp(void *p, int why) {
    (void)p;
    (void)why;
    Sys_Error("engine aborted frame");
}
static unsigned char *hunk;
static size_t used, limit;
void *Hunk_Begin(size_t maxsize) {
    limit = maxsize;
    used = 0;
    hunk = calloc(1, maxsize);
    if (!hunk)
        Sys_Error("map allocation failed");
    return hunk;
}
void *Hunk_Alloc(size_t n) {
    n = (n + 31) & ~31u;
    if (n > limit - used)
        Sys_Error("map hunk full");
    used += n;
    return hunk + used - n;
}
size_t Hunk_End(void) {
    return used;
}
void Hunk_Free(void *p) {
    free(p);
}

/* Keep the game's network protocol local to each cart. */
#include "loopback.inc"
int server_port;
void NET_Init(void) {
    net_local_adr.type = NA_LOOPBACK;
}
void NET_Config(qboolean m) {
    (void)m;
}
void NET_Shutdown(void) {
}
void NET_Sleep(int m) {
    (void)m;
}
qboolean NET_IsLocalAddress(netadr_t a) {
    return a.type == NA_LOOPBACK;
}
qboolean NET_CompareAdr(netadr_t a, netadr_t b) {
    return a.type == NA_LOOPBACK && b.type == a.type;
}
qboolean NET_CompareBaseAdr(netadr_t a, netadr_t b) {
    return NET_CompareAdr(a, b);
}
char *NET_AdrToString(netadr_t a) {
    (void)a;
    return "loopback";
}
qboolean NET_StringToAdr(char *name, netadr_t *a) {
    if (strcmp(name, "localhost") && strcmp(name, "loopback"))
        return false;
    *a = net_local_adr;
    return true;
}
void NET_SendPacket(netsrc_t sock, int n, void *buf, netadr_t to) {
    if (to.type == NA_LOOPBACK && n >= 0 && n <= MAX_MSGLEN)
        NET_SendLoopPacket(sock, n, buf, to);
}
qboolean NET_GetPacket(netsrc_t sock, netadr_t *from, sizebuf_t *buf) {
    return NET_GetLoopPacket(sock, from, buf);
}

static int16_t sound[16384];
static int sound_on;
qboolean SNDDMA_Init(void) {
    memset(&dma, 0, sizeof dma);
    dma.speed = 48000;
    dma.samplebits = 16;
    dma.channels = 2;
    dma.samples = 16384;
    dma.buffer = (byte *)sound;
    dma.submission_chunk = 1;
    sound_on = 1;
    return true;
}
void SNDDMA_Shutdown(void) {
    sound_on = 0;
}
void SNDDMA_BeginPainting(void) {
}
void SNDDMA_Submit(void) {
}
int SNDDMA_GetDMAPos(void) {
    return dma.samplepos;
}
static int mix(fe_cmd_ring_t *ring, unsigned frames) {
    static fb_u8 packet[16 + FE_MAX_PCM_FRAMES * 8];
    if (frames > FE_MAX_PCM_FRAMES)
        return -1;
    if (!sound_on)
        return 0;
    /* The producer can paint ahead. Consume the next packet from the
     * device read cursor, never from the mixer's future write cursor. */
    int start = dma.samplepos;
    extern void S_Update_(void);
    S_Update_();
    fb_wr_u32(packet, 48000);
    fb_wr_u32(packet + 4, 2);
    fb_wr_u32(packet + 8, frames);
    for (unsigned i = 0; i < frames * 2; i++)
        fb_wr_f32(packet + 16 + 4 * i, sound[(start + i) & 16383] * (1.f / 32768.f));
    dma.samplepos = (start + 2 * frames) & 16383;
    return fe_cmd_ring_push(ring, FE_CMD_AUDIO_PCM_PUSH, 0, packet, 16 + 8 * frames);
}
static int key(unsigned hid) {
    if (hid >= 4 && hid <= 29)
        return 'a' + hid - 4;
    if (hid >= 30 && hid <= 39)
        return "1234567890"[hid - 30];
    if (hid >= 58 && hid <= 69)
        return K_F1 + hid - 58;
    switch (hid) {
    case 40:
        return K_ENTER;
    case 41:
        return K_ESCAPE;
    case 42:
        return K_BACKSPACE;
    case 43:
        return K_TAB;
    case 44:
        return K_SPACE;
    case 45:
        return '-';
    case 46:
        return '=';
    case 79:
        return K_RIGHTARROW;
    case 80:
        return K_LEFTARROW;
    case 81:
        return K_DOWNARROW;
    case 82:
        return K_UPARROW;
    case 224:
    case 228:
        return K_CTRL;
    case 225:
    case 229:
        return K_SHIFT;
    case 226:
    case 230:
        return K_ALT;
    default:
        return 0;
    }
}
static void event_key(int k, int down) {
    if (k > 0 && k < 256 && held[k] != down) {
        held[k] = down;
        Key_Event(k, down, elapsed);
    }
}
static void input_event(fe_rx_event_t *ev) {
    static int have_point;
    static float last_x, last_y;
    if (ev->tag == FE_RX_VIEWPORT) {
        km_viewport(ev->u[0], ev->u[1]);
        SCR_InitScreenScale();
        SCR_InitHudScale();
        have_point = 0;
        return;
    }
    if (ev->tag == FE_RX_HID_KEY)
        event_key(key(ev->u[0]), ev->u[1] != 0);
    if (ev->tag != FE_RX_HID_PTR)
        return;
    if (ev->u[1] == FE_PTR_KIND_LEAVE) {
        have_point = 0;
        mx = my = 0;
        ui_mousecursor.buttondown[0] = ui_mousecursor.buttondown[1] = false;
        for (int i = 1; i < 256; i++)
            if (held[i])
                event_key(i, 0);
        return;
    }
    if (cls.key_dest == key_menu) {
        ui_mousecursor.x = ev->f[0];
        ui_mousecursor.y = ev->f[1];
        ui_mousecursor.mouseaction = true;
    } else if (ev->u[1] == FE_PTR_KIND_MOVE) {
        /* Stitch routes pane coordinates. A direct FE device can also
         * supply relative motion, including when pinned at an edge. */
        if (ev->f[2] || ev->f[3]) {
            mx += (int)ev->f[2];
            my += (int)ev->f[3];
        } else if (have_point) {
            mx += (int)(ev->f[0] - last_x);
            my += (int)(ev->f[1] - last_y);
        }
    }
    last_x = ev->f[0];
    last_y = ev->f[1];
    have_point = 1;
    if (ev->u[1] == FE_PTR_KIND_WHEEL && ev->f[5]) {
        int k = ev->f[5] > 0 ? K_MWHEELUP : K_MWHEELDOWN;
        event_key(k, 1);
        event_key(k, 0);
    }
    if (ev->u[1] == FE_PTR_KIND_DOWN || ev->u[1] == FE_PTR_KIND_UP) {
        for (int i = 0; i < 2; i++) {
            int down = (ev->u[0] >> i) & 1;
            if (down == held[K_MOUSE1 + i])
                continue;
            ui_mousecursor.buttondown[i] = down;
            ui_mousecursor.buttonused[i] = false;
            if (down)
                ui_mousecursor.buttonclicks[i] = 1;
            event_key(K_MOUSE1 + i, down);
        }
    }
}

fe_status_t fe_cart_init(fe_host_h h) {
    fe_host_caps_v2_t caps;
    fb_u8 req[4], rsp[FE_HOST_CAPS_V2_BYTES];
    fb_wr_u32(req, FE_HOST_CAPS_SCHEMA_V2);
    if (fe_sys(h, FE_SYS_HOST_CAPS, req, sizeof req, rsp, sizeof rsp) != sizeof rsp ||
        fe_host_caps_v2_decode(rsp, sizeof rsp, &caps) ||
        !(caps.granted_coproc_bits & FE_COPROC_CLIP_TRIS))
        return FE_ERR_UNSUPPORTED;
    fe_gl_texture_budget(caps.prefix.max_live_asset_bytes);
    km_viewport(caps.prefix.display_width, caps.prefix.display_height);
    static char *args[] = {"kmquake2", "+set",       "vid_fullscreen",
                           "0",        "+set",       "r_mode",
                           "-1",       "+set",       "s_mixahead",
                           "0.04",     "+set",       "r_swapinterval",
                           "0",        "+set",       "in_joystick",
                           "0",        "+set",       "r_bloom",
                           "0",        "+set",       "r_picmip",
                           "0",        "+set",       "r_skymip",
                           "0",        "+set",       "r_maxfps_autoset",
                           "0",        "+set",       "r_maxfps",
                           "120",      "+menu_main", NULL};
    elapsed = 1000;

    Qcommon_Init(sizeof(args) / sizeof(*args) - 1, args);
    return FE_OK;
}
fb_i32 fe_cart_tick(fe_host_h h, const fb_u8 *p, fb_u32 n, fb_u8 *tx, fb_u32 cap) {
    static unsigned frac;
    fe_cmd_ring_t ring;
    fe_rx_event_t event;
    unsigned pos = FE_RX_HEADER_BYTES;
    (void)h;
    fe_cmd_ring_init(&ring, tx, cap);
    unsigned units = fb_rd_u32(p + 12);
    if (units != FE_TIME_STEP_30HZ && units != FE_TIME_STEP_60HZ)
        return FE_ERR_INVALID;
    frac += units * 1000;
    unsigned dt = frac / 300;
    frac %= 300;
    elapsed += dt;
    while (pos < n && fe_rx_next(p, n, &pos, &event) == FE_OK)
        input_event(&event);
    if (quitting) {
        quitting = 0;
        Cbuf_AddText("disconnect\nmenu_main\n");
    }
    Qcommon_Frame(dt);
    int relative = cls.state == ca_active && cls.key_dest == key_game && !cls.consoleActive;
    if (fe_cmd_push_ui(&ring, FE_UI_RELATIVE_POINTER, relative ? 1.f : 0.f))
        return FE_ERR_OVERFLOW;
    if (mix(&ring, units * (48000 / 300)))
        return FE_ERR_OVERFLOW;
    if (km_frame_ready() && fe_gl_submit(&ring))
        return FE_ERR_OVERFLOW;
    return ring.write_pos;
}
void fe_cart_destroy(void) {
}
