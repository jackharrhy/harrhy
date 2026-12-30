#ifndef FB_CRC32_H
#define FB_CRC32_H
#include "fb_bytes.h"

/* --- Utility: IEEE 802.3 CRC-32 (Reflected Polynomial 0xEDB88320) --- */

FB_C_LOCAL fb_u32 fb_crc32_update(fb_u32 crc, const fb_u8 *data, fb_u32 len) {
    static const fb_u32 tbl[16] = {
        0x00000000U, 0x1DB71064U, 0x3B6E20C8U, 0x26D930ACU,
        0x76DC4190U, 0x6B6B51F4U, 0x4DB26158U, 0x5005713CU,
        0xEDB88320U, 0xF00F9344U, 0xD6D6A3E8U, 0xCB61B38CU,
        0x9B64C2B0U, 0x86D3D2D4U, 0xA00AE278U, 0xBDBDF21CU
    };
    fb_u32 i;
    for (i = 0U; i < len; ++i) {
        crc ^= (fb_u32)data[i];
        crc = (crc >> 4) ^ tbl[crc & 0x0FU];
        crc = (crc >> 4) ^ tbl[crc & 0x0FU];
    }
    return crc;
}

FB_C_LOCAL fb_u32 fb_crc32(const fb_u8 *data, fb_u32 len) {
    return fb_crc32_update(0xFFFFFFFFU, data, len) ^ 0xFFFFFFFFU;
}

#endif
