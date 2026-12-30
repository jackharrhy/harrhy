#include "fb_pv0.h"
#include "fe_marshal.h"

typedef char pv0_slot_check[(FB_PV0_TX + FB_PV0_SLOT_COUNT * FB_PV0_SLOT_BYTES ==
                             FB_PV0_RESPONSE) ? 1 : -1];
typedef char pv0_span_check[(FB_PV0_RESPONSE + FE_MAX_RESPONSE <= FB_PV0_BANK_BYTES &&
    FB_PV0_G_DATA + FE_MAX_REQUEST <= 2U * FB_PV0_PAGE_BYTES &&
    FB_PV0_H_TICK + FE_RX_HEADER_BYTES + FE_MAX_RX_BYTES <= FB_PV0_PAGE_BYTES) ? 1 : -1];

static int address_ok(fb_u32 lo, fb_u32 hi) {
    fb_u32 end_lo = lo + FB_PV0_BANK_BYTES;
    fb_u32 carry = end_lo < lo ? 1U : 0U;
    return !(lo & (FB_PV0_PAGE_BYTES - 1U)) && hi <= 0xFFFFFFFFU - carry;
}

fb_i32 fb_pv0_offer_encode(fb_u32 lo, fb_u32 hi, fb_u8 *p, fb_u32 cap) {
    if (!p || !address_ok(lo,hi)) return FE_ERR_INVALID;
    if (cap < FB_PV0_OFFER_BYTES) return FE_ERR_OVERFLOW;
    fb_wr_u32(p, FB_PV0_MAGIC);
    fb_wr_u32(p+4, FB_PV0_VERSION);
    fb_wr_u32(p+8, lo);
    fb_wr_u32(p+12, hi);
    fb_wr_u32(p+16, FB_PV0_BANK_BYTES);
    fb_wr_u32(p+20, FB_PV0_SLOT_BYTES);
    fb_wr_u32(p+24, FB_PV0_SLOT_COUNT);
    fb_wr_u32(p+28, 0);
    return FB_PV0_OFFER_BYTES;
}

fb_i32 fb_pv0_offer_validate(const fb_u8 *p, fb_u32 n) {
    if (!p || n != FB_PV0_OFFER_BYTES || fb_rd_u32(p) != FB_PV0_MAGIC ||
        fb_rd_u32(p+4) != FB_PV0_VERSION || !address_ok(fb_rd_u32(p+8), fb_rd_u32(p+12)) ||
        fb_rd_u32(p+16) != FB_PV0_BANK_BYTES || fb_rd_u32(p+20) != FB_PV0_SLOT_BYTES ||
        fb_rd_u32(p+24) != FB_PV0_SLOT_COUNT || fb_rd_u32(p+28)) return FE_ERR_INVALID;
    return FE_OK;
}

fb_i32 fb_pv0_offer_decode(const fb_u8 *p, fb_u32 n, fb_u32 *lo, fb_u32 *hi) {
    if (!lo || !hi || fb_pv0_offer_validate(p,n)) return FE_ERR_INVALID;
    *lo = fb_rd_u32(p+8);
    *hi = fb_rd_u32(p+12);
    return FE_OK;
}

fb_i32 fb_pv0_slot_offset(fb_u32 slot) {
    if (slot >= FB_PV0_SLOT_COUNT) return FE_ERR_INVALID;
    return (fb_i32)(FB_PV0_TX + slot * FB_PV0_SLOT_BYTES);
}

fb_i32 fb_pv0_checkpoint_layout(const fb_u8 *p, fb_u32 n) {
    fb_u32 nf, i, root = FE_ALLOC_MAKE(1,1);
    if (!p || n < 56 || n > FB_PV0_SLOT_BYTES ||
        fb_rd_u32(p+8) != 1 || fb_rd_u32(p+12) != 1 || fb_rd_u32(p+20) != root ||
        fb_rd_u32(p+24) != 1 || fb_rd_u32(p+28) != 1) return FE_ERR_INVALID;
    nf = fb_rd_u32(p+36);
    if (nf > (n-56)/16) return FE_ERR_INVALID;
    for (i = 0; i < nf; ++i)
        if (fb_rd_u16(p+44+i*16) == FE_FGS_HANDLE) return FE_ERR_INVALID;
    return (fb_i32)(56+nf*16);
}

static int valid(fb_u32 line, const fb_pv0_record_t *r) {
    if (!r || !r->seq) return 0;
    switch (line) {
    case FB_PV0_H_REQUEST:
        return r->epoch && r->slot < FB_PV0_SLOT_COUNT &&
            r->op >= FB_PV0_INIT && r->op <= FB_PV0_SHUTDOWN;
    case FB_PV0_H_ACCEPT:
        return r->value <= 0;
    case FB_PV0_H_REPLY:
        return r->parent_seq && r->value <= (fb_i32)FE_MAX_RESPONSE;
    case FB_PV0_G_DONE:
        return r->epoch && r->slot < FB_PV0_SLOT_COUNT &&
            ((r->value >= FE_ERR_OVERFLOW && r->value <= FE_ERR_INVALID) ||
             (r->value >= 0 && (fb_u32)r->value <= FB_PV0_SLOT_BYTES));
    case FB_PV0_G_SYSCALL:
        return r->parent_seq && r->op && r->req_len && r->req_len <= FE_MAX_REQUEST &&
            r->rsp_cap && r->rsp_cap <= FE_MAX_RESPONSE;
    default: return 0;
    }
}

fb_i32 fb_pv0_record_write(fb_u32 line, const fb_pv0_record_t *r, fb_u8 *p, fb_u32 n) {
    if (!p || n != FB_PV0_LINE_BYTES || !valid(line,r)) return FE_ERR_INVALID;
    fb_mem_zero(p, n);
    switch (line) {
    case FB_PV0_H_REQUEST:
        fb_wr_u32(p+4, r->epoch);
        fb_wr_u32(p+8, r->op);
        fb_wr_u32(p+12, r->slot);
        break;
    case FB_PV0_H_ACCEPT:
        fb_wr_u32(p+4, (fb_u32)r->value);
        break;
    case FB_PV0_H_REPLY:
        fb_wr_u32(p+4, r->parent_seq);
        fb_wr_u32(p+8, (fb_u32)r->value);
        break;
    case FB_PV0_G_DONE:
        fb_wr_u32(p+4, r->epoch);
        fb_wr_u32(p+8, r->slot);
        fb_wr_u32(p+12, (fb_u32)r->value);
        break;
    case FB_PV0_G_SYSCALL:
        fb_wr_u32(p+4, r->parent_seq);
        fb_wr_u32(p+8, r->op);
        fb_wr_u32(p+12, r->req_len);
        fb_wr_u32(p+16, r->rsp_cap);
        break;
    }
    fb_wr_u32(p, r->seq);
    return FE_OK;
}

static fb_i32 signed_word(const fb_u8 *p) {
    fb_u32 x = fb_rd_u32(p);
    return x <= 0x7FFFFFFFU ? (fb_i32)x : -1 - (fb_i32)(~x);
}

fb_i32 fb_pv0_record_read(fb_u32 line, const fb_u8 *p, fb_u32 n, fb_pv0_record_t *out) {
    fb_pv0_record_t r;
    fb_u32 i;
    if (!p || !out || n != FB_PV0_LINE_BYTES) return FE_ERR_INVALID;
    fb_mem_zero(&r, sizeof(r));
    r.seq = fb_rd_u32(p);
    switch (line) {
    case FB_PV0_H_REQUEST:
        r.epoch = fb_rd_u32(p+4);
        r.op = fb_rd_u32(p+8);
        r.slot = fb_rd_u32(p+12);
        i = 16;
        break;
    case FB_PV0_H_ACCEPT:
        r.value = signed_word(p+4);
        i = 8;
        break;
    case FB_PV0_H_REPLY:
        r.parent_seq = fb_rd_u32(p+4);
        r.value = signed_word(p+8);
        i = 12;
        break;
    case FB_PV0_G_DONE:
        r.epoch = fb_rd_u32(p+4);
        r.slot = fb_rd_u32(p+8);
        r.value = signed_word(p+12);
        i = 16;
        break;
    case FB_PV0_G_SYSCALL:
        r.parent_seq = fb_rd_u32(p+4);
        r.op = fb_rd_u32(p+8);
        r.req_len = fb_rd_u32(p+12);
        r.rsp_cap = fb_rd_u32(p+16);
        i = 20;
        break;
    default: return FE_ERR_INVALID;
    }
    for (; i < n; ++i) if (p[i]) return FE_ERR_INVALID;
    if (!valid(line,&r)) return FE_ERR_INVALID;
    *out = r;
    return FE_OK;
}

fb_i32 fb_pv0_validate_call(const fb_pv0_record_t *req, const fb_pv0_record_t *call,
                            fb_u32 epoch, fb_u32 last) {
    if (!valid(FB_PV0_H_REQUEST,req) || !valid(FB_PV0_G_SYSCALL,call) ||
        (req->op != FB_PV0_INIT && req->op != FB_PV0_TICK) || req->epoch != epoch ||
        call->parent_seq != req->seq || call->seq != last + 1U) return FE_ERR_INVALID;
    return FE_OK;
}

fb_i32 fb_pv0_validate_reply(const fb_pv0_record_t *call, const fb_pv0_record_t *reply) {
    if (!valid(FB_PV0_G_SYSCALL,call) || !valid(FB_PV0_H_REPLY,reply) ||
        call->seq != reply->seq || call->parent_seq != reply->parent_seq ||
        reply->value > (fb_i32)call->rsp_cap) return FE_ERR_INVALID;
    return FE_OK;
}

fb_i32 fb_pv0_validate_completion(const fb_pv0_record_t *req, const fb_pv0_record_t *done) {
    if (!valid(FB_PV0_H_REQUEST,req) || !valid(FB_PV0_G_DONE,done) ||
        req->seq != done->seq || req->epoch != done->epoch || req->slot != done->slot ||
        (req->op == FB_PV0_INIT && done->value > 0) ||
        (req->op == FB_PV0_TICK && done->value < 0) ||
        (req->op == FB_PV0_CHECKPOINT && done->value <= 0) ||
        (req->op == FB_PV0_SHUTDOWN && done->value != 0)) return FE_ERR_INVALID;
    return FE_OK;
}
