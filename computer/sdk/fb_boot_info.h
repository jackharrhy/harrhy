/* FBB1 is copied once at boot. Only the encoded 640 bytes cross the ABI. */
#ifndef FB_BOOT_INFO_H
#define FB_BOOT_INFO_H
#include "fe_posix.h"

#define FB_BOOT_MAGIC 0x31424246U
#define FB_BOOT_VERSION 1U
#define FB_BOOT_BYTES 640U
#define FB_CPU_WASM32 1U
#define FB_CPU_AARCH64 2U
#define FB_CPU_X86_64 3U
#define FB_EXEC_FBA1 1U
#define FB_EXEC_FE_WASM32 2U
#define FB_EXEC_EFI_APPLICATION 3U
#define FB_EXEC_FE_NATIVE 4U
#define FB_ENV_BOARDSIM 1U
#define FB_ENV_APPLE_VZ 2U
#define FB_ENV_QEMU_HVF 3U
#define FB_ENV_PHYSICAL_UEFI 4U
#define FB_ENV_NATIVE_HOST 5U
#define FB_ENV_WEBGPU_BROWSER 6U
#define FB_TRANSPORT_FBA1 1U
#define FB_TRANSPORT_IN_PROCESS 2U
#define FB_TRANSPORT_FE_PV0_VZ_PCI 3U
#define FB_TRANSPORT_FE_PV0_QEMU_MMIO 4U
#define FB_TRANSPORT_WEBGPU 5U

/* Magic, version and length are fixed by the codec. IDENT entries are
 * complete raw 0xFE replies, never native bus structs or compacted lists. */
typedef struct {
    fb_u32 boot_epoch;
    fb_u32 cpu_isa, executable_abi, board_environment, transport;
    fb_u32 fe_abi, dt_units_300, usable_ram_bytes, entry_id;
    fb_u32 image_bytes, image_crc32, media_revision, ident_presence_mask;
    fb_u8 program_root_sha256[32], selected_entry_sha256[32];
    fe_host_caps_t caps;
    fb_u8 ident[16][24];
} fb_boot_info_t;

/* Encode returns the byte count. Decode and validate return FE_OK.
 * On rejection no partial object is exposed to the caller. */
fb_i32 fb_boot_info_encode(const fb_boot_info_t *, fb_u8 *, fb_u32);
fb_i32 fb_boot_info_decode(const fb_u8 *, fb_u32, fb_boot_info_t *);
fb_i32 fb_boot_info_validate(const fb_u8 *, fb_u32);
#endif
