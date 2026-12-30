/*
 * fb_registry.h - Strict ISO C89 Flat Chained DNS Computer Registry (`FBR1`)
 *
 * Implements standard RFC 1034/1035 DNS-backed cartridge registries that compose
 * flatly (Plan 9 union order, first-writer-wins, cycle-safe, bounded depth):
 *   - Registry A (`registry.example.org`) can chain to Registry B (`community.example.org`)
 *   - Flattening walks chains breadth-first with an explicit visited-host set and
 *     depth ceiling `FB_REG_MAX_DEPTH` (4), never shadowing primary entries
 *   - Strict RFC 1034/1035 FQDN validation (rejects IP literals, schemes, ports,
 *     paths, userinfo, `..`, and non-ASCII) so DNS semantics are never violated
 *   - Binary `FBR1` wire format (mounted at `/mnt/docs/sys/registry.fgs1`) is
 *     16-byte aligned and decodable directly in freestanding Wasm32 (`run.wasm`,
 *     `bench.wasm`) with zero heap, zero libc, and zero `fb_kv3.c` dependency.
 *
 * Strict ISO C89 (-std=c89 -pedantic -Wall -Wextra -Werror -Wcast-align -ffp-contract=off).
 */
#ifndef FB_REGISTRY_H
#define FB_REGISTRY_H

#include "fb_bytes.h"
#include "fb_kv3.h"

#define FB_REG_MAGIC             0x31524246U /* "FBR1" LE */
#define FB_REG_VERSION           1U
#define FB_REG_MAX_DEPTH         4U
#define FB_REG_MAX_SOURCES       16U
#define FB_REG_MAX_CHAINS        8U
#define FB_REG_MAX_DOC_ENTRIES   32U
#define FB_REG_MAX_ENTRIES       64U

#define FB_REG_HDR_BYTES         16U
#define FB_REG_SRC_BYTES         64U
#define FB_REG_ENTRY_BYTES       256U

/* Canonical File Manager folder categories (aligned with the file manager) */
#define FB_REG_CAT_SYSTEMS       0U
#define FB_REG_CAT_BOARDS        1U
#define FB_REG_CAT_GAMES         2U
#define FB_REG_CAT_TOOLS         3U
#define FB_REG_CAT_PEERS         4U
#define FB_REG_CAT_REGISTRIES    5U
#define FB_REG_CAT_COUNT         6U

/* Source flags */
#define FB_REG_SRC_TRUNCATED     1U
#define FB_REG_SRC_CYCLE_SKIPPED 2U
#define FB_REG_SRC_ONLINE        4U

/* Entry flags */
#define FB_REG_FLAG_PINNED_SHA   1U
#define FB_REG_FLAG_LOCAL_CACHED 2U
#define FB_REG_FLAG_CHAINED      4U

/* One flattened cartridge entry (256 B on wire in FBR1) */
typedef struct {
    fb_u32 category;
    fb_u32 source_idx;
    fb_u32 cart_bytes;
    fb_u32 flags;
    char   id[24];
    char   title[32];
    char   summary[48];
    char   origin_host[48];
    char   path[56];
    fb_u8  sha256[32];
} fb_reg_entry_t;

/* One visited DNS registry source in the flat union (64 B on wire in FBR1) */
typedef struct {
    fb_u32 depth;
    fb_u32 flags;
    fb_u32 entry_count;
    char   host[48];
} fb_reg_source_t;

/* Flattened cycle-safe union of chained registries (wire format FBR1) */
typedef struct {
    fb_u32          source_count;
    fb_u32          entry_count;
    fb_reg_source_t sources[FB_REG_MAX_SOURCES];
    fb_reg_entry_t  entries[FB_REG_MAX_ENTRIES];
} fb_reg_flat_t;

/* One parsed `registry.kv3` document prior to chaining/flattening */
typedef struct {
    fb_u32         version;
    char           host[48];
    char           title[32];
    fb_u32         chain_count;
    char           chains[FB_REG_MAX_CHAINS][48];
    fb_u32         entry_count;
    fb_reg_entry_t entries[FB_REG_MAX_DOC_ENTRIES];
} fb_reg_doc_t;

/* --- Freestanding Header-Local Helpers (Usable in run.wasm / bench.wasm without fb_kv3.c) --- */

FB_C_LOCAL int fb_reg_valid_dns_host(const char *host, fb_u32 len) {
    fb_u32 i;
    fb_u32 label_len = 0U;
    fb_u32 label_count = 0U;
    fb_u32 last_label_start = 0U;
    int last_all_alpha = 1;
    if (!host || len < 4U || len > 47U) {
        return 0;
    }
    for (i = 0U; i <= len; ++i) {
        unsigned char c = (i < len) ? (unsigned char)host[i] : (unsigned char)'.';
        if (c == (unsigned char)'.') {
            if (label_len == 0U || label_len > 63U) {
                return 0;
            }
            if (host[i - 1U] == '-') {
                return 0;
            }
            label_count += 1U;
            if (i < len) {
                last_label_start = i + 1U;
                last_all_alpha = 1;
            }
            label_len = 0U;
        } else {
            int is_alpha = (c >= (unsigned char)'a' && c <= (unsigned char)'z') ||
                           (c >= (unsigned char)'A' && c <= (unsigned char)'Z');
            int is_digit = (c >= (unsigned char)'0' && c <= (unsigned char)'9');
            int is_hyphen = (c == (unsigned char)'-');
            if (!is_alpha && !is_digit && !is_hyphen) {
                return 0;
            }
            if (label_len == 0U && is_hyphen) {
                return 0;
            }
            if (!is_alpha) {
                last_all_alpha = 0;
            }
            label_len += 1U;
        }
    }
    /* Require >= 2 labels (FQDN) and alphabetic TLD >= 2 chars (rejects all IPv4/IPv6 literals). */
    if (label_count < 2U) {
        return 0;
    }
    if (!last_all_alpha || (len - last_label_start) < 2U) {
        return 0;
    }
    return 1;
}

FB_C_LOCAL int fb_reg_valid_id(const char *id, fb_u32 len) {
    fb_u32 i;
    if (!id || len == 0U || len >= 24U) {
        return 0;
    }
    for (i = 0U; i < len; ++i) {
        unsigned char c = (unsigned char)id[i];
        int ok = (c >= (unsigned char)'a' && c <= (unsigned char)'z') ||
                 (c >= (unsigned char)'0' && c <= (unsigned char)'9') ||
                 c == (unsigned char)'_' || c == (unsigned char)'-';
        if (!ok) {
            return 0;
        }
    }
    return 1;
}

FB_C_LOCAL int fb_reg_valid_path(const char *path, fb_u32 len) {
    fb_u32 i;
    if (!path || len < 2U || len >= 56U || path[0] != '/') {
        return 0;
    }
    for (i = 0U; i < len; ++i) {
        unsigned char c = (unsigned char)path[i];
        if (c <= 0x20U || c >= 0x7FU || c == (unsigned char)'\\' ||
            c == (unsigned char)'?' || c == (unsigned char)'#') {
            return 0;
        }
        if (i + 1U < len && path[i] == '.' && path[i + 1U] == '.') {
            return 0;
        }
        if (i + 1U < len && path[i] == '/' && path[i + 1U] == '/') {
            return 0;
        }
    }
    return 1;
}

FB_C_LOCAL void fb_reg_copy_ascii(char *dst, fb_u32 cap, const fb_u8 *src) {
    fb_u32 i;
    int nul = 0;
    for (i = 0U; i < cap; ++i) {
        unsigned char c = src[i];
        if (c == 0U) {
            nul = 1;
        }
        dst[i] = (!nul && c >= 0x20U && c <= 0x7EU) ? (char)c : '\0';
    }
    if (cap > 0U) {
        dst[cap - 1U] = '\0';
    }
}

FB_C_LOCAL fb_u32 fb_reg_cstr_len(const char *s, fb_u32 cap) {
    fb_u32 n = 0U;
    if (!s) {
        return 0U;
    }
    while (n < cap && s[n] != '\0') {
        n += 1U;
    }
    return n;
}

/* Decode flat FBR1 binary buffer (`/mnt/docs/sys/registry.fgs1`). Returns 1 on valid, 0 on error. */
FB_C_LOCAL int fb_reg_decode_fbr1(const fb_u8 *buf, fb_u32 len, fb_reg_flat_t *out) {
    fb_u32 ecnt, scnt, expected, off, i;
    if (!buf || !out || len < FB_REG_HDR_BYTES) {
        return 0;
    }
    if (fb_rd_u32(buf + 0U) != FB_REG_MAGIC ||
        fb_rd_u32(buf + 4U) != FB_REG_VERSION) {
        return 0;
    }
    ecnt = fb_rd_u32(buf + 8U);
    scnt = fb_rd_u32(buf + 12U);
    if (ecnt > FB_REG_MAX_ENTRIES || scnt > FB_REG_MAX_SOURCES) {
        return 0;
    }
    if (ecnt > 0U && scnt == 0U) {
        return 0;
    }
    expected = FB_REG_HDR_BYTES + scnt * FB_REG_SRC_BYTES + ecnt * FB_REG_ENTRY_BYTES;
    if (len != expected) {
        return 0;
    }

    fb_mem_zero(out, (fb_u32)sizeof(*out));
    out->source_count = scnt;
    out->entry_count = ecnt;

    off = FB_REG_HDR_BYTES;
    for (i = 0U; i < scnt; ++i) {
        const fb_u8 *p = buf + off + i * FB_REG_SRC_BYTES;
        fb_reg_source_t *s = &out->sources[i];
        s->depth = fb_rd_u32(p + 0U);
        s->flags = fb_rd_u32(p + 4U);
        s->entry_count = fb_rd_u32(p + 8U);
        if (s->depth > FB_REG_MAX_DEPTH || fb_rd_u32(p + 12U) != 0U) {
            return 0;
        }
        fb_reg_copy_ascii(s->host, 48U, p + 16U);
        if (!fb_reg_valid_dns_host(s->host, fb_reg_cstr_len(s->host, 48U))) {
            return 0;
        }
    }

    off += scnt * FB_REG_SRC_BYTES;
    for (i = 0U; i < ecnt; ++i) {
        const fb_u8 *p = buf + off + i * FB_REG_ENTRY_BYTES;
        fb_reg_entry_t *e = &out->entries[i];
        e->category = fb_rd_u32(p + 0U);
        e->source_idx = fb_rd_u32(p + 4U);
        e->cart_bytes = fb_rd_u32(p + 8U);
        e->flags = fb_rd_u32(p + 12U);
        if (e->category >= FB_REG_CAT_COUNT || e->source_idx >= scnt) {
            return 0;
        }
        fb_reg_copy_ascii(e->id, 24U, p + 16U);
        fb_reg_copy_ascii(e->title, 32U, p + 40U);
        fb_reg_copy_ascii(e->summary, 48U, p + 72U);
        fb_reg_copy_ascii(e->origin_host, 48U, p + 120U);
        fb_reg_copy_ascii(e->path, 56U, p + 168U);
        fb_mem_copy(e->sha256, p + 224U, 32U);
        if (!fb_reg_valid_id(e->id, fb_reg_cstr_len(e->id, 24U)) ||
            !fb_reg_valid_dns_host(e->origin_host, fb_reg_cstr_len(e->origin_host, 48U)) ||
            !fb_reg_valid_path(e->path, fb_reg_cstr_len(e->path, 56U))) {
            return 0;
        }
    }
    return 1;
}

/* --- Full Parser, Flattener, & Encoder API (sdk/fb_registry.c) --- */

/* Parse one `registry.kv3` text document strictly into `out`. Returns 1 on success, 0 on error. */
int fb_reg_parse_kv3(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_reg_doc_t *out,
    fb_kv_err_t *err_out
);

/* Flatten chained registries starting at `root_idx` into one cycle-safe, bounded flat union. */
int fb_reg_flatten(
    const fb_reg_doc_t *docs,
    fb_u32 doc_count,
    fb_u32 root_idx,
    fb_reg_flat_t *out
);

/* Encode a flattened registry into binary FBR1. Returns byte count or negative FE_ERR_*. */
fb_i32 fb_reg_encode_fbr1(const fb_reg_flat_t *flat, fb_u8 *out, fb_u32 cap);

#endif /* FB_REGISTRY_H */
