#include "../../core/lua/runtime.c"
#include <stdint.h>
typedef struct { float x,y,w,h; uint32_t color,kind; float weight; uint32_t rows; } Cmd;
typedef struct {
    Budget budget;
    lua_State *L;
    Cmd *out;
    int cap, count, pressed, held;
    float x,y;
    float trace[128];
} Game;
static Game *vm(lua_State *L) {
    void *ud;
    lua_getallocf(L,&ud);
    return ud;
}
static float cj_number(lua_State *L,int i) {
    double n=luaL_checknumber(L,i);
    if (!(n>=-65536 && n<=65536)) luaL_error(L,"coordinate out of range");
    return (float)n;
}
static uint32_t cj_unsigned(lua_State *L,int i) {
    lua_Integer n=luaL_checkinteger(L,i);
    if(n<0 || n>UINT32_MAX) luaL_error(L,"unsigned value out of range");
    return (uint32_t)n;
}
static void emit(Game *g, Cmd c) {
    if (!g->out || g->count>=g->cap) luaL_error(g->L,"invalid draw or command overflow");
    g->out[g->count++]=c;
}
static void graphics_rect(Game *g,float x,float y,float w,float h,uint32_t c) {
    if(w>0 && h>0) emit(g,(Cmd){x,y,w,h,c,0,0,0});
}
static void graphics_line(Game *g,float x,float y,float a,float b,float w,uint32_t c) {
    if(w>0) emit(g,(Cmd){x,y,a-x,b-y,c,1,w,0});
}
static void graphics_circle(Game *g,float x,float y,float r,uint32_t c) {
    for(int j=-(int)r;j<(int)r;j++) {
        float dy=j+0.5f, dx=sqrtf(r*r-dy*dy);
        graphics_rect(g,x-dx,y+j,2*dx,1,c);
    }
}
static void graphics_text(Game *g,float x,float y,const char *s,float z,uint32_t c) {
    for(;*s;s++,x+=8*z) {
        if(*s==' ') continue;
        int glyph=(*s>=32 && *s<=126 ? *s : '?')-32;
        emit(g,(Cmd){x,y,8*z,16*z,c,8,z,(uint32_t)glyph*16});
    }
}
static float input_x(Game *g){return g->x;}
static float input_y(Game *g){return g->y;}
static int input_pressed(Game *g){return g->pressed;}
static int input_held(Game *g){return g->held;}
// Copy the selected monitor block. No pointer to DSP memory survives the call.
void cj_trace(Game *g,const float *samples,int count) {
    for(int i=0;i<128;++i) g->trace[i]=i<count && samples ? samples[i] : 0;
}
static float signal_sample(Game *g,uint32_t i){return i<128 ? g->trace[i] : 0;}
#include "api.gen.h"

void cj_close_game(Game *g) {
    if(!g) return;
    if(g->L) lua_close(g->L);
    free(g);
}
Game *cj_open_game(const char *src,int len) {
    Game *g=calloc(1,sizeof(*g));
    if(!g) return NULL;
    g->budget=(Budget){0,1024*1024,200};
    lua_State *L=g->L=lua_newstate(bounded,g,5717);
    if(!L) {free(g); return NULL;}
    common(L);
    open_api(L);
    if(len<=0 || luaL_loadbufferx(L,src,len,"cart","t") || lua_pcall(L,0,1,0) || !lua_istable(L,1)) {
        cj_close_game(g); return NULL;
    }
    lua_pushliteral(L,"draw"); lua_rawget(L,1);
    lua_pushliteral(L,"press"); lua_rawget(L,1);
    if(!lua_isfunction(L,2) || !(lua_isnil(L,3)||lua_isfunction(L,3))) {cj_close_game(g); return NULL;}
    return g;
}
int cj_frame(Game *g,Cmd *out,int cap,uint32_t *value,float t,float x,float y,int pressed,int held,float meter) {
    lua_State *L=g->L;
    g->budget.fuel=200;
    g->x=x; g->y=y; g->pressed=pressed; g->held=held;
    lua_settop(L,3);
    uint32_t next=*value;
    if(pressed && !lua_isnil(L,3)) {
        lua_pushvalue(L,3); lua_pushinteger(L,next);
        if(lua_pcall(L,1,1,0) || !lua_isinteger(L,-1)) return -1;
        lua_Integer result=lua_tointeger(L,-1);
        if(result<0 || result>UINT32_MAX) return -1;
        next=(uint32_t)result;
        lua_pop(L,1);
    }
    g->out=out; g->cap=cap; g->count=0;
    lua_pushvalue(L,2); lua_pushinteger(L,next); lua_pushnumber(L,t); lua_pushnumber(L,meter);
    int err=lua_pcall(L,3,0,0);
    g->out=NULL;
    if(err) return -1;
    *value=next;
    return g->count;
}
#ifdef __wasm__
/* There are no file descriptors or teardown handlers in a cartridge. */
__attribute__((weak)) void abort(void) { __builtin_trap(); }
#endif
#ifdef __wasm__
/* Single-thread guest. A libc lock must never block the host's event loop. */
int __wrap___wasi_poll_oneoff(void *p,void *w,int val,void *priv) {
    (void)p; (void)w; (void)val; (void)priv;
    __builtin_trap();
}
#endif
#include "../../core/lua/controller.h"
