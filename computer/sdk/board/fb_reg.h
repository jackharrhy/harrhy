/* Provisional FB-REG v1, carried in FB-WIRE DATA on FB_WIRE_SVC_REG.
 * Exactly 1..16 complete frames per packet, no padding or fragmentation.
 *   0 version, 1 op, 2..3 seq, 4..5 key, 6 status, 7 flags (zero),
 *   8..9 value, 10..11 CRC-16/CCITT-FALSE of the first ten bytes.
 * All words little endian. Requests have status zero. ACK and ERR echo
 * the request sequence. Asynchronous STATE has sequence zero.
 */
#ifndef FB_REG_H
#define FB_REG_H

#define FB_REG_VERSION       1U
#define FB_REG_BYTES         12U
#define FB_REG_MAX_FRAMES    16U
#define FB_REG_READ          0x01U
#define FB_REG_WRITE         0x02U
#define FB_REG_WATCH         0x03U
#define FB_REG_ACK           0x80U
#define FB_REG_ERR           0x81U
#define FB_REG_STATE         0x82U

#define FB_REG_OK            0U
#define FB_REG_DENIED        1U
#define FB_REG_UNKNOWN_KEY   2U
#define FB_REG_BAD_VALUE     3U
#define FB_REG_RATE_LIMITED  4U
#define FB_REG_BAD_CRC       5U

#define FB_REG_ALL           0x0000U
#define FB_REG_R_LUT         0x0001U
#define FB_REG_R_SSIL        0x0002U
#define FB_REG_R_SSAO        0x0003U
#define FB_REG_R_GLOW        0x0004U
#define FB_REG_SKY_PRESET    0x0100U

#endif /* FB_REG_H */
