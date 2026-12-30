/* FE-PV0. All offsets from the start of one admitted bank. */
#ifndef FB_PV0_H
#define FB_PV0_H
#include "fe_posix.h"

#define FB_PV0_MAGIC 0x30565046U
#define FB_PV0_VERSION 2U
#define FB_PV0_OFFER_BYTES 32U
#define FB_PV0_BANK_BYTES 33554432U
#define FB_PV0_PAGE_BYTES 16384U
#define FB_PV0_SLOT_BYTES 8388608U
#define FB_PV0_SLOT_COUNT 3U
#define FB_PV0_LINE_BYTES 64U

#define FB_PV0_H_REQUEST 0x0000000U
#define FB_PV0_H_ACCEPT  0x0000040U
#define FB_PV0_H_REPLY   0x0000080U
#define FB_PV0_H_TICK    0x0000100U
#define FB_PV0_G_DONE    0x0004000U
#define FB_PV0_G_EPOCH   0x0004004U
#define FB_PV0_G_SYSCALL 0x0004080U
#define FB_PV0_G_DATA    0x0004100U
#define FB_PV0_TX        0x0010000U
#define FB_PV0_RESPONSE  0x1810000U

#define FB_PV0_INIT 1U
#define FB_PV0_TICK 2U
#define FB_PV0_CHECKPOINT 3U
#define FB_PV0_SHUTDOWN 4U

/* Local values only. Never cast a shared pointer to these structures. */
typedef struct {
    fb_u32 seq, epoch, op, slot, parent_seq, req_len, rsp_cap;
    fb_i32 value; /* G_DONE INIT status or length, H_ACCEPT status, or H_REPLY result */
} fb_pv0_record_t;

fb_i32 fb_pv0_offer_encode(fb_u32 addr_lo, fb_u32 addr_hi, fb_u8 *, fb_u32 cap);
fb_i32 fb_pv0_offer_validate(const fb_u8 *, fb_u32 n);
fb_i32 fb_pv0_offer_decode(const fb_u8 *, fb_u32 n, fb_u32 *addr_lo, fb_u32 *addr_hi);
fb_i32 fb_pv0_slot_offset(fb_u32 slot);
/* For a validated FGS1 slab, check the single-array checkpoint profile.
 * Return the byte length of the schema/slot prefix to bind to the digest. */
fb_i32 fb_pv0_checkpoint_layout(const fb_u8 *, fb_u32 n);

/* Encode/decode a private 64-byte snapshot. The line offset selects the
 * format, not an offset within the supplied buffer. In shared memory write
 * payload and body first, then release-store the aligned sequence word.
 * Acquire-load sequence before copying. Zero means unpublished. The sender
 * retains the body through its matching reply. Start with a zeroed bank.
 * Guest sets G_EPOCH before any nested request. Both sequence streams start
 * at one, advance independently across an epoch and must never wrap. */
fb_i32 fb_pv0_record_write(fb_u32 line, const fb_pv0_record_t *, fb_u8 *, fb_u32 n);
fb_i32 fb_pv0_record_read(fb_u32 line, const fb_u8 *, fb_u32 n, fb_pv0_record_t *);
fb_i32 fb_pv0_validate_call(const fb_pv0_record_t *request, const fb_pv0_record_t *call,
                            fb_u32 guest_epoch, fb_u32 last_syscall);
fb_i32 fb_pv0_validate_reply(const fb_pv0_record_t *call, const fb_pv0_record_t *reply);
fb_i32 fb_pv0_validate_completion(const fb_pv0_record_t *request, const fb_pv0_record_t *done);
#endif
