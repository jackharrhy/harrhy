#include "runtime.c"

typedef double (*Sample)(void *,double,double);
typedef struct { Budget budget; Sample sample; void *user; } Author;

static int survey(lua_State *L) {
    void *ud;
    lua_getallocf(L,&ud);
    Author *a=ud;
    double y=a->sample(a->user,luaL_checknumber(L,1),luaL_checknumber(L,2));
    if(!isfinite(y)) return luaL_error(L,"survey outside an upright local heightmap");
    lua_pushnumber(L,y);
    return 1;
}

lua_State *cj_author(const char *source,size_t length,size_t limit,int fuel,
                     Sample sample,void *user,int *ok) {
    if(limit<65536 || fuel<=0) return NULL;
    Author *a=calloc(1,sizeof(*a));
    if(!a) return NULL;
    *a=(Author){{0,limit,fuel},sample,user};
    lua_State *L=lua_newstate(bounded,a,5717);
    if(!L) {free(a);return NULL;}
    common(L);
    lua_pushcfunction(L,luaB_assert);lua_setglobal(L,"assert");
    lua_pushcfunction(L,luaB_ipairs);lua_setglobal(L,"ipairs");
    lua_pushcfunction(L,luaB_type);lua_setglobal(L,"type");
    if(sample){lua_pushcfunction(L,survey);lua_setglobal(L,"survey");}
    int status=luaL_loadbufferx(L,source,length,"generator","t");
    if(!status) status=lua_pcall(L,0,1,0);
    *ok=!status && lua_checkstack(L,160);
    return L;
}
void cj_release(lua_State *L) {
    void *ud;
    lua_getallocf(L,&ud);
    lua_close(L);
    free(ud);
}

#include "controller.h"
