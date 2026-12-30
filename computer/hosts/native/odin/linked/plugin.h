/* Matches core/wasm.Linked. Bump the entry point for ABI changes. */
typedef fb_i32 (*service_fn)(fe_host_h,fb_u32,const fb_u8 *,fb_u32,fb_u8 *,fb_u32);
static service_fn direct_service;
struct cart_api {
    void (*destroy)(void);
    fb_i32 (*init)(fe_host_h);
    fb_i32 (*tick)(fe_host_h,const fb_u8 *,fb_u32,fb_u8 *,fb_u32);
};

#ifdef _WIN32
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
fb_i32 fe_link_v1(service_fn service, struct cart_api *api, fb_u32 size) {
    if (!service || !api || size != sizeof(*api)) return 0;
    direct_service = service;
    api->destroy = fe_cart_destroy;
    api->init = fe_cart_init;
    api->tick = fe_cart_tick;
    return 1;
}
