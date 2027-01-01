/* Lua 5.5.1, built as one private VM. No OS, package, file or debug library. */
#define LUA_CORE
#define LUA_LIB
#define ltable_c
#define lvm_c
#define LUA_USE_JUMPTABLE 0
#if defined(__wasm__)
/* The portable guest has no exception or WASI imports. A failed Lua call
   traps the guest and invalidates its command batch. */
#define _SETJMP_H
#define l_signalT int
typedef int jmp_buf;
#define LUAI_THROW(L,c) __builtin_trap()
#define LUAI_TRY(L,c,f,u) ((f)(L,u))
#define luai_makeseed(L) 5717u
#endif
#include "vendor/lapi.c"
#include "vendor/lcode.c"
#include "vendor/lctype.c"
#include "vendor/ldebug.c"
#include "vendor/ldo.c"
#include "vendor/ldump.c"
#include "vendor/lfunc.c"
#include "vendor/lgc.c"
#include "vendor/llex.c"
#include "vendor/lmem.c"
#include "vendor/lobject.c"
#include "vendor/lopcodes.c"
#include "vendor/lparser.c"
#include "vendor/lstate.c"
#include "vendor/lstring.c"
#include "vendor/ltable.c"
#include "vendor/ltm.c"
#include "vendor/lundump.c"
#include "vendor/lvm.c"
#include "vendor/lzio.c"
#include "vendor/lauxlib.c"
#include "vendor/lmathlib.c"
#include "vendor/ltablib.c"
#include "vendor/lstrlib.c"
#include "vendor/lbaselib.c"

typedef struct { size_t bytes, limit; int fuel; } Budget;
static void *bounded(void *ud, void *old, size_t before, size_t after) {
    Budget *b = ud;
    if (!old) before = 0;
    if (after > b->limit - (b->bytes - before)) return NULL;
    void *p = NULL;
    if (after) {
        p = realloc(old, after);
        if (!p) return NULL;
    } else free(old);
    b->bytes = b->bytes - before + after;
    return p;
}
static void charge(lua_State *L, lua_Debug *ar) {
    (void)ar;
    void *ud;
    lua_getallocf(L,&ud);
    if (--((Budget *)ud)->fuel <= 0) luaL_error(L,"instruction limit");
}
static void common(lua_State *L) {
    luaL_requiref(L,"math",luaopen_math,1);
    lua_pushnil(L); lua_setfield(L,-2,"random");
    lua_pushnil(L); lua_setfield(L,-2,"randomseed");
    lua_pop(L,1);
    lua_pushcfunction(L,luaB_tostring); lua_setglobal(L,"tostring");
    lua_sethook(L,charge,LUA_MASKCOUNT,1000);
}
