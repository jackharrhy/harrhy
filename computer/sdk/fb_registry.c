/*
 * fb_registry.c - Strict ISO C89 Parser, Cycle-Safe Flattener, & FBR1 Encoder
 *
 * Compiles cleanly with:
 *   clang -std=c89 -pedantic -Wall -Wextra -Werror -Wcast-align -ffp-contract=off
 * Zero heap allocations, zero libc.
 */
#include "fb_registry.h"
#include "fe_posix.h"

static void reg_set_err(fb_kv_err_t *err, const char *msg) {
    fb_u32 i = 0U;
    if (!err || !msg) {
        return;
    }
    err->line = 1U;
    err->col = 1U;
    while (msg[i] != '\0' && i + 1U < 128U) {
        err->message[i] = msg[i];
        i += 1U;
    }
    err->message[i] = '\0';
}

static char ascii_lower(char c) {
    if (c >= 'A' && c <= 'Z') {
        return (char)(c + 32);
    }
    return c;
}

static int cstr_eq_ci(const char *a, const char *b) {
    fb_u32 i = 0U;
    if (!a || !b) {
        return 0;
    }
    while (a[i] != '\0' && b[i] != '\0') {
        if (ascii_lower(a[i]) != ascii_lower(b[i])) {
            return 0;
        }
        i += 1U;
    }
    return a[i] == '\0' && b[i] == '\0';
}

static int cstr_eq(const char *a, const char *b) {
    fb_u32 i = 0U;
    if (!a || !b) {
        return 0;
    }
    while (a[i] != '\0' && b[i] != '\0') {
        if (a[i] != b[i]) {
            return 0;
        }
        i += 1U;
    }
    return a[i] == '\0' && b[i] == '\0';
}

static int str_eq_lit(fb_str_t s, const char *lit) {
    fb_u32 i = 0U;
    while (lit[i] != '\0') {
        if (i >= s.len || s.ptr[i] != lit[i]) {
            return 0;
        }
        i += 1U;
    }
    return i == s.len;
}

static void copy_lower_host(char *dst, fb_u32 cap, const char *src, fb_u32 len) {
    fb_u32 i;
    fb_mem_zero(dst, cap);
    for (i = 0U; i < len && i + 1U < cap; ++i) {
        dst[i] = ascii_lower(src[i]);
    }
}

static void copy_clean_str(char *dst, fb_u32 cap, const char *src, fb_u32 len) {
    fb_u32 i;
    fb_mem_zero(dst, cap);
    for (i = 0U; i < len && i + 1U < cap; ++i) {
        unsigned char c = (unsigned char)src[i];
        dst[i] = (c >= 0x20U && c <= 0x7EU) ? (char)c : ' ';
    }
}

static int hex_nibble(char c, fb_u8 *out) {
    if (c >= '0' && c <= '9') {
        *out = (fb_u8)(c - '0');
        return 1;
    }
    if (c >= 'a' && c <= 'f') {
        *out = (fb_u8)(c - 'a' + 10);
        return 1;
    }
    return 0;
}

static int parse_sha256_hex(const char *s, fb_u32 len, fb_u8 out[32]) {
    fb_u32 i;
    if (!s || len != 64U) {
        return 0;
    }
    for (i = 0U; i < 32U; ++i) {
        fb_u8 hi = 0U, lo = 0U;
        if (!hex_nibble(s[i * 2U], &hi) || !hex_nibble(s[i * 2U + 1U], &lo)) {
            return 0;
        }
        out[i] = (fb_u8)((hi << 4U) | lo);
    }
    return 1;
}

static int parse_category(fb_str_t s, fb_u32 *out) {
    if (str_eq_lit(s, "systems")) { *out = FB_REG_CAT_SYSTEMS; return 1; }
    if (str_eq_lit(s, "boards")) { *out = FB_REG_CAT_BOARDS; return 1; }
    if (str_eq_lit(s, "games")) { *out = FB_REG_CAT_GAMES; return 1; }
    if (str_eq_lit(s, "tools")) { *out = FB_REG_CAT_TOOLS; return 1; }
    if (str_eq_lit(s, "peers")) { *out = FB_REG_CAT_PEERS; return 1; }
    if (str_eq_lit(s, "registries")) { *out = FB_REG_CAT_REGISTRIES; return 1; }
    return 0;
}

int fb_reg_parse_kv3(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_reg_doc_t *out,
    fb_kv_err_t *err_out
) {
    fb_kv_val_t *root;
    fb_u32 ver = 0U;
    fb_str_t host_s, title_s;
    const fb_kv_val_t *chains_v;
    const fb_kv_val_t *entries_v;

    if (!src || src_len == 0U || !arena || !out) {
        reg_set_err(err_out, "null or empty registry input");
        return 0;
    }
    fb_mem_zero(out, (fb_u32)sizeof(*out));

    root = fb_kv3_parse(src, src_len, arena, err_out);
    if (!root || root->kind != FB_KV_OBJECT) {
        if (err_out && err_out->message[0] == '\0') {
            reg_set_err(err_out, "registry root must be a KV3 object");
        }
        return 0;
    }

    if (!fb_kv3_as_u32(fb_kv3_get(root, "version"), &ver) || ver != FB_REG_VERSION) {
        reg_set_err(err_out, "registry version must be 1");
        return 0;
    }
    out->version = ver;

    if (!fb_kv3_as_str(fb_kv3_get(root, "host"), &host_s) ||
        !fb_reg_valid_dns_host(host_s.ptr, host_s.len)) {
        reg_set_err(err_out, "registry host must be a valid RFC 1034/1035 DNS hostname");
        return 0;
    }
    copy_lower_host(out->host, 48U, host_s.ptr, host_s.len);

    if (fb_kv3_as_str(fb_kv3_get(root, "title"), &title_s) && title_s.len > 0U) {
        copy_clean_str(out->title, 32U, title_s.ptr, title_s.len);
    } else {
        copy_clean_str(out->title, 32U, out->host, fb_reg_cstr_len(out->host, 48U));
    }

    chains_v = fb_kv3_get(root, "chains");
    if (chains_v) {
        const fb_kv_item_t *it;
        if (chains_v->kind != FB_KV_ARRAY) {
            reg_set_err(err_out, "registry chains must be an array of DNS hostnames");
            return 0;
        }
        for (it = chains_v->arr_head; it != (const fb_kv_item_t *)0; it = it->next) {
            fb_str_t cs;
            if (out->chain_count >= FB_REG_MAX_CHAINS) {
                reg_set_err(err_out, "registry exceeds max chains (8)");
                return 0;
            }
            if (!fb_kv3_as_str(it->val, &cs) || !fb_reg_valid_dns_host(cs.ptr, cs.len)) {
                reg_set_err(err_out, "chained registry must be a valid RFC 1034/1035 DNS hostname");
                return 0;
            }
            copy_lower_host(out->chains[out->chain_count], 48U, cs.ptr, cs.len);
            out->chain_count += 1U;
        }
    }

    entries_v = fb_kv3_get(root, "entries");
    if (entries_v) {
        const fb_kv_item_t *it;
        if (entries_v->kind != FB_KV_ARRAY) {
            reg_set_err(err_out, "registry entries must be an array");
            return 0;
        }
        for (it = entries_v->arr_head; it != (const fb_kv_item_t *)0; it = it->next) {
            const fb_kv_val_t *ev = it->val;
            fb_reg_entry_t *e;
            fb_str_t id_s, title_es, cat_s, path_s, sha_s, sum_s;
            fb_u32 bytes = 0U, cat = 0U;

            if (!ev || ev->kind != FB_KV_OBJECT) {
                reg_set_err(err_out, "registry entry must be an object");
                return 0;
            }
            if (out->entry_count >= FB_REG_MAX_DOC_ENTRIES) {
                reg_set_err(err_out, "registry exceeds max entries per doc (32)");
                return 0;
            }
            if (!fb_kv3_as_str(fb_kv3_get(ev, "id"), &id_s) ||
                !fb_reg_valid_id(id_s.ptr, id_s.len)) {
                reg_set_err(err_out, "entry has invalid id");
                return 0;
            }
            if (!fb_kv3_as_str(fb_kv3_get(ev, "category"), &cat_s) ||
                !parse_category(cat_s, &cat)) {
                reg_set_err(err_out, "entry has invalid category");
                return 0;
            }
            if (!fb_kv3_as_str(fb_kv3_get(ev, "path"), &path_s) ||
                !fb_reg_valid_path(path_s.ptr, path_s.len)) {
                reg_set_err(err_out, "entry has invalid path");
                return 0;
            }
            if (!fb_kv3_as_u32(fb_kv3_get(ev, "bytes"), &bytes)) {
                reg_set_err(err_out, "entry has missing or oversized bytes");
                return 0;
            }

            e = &out->entries[out->entry_count];
            fb_mem_zero(e, (fb_u32)sizeof(*e));
            e->category = cat;
            e->cart_bytes = bytes;
            copy_clean_str(e->id, 24U, id_s.ptr, id_s.len);
            if (fb_kv3_as_str(fb_kv3_get(ev, "title"), &title_es) && title_es.len > 0U) {
                copy_clean_str(e->title, 32U, title_es.ptr, title_es.len);
            } else {
                copy_clean_str(e->title, 32U, e->id, fb_reg_cstr_len(e->id, 24U));
            }
            if (fb_kv3_as_str(fb_kv3_get(ev, "summary"), &sum_s) && sum_s.len > 0U) {
                copy_clean_str(e->summary, 48U, sum_s.ptr, sum_s.len);
            }
            copy_lower_host(e->origin_host, 48U, out->host, fb_reg_cstr_len(out->host, 48U));
            copy_clean_str(e->path, 56U, path_s.ptr, path_s.len);

            if (fb_kv3_as_str(fb_kv3_get(ev, "sha256"), &sha_s) && sha_s.len > 0U) {
                if (!parse_sha256_hex(sha_s.ptr, sha_s.len, e->sha256)) {
                    reg_set_err(err_out, "entry sha256 must be 64 lowercase hex chars");
                    return 0;
                }
                e->flags |= FB_REG_FLAG_PINNED_SHA;
            } else if (bytes > 0U) {
                reg_set_err(err_out, "non-empty entry must declare a pinned 64-hex sha256");
                return 0;
            }

            out->entry_count += 1U;
        }
    }

    return 1;
}

static int find_doc_by_host(const fb_reg_doc_t *docs, fb_u32 doc_count, const char *host) {
    fb_u32 i;
    for (i = 0U; i < doc_count; ++i) {
        if (cstr_eq_ci(docs[i].host, host)) {
            return (int)i;
        }
    }
    return -1;
}

static int flat_has_host(const fb_reg_flat_t *flat, const char *host) {
    fb_u32 i;
    for (i = 0U; i < flat->source_count; ++i) {
        if (cstr_eq_ci(flat->sources[i].host, host)) {
            return 1;
        }
    }
    return 0;
}

static int flat_has_entry_id(const fb_reg_flat_t *flat, const char *id) {
    fb_u32 i;
    for (i = 0U; i < flat->entry_count; ++i) {
        if (cstr_eq(flat->entries[i].id, id)) {
            return 1;
        }
    }
    return 0;
}

int fb_reg_flatten(
    const fb_reg_doc_t *docs,
    fb_u32 doc_count,
    fb_u32 root_idx,
    fb_reg_flat_t *out
) {
    fb_u32 q_doc[FB_REG_MAX_SOURCES];
    fb_u32 q_depth[FB_REG_MAX_SOURCES];
    fb_u32 q_head = 0U;
    fb_u32 q_tail = 0U;

    if (!docs || doc_count == 0U || root_idx >= doc_count || !out) {
        return 0;
    }
    if (!fb_reg_valid_dns_host(docs[root_idx].host, fb_reg_cstr_len(docs[root_idx].host, 48U))) {
        return 0;
    }

    fb_mem_zero(out, (fb_u32)sizeof(*out));

    /* Seed BFS with root registry (depth 0). */
    q_doc[q_tail] = root_idx;
    q_depth[q_tail] = 0U;
    q_tail += 1U;

    out->sources[0].depth = 0U;
    out->sources[0].flags = FB_REG_SRC_ONLINE;
    out->sources[0].entry_count = 0U;
    fb_mem_copy(out->sources[0].host, docs[root_idx].host, 48U);
    out->source_count = 1U;

    while (q_head < q_tail) {
        fb_u32 di = q_doc[q_head];
        fb_u32 depth = q_depth[q_head];
        fb_u32 src_idx = q_head;
        const fb_reg_doc_t *doc = &docs[di];
        fb_u32 ei, ci;
        q_head += 1U;

        /* First-writer-wins Plan 9 union: never allow downstream chains to shadow earlier IDs. */
        for (ei = 0U; ei < doc->entry_count; ++ei) {
            const fb_reg_entry_t *src_e = &doc->entries[ei];
            if (flat_has_entry_id(out, src_e->id)) {
                continue;
            }
            if (out->entry_count >= FB_REG_MAX_ENTRIES) {
                out->sources[src_idx].flags |= FB_REG_SRC_TRUNCATED;
                break;
            }
            out->entries[out->entry_count] = *src_e;
            out->entries[out->entry_count].source_idx = src_idx;
            if (depth > 0U) {
                out->entries[out->entry_count].flags |= FB_REG_FLAG_CHAINED;
            }
            fb_mem_copy(out->entries[out->entry_count].origin_host, doc->host, 48U);
            out->entry_count += 1U;
            out->sources[src_idx].entry_count += 1U;
        }

        /* Follow DNS chains if within depth and source caps. */
        for (ci = 0U; ci < doc->chain_count; ++ci) {
            const char *next_host = doc->chains[ci];
            int next_doc;
            if (depth >= FB_REG_MAX_DEPTH) {
                out->sources[src_idx].flags |= FB_REG_SRC_TRUNCATED;
                continue;
            }
            if (flat_has_host(out, next_host)) {
                out->sources[src_idx].flags |= FB_REG_SRC_CYCLE_SKIPPED;
                continue;
            }
            if (out->source_count >= FB_REG_MAX_SOURCES || q_tail >= FB_REG_MAX_SOURCES) {
                out->sources[src_idx].flags |= FB_REG_SRC_TRUNCATED;
                continue;
            }
            next_doc = find_doc_by_host(docs, doc_count, next_host);
            if (next_doc < 0) {
                /* Unreachable/unfetched chained registry is skipped cleanly without error. */
                continue;
            }
            {
                fb_u32 ns = out->source_count;
                out->sources[ns].depth = depth + 1U;
                out->sources[ns].flags = FB_REG_SRC_ONLINE;
                out->sources[ns].entry_count = 0U;
                fb_mem_copy(out->sources[ns].host, docs[next_doc].host, 48U);
                out->source_count += 1U;

                q_doc[q_tail] = (fb_u32)next_doc;
                q_depth[q_tail] = depth + 1U;
                q_tail += 1U;
            }
        }
    }

    return 1;
}

fb_i32 fb_reg_encode_fbr1(const fb_reg_flat_t *flat, fb_u8 *out, fb_u32 cap) {
    fb_u32 total, off, i;
    if (!flat || !out) {
        return FE_ERR_INVALID;
    }
    if (flat->source_count > FB_REG_MAX_SOURCES || flat->entry_count > FB_REG_MAX_ENTRIES) {
        return FE_ERR_INVALID;
    }
    if (flat->entry_count > 0U && flat->source_count == 0U) {
        return FE_ERR_INVALID;
    }
    total = FB_REG_HDR_BYTES +
            flat->source_count * FB_REG_SRC_BYTES +
            flat->entry_count * FB_REG_ENTRY_BYTES;
    if (total > cap) {
        return FE_ERR_OVERFLOW;
    }

    fb_mem_zero(out, total);
    fb_wr_u32(out + 0U, FB_REG_MAGIC);
    fb_wr_u32(out + 4U, FB_REG_VERSION);
    fb_wr_u32(out + 8U, flat->entry_count);
    fb_wr_u32(out + 12U, flat->source_count);

    off = FB_REG_HDR_BYTES;
    for (i = 0U; i < flat->source_count; ++i) {
        const fb_reg_source_t *s = &flat->sources[i];
        fb_u8 *p = out + off + i * FB_REG_SRC_BYTES;
        if (s->depth > FB_REG_MAX_DEPTH ||
            !fb_reg_valid_dns_host(s->host, fb_reg_cstr_len(s->host, 48U))) {
            return FE_ERR_INVALID;
        }
        fb_wr_u32(p + 0U, s->depth);
        fb_wr_u32(p + 4U, s->flags);
        fb_wr_u32(p + 8U, s->entry_count);
        fb_wr_u32(p + 12U, 0U);
        fb_mem_copy(p + 16U, s->host, 48U);
    }

    off += flat->source_count * FB_REG_SRC_BYTES;
    for (i = 0U; i < flat->entry_count; ++i) {
        const fb_reg_entry_t *e = &flat->entries[i];
        fb_u8 *p = out + off + i * FB_REG_ENTRY_BYTES;
        if (e->category >= FB_REG_CAT_COUNT || e->source_idx >= flat->source_count ||
            !fb_reg_valid_id(e->id, fb_reg_cstr_len(e->id, 24U)) ||
            !fb_reg_valid_dns_host(e->origin_host, fb_reg_cstr_len(e->origin_host, 48U)) ||
            !fb_reg_valid_path(e->path, fb_reg_cstr_len(e->path, 56U))) {
            return FE_ERR_INVALID;
        }
        fb_wr_u32(p + 0U, e->category);
        fb_wr_u32(p + 4U, e->source_idx);
        fb_wr_u32(p + 8U, e->cart_bytes);
        fb_wr_u32(p + 12U, e->flags);
        fb_mem_copy(p + 16U, e->id, 24U);
        fb_mem_copy(p + 40U, e->title, 32U);
        fb_mem_copy(p + 72U, e->summary, 48U);
        fb_mem_copy(p + 120U, e->origin_host, 48U);
        fb_mem_copy(p + 168U, e->path, 56U);
        fb_mem_copy(p + 224U, e->sha256, 32U);
    }

    return (fb_i32)total;
}
