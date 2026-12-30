/* Without an explicit offer the address field itself is the ceiling.
 * Resource ranges are virtual. The provider backs only committed bytes. */
#define HOST_PAGE_BYTES 65536U
#define HOST_ADDRESS_PAGES (0xffffffffU / HOST_PAGE_BYTES)
static fb_u32 host_ram_pages = HOST_ADDRESS_PAGES;
static fb_u32 host_asset_bytes = FE_PREFER_HOST_KIB * 1024U;
static fb_u32 host_file_bytes = HOST_ADDRESS_PAGES * HOST_PAGE_BYTES;
static fb_u32 host_init_bytes = HOST_ADDRESS_PAGES * HOST_PAGE_BYTES;


/* The byte fields of FBB1 and HOST_CAPS must fit without wrapping. */
EX(memory_limits)(fb_u32 pages, fb_u32 asset_kib) {
    if (!pages || pages > HOST_ADDRESS_PAGES || asset_kib > FE_PREFER_HOST_KIB)
        return 0U;
    host_ram_pages = pages;
    host_asset_bytes = asset_kib * 1024U;
    /* A mount is read a chunk at a time. A larger offer does not reserve
     * a file-sized buffer. Per-call and call-count checks still apply. */
    host_file_bytes = host_init_bytes = pages * HOST_PAGE_BYTES;
    return 1U;
}
/* FBM1 supplies the call count. Time and byte accounting are independent.
 * Keep the old entry points for presenters built against earlier firmware. */
#define HOST_COMMANDS (FE_LAB_MAX_DECODED / 256U)
static fb_u32 host_calls = 0xffffffffU;
EX(desktop_calls)(void) { return host_calls; }
EX(desktop_limits)(void) { return host_ram_pages; }
