// For embedded controllers the World arena owns the Wasm heap. A controller
// receives a disjoint, aligned slab. Loading can allocate. Wakes cannot.
typedef struct {
    Budget budget;
    lua_State *L;
    unsigned char *mem;
    int sealed;
} Controller;
static void *controller_alloc(void *ud,void *old,size_t before,size_t after) {
    Controller *c=ud;
    if(!after) return NULL;
    if(old && after<=before) return old;
    size_t at=(c->budget.bytes+15)&~(size_t)15;
    if(c->sealed || at>c->budget.limit || after>c->budget.limit-at) return NULL;
    void *p=c->mem+at;
    c->budget.bytes=at+after;
    if(old) memcpy(p,old,before);
    return p;
}
int cj_controller_open(void *storage,int bytes,const char *src,int length) {
    if(!storage || bytes<8192 || !src || length<=0) return 0;
    Controller *c=storage;
    *c=(Controller){{sizeof(*c),(size_t)bytes,100},NULL,storage,0};
    lua_State *L=c->L=lua_newstate(controller_alloc,c,5717);
    if(!L) return 0;
    lua_sethook(L,charge,LUA_MASKCOUNT,1000);
    if(luaL_loadbufferx(L,src,length,"drive","t") || lua_pcall(L,0,1,0) ||
       !lua_isfunction(L,1) || !lua_checkstack(L,80)) return 0;
    lua_gc(L,LUA_GCSTOP);
    return (int)c->budget.bytes;
}
int cj_controller_sample(void *storage,int mode,int limit,int red) {
    Controller *c=storage;
    lua_State *L=c->L;
    c->budget.fuel=4;
    lua_settop(L,1);
    lua_pushvalue(L,1);
    lua_pushinteger(L,mode);
    lua_pushinteger(L,limit);
    lua_pushboolean(L,red);
    if(lua_pcall(L,3,1,0) || !lua_isinteger(L,-1)) return -1;
    c->sealed=1;
    lua_Integer v=lua_tointeger(L,-1);
    return v>=0 && v<=3000 ? (int)v : -1;
}
