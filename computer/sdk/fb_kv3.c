/*
 * fb_kv3.c - Freestanding Dependable C89 KV3 Parser & Formatter
 */
#include "fb_kv3.h"

typedef struct {
    const char *src;
    fb_u32 len;
    fb_u32 pos;
    fb_u32 line;
    fb_u32 col;
    fb_u32 depth;
    fb_arena_t *arena;
    fb_kv_err_t *err;
    int failed;
} kv_parser_t;

static void set_err(kv_parser_t *p, fb_u32 line, fb_u32 col, const char *msg) {
    fb_u32 i;
    if (p->failed) {
        return;
    }
    p->failed = 1;
    if (!p->err) {
        return;
    }
    p->err->line = line;
    p->err->col = col;
    for (i = 0U; i < 127U && msg && msg[i] != '\0'; ++i) {
        p->err->message[i] = msg[i];
    }
    p->err->message[i] = '\0';
}

static int is_eof(const kv_parser_t *p) {
    return p->pos >= p->len;
}

static fb_u8 peek_at(const kv_parser_t *p, fb_u32 offset) {
    if (offset >= p->len - p->pos) {
        return 0U;
    }
    return (fb_u8)p->src[p->pos + offset];
}

static fb_u8 bump(kv_parser_t *p) {
    fb_u8 b;
    if (p->pos >= p->len) {
        return 0U;
    }
    b = (fb_u8)p->src[p->pos];
    p->pos += 1U;
    if (b == (fb_u8)'\n') {
        p->line += 1U;
        p->col = 1U;
    } else {
        p->col += 1U;
    }
    return b;
}

static int starts_with_cstr(const kv_parser_t *p, const char *lit) {
    fb_u32 i = 0U;
    while (lit[i] != '\0') {
        if (peek_at(p, i) != (fb_u8)lit[i]) {
            return 0;
        }
        i += 1U;
    }
    return 1;
}

static int is_alpha(fb_u8 b) {
    return (b >= (fb_u8)'a' && b <= (fb_u8)'z') || (b >= (fb_u8)'A' && b <= (fb_u8)'Z');
}

static int is_digit(fb_u8 b) {
    return b >= (fb_u8)'0' && b <= (fb_u8)'9';
}

static int is_hex_digit(fb_u8 b, fb_u32 *out) {
    if (b >= (fb_u8)'0' && b <= (fb_u8)'9') {
        *out = (fb_u32)(b - (fb_u8)'0');
        return 1;
    }
    if (b >= (fb_u8)'a' && b <= (fb_u8)'f') {
        *out = (fb_u32)(b - (fb_u8)'a' + 10U);
        return 1;
    }
    if (b >= (fb_u8)'A' && b <= (fb_u8)'F') {
        *out = (fb_u32)(b - (fb_u8)'A' + 10U);
        return 1;
    }
    return 0;
}

static int is_key_start(fb_u8 b) {
    return is_alpha(b) || b == (fb_u8)'_';
}

static int is_key_char(fb_u8 b) {
    return is_alpha(b) || is_digit(b) || b == (fb_u8)'_' || b == (fb_u8)'-' || b == (fb_u8)'.';
}

static void skip_ws_and_comments(kv_parser_t *p) {
    for (;;) {
        while (!is_eof(p)) {
            fb_u8 b = peek_at(p, 0U);
            if (b == (fb_u8)' ' || b == (fb_u8)'\t' || b == (fb_u8)'\r' || b == (fb_u8)'\n') {
                (void)bump(p);
            } else {
                break;
            }
        }
        if (peek_at(p, 0U) == (fb_u8)'/' && peek_at(p, 1U) == (fb_u8)'/') {
            while (!is_eof(p)) {
                if (bump(p) == (fb_u8)'\n') {
                    break;
                }
            }
            continue;
        }
        if (peek_at(p, 0U) == (fb_u8)'/' && peek_at(p, 1U) == (fb_u8)'*') {
            fb_u32 sl = p->line;
            fb_u32 sc = p->col;
            int closed = 0;
            (void)bump(p);
            (void)bump(p);
            while (!is_eof(p)) {
                if (peek_at(p, 0U) == (fb_u8)'*' && peek_at(p, 1U) == (fb_u8)'/') {
                    (void)bump(p);
                    (void)bump(p);
                    closed = 1;
                    break;
                }
                (void)bump(p);
            }
            if (!closed) {
                set_err(p, sl, sc, "unterminated block comment");
                return;
            }
            continue;
        }
        break;
    }
}

static fb_kv_val_t *alloc_val(kv_parser_t *p, fb_kv_kind_t kind) {
    fb_kv_val_t *v = (fb_kv_val_t *)fb_arena_alloc_zero(p->arena, (fb_u32)sizeof(fb_kv_val_t));
    if (!v) {
        set_err(p, p->line, p->col, "arena out of memory");
        return (fb_kv_val_t *)0;
    }
    v->kind = kind;
    return v;
}

static fb_kv_val_t *parse_value(kv_parser_t *p);
static fb_kv_val_t *parse_object_entries(kv_parser_t *p, int expect_brace);

static fb_str_t parse_string_raw(kv_parser_t *p) {
    fb_u32 sl = p->line;
    fb_u32 sc = p->col;
    fb_str_t empty;
    empty.ptr = "";
    empty.len = 0U;

    if (starts_with_cstr(p, "\"\"\"")) {
        fb_u32 content_start;
        fb_u32 content_len;
        char *copy;
        (void)bump(p);
        (void)bump(p);
        (void)bump(p);
        if (peek_at(p, 0U) == (fb_u8)'\r') {
            (void)bump(p);
        }
        if (peek_at(p, 0U) == (fb_u8)'\n') {
            (void)bump(p);
        }
        content_start = p->pos;
        while (!is_eof(p)) {
            if (starts_with_cstr(p, "\"\"\"")) {
                content_len = p->pos - content_start;
                (void)bump(p);
                (void)bump(p);
                (void)bump(p);
                copy = fb_arena_strndup(p->arena, p->src + content_start, content_len);
                if (!copy) {
                    set_err(p, sl, sc, "arena out of memory");
                    return empty;
                }
                return fb_str_make(copy, content_len);
            }
            (void)bump(p);
        }
        set_err(p, sl, sc, "unterminated multiline string");
        return empty;
    }

    if (bump(p) != (fb_u8)'"') {
        set_err(p, sl, sc, "expected '\"'");
        return empty;
    }

    /* Pass 1: measure decoded length and validate escapes without realloc */
    {
        fb_u32 save_pos = p->pos;
        fb_u32 save_line = p->line;
        fb_u32 save_col = p->col;
        fb_u32 out_len = 0U;
        int closed = 0;
        char *dst;
        fb_u32 wi = 0U;

        while (!is_eof(p)) {
            fb_u8 b = bump(p);
            if (b == (fb_u8)'"') {
                closed = 1;
                break;
            }
            if (b == (fb_u8)'\\') {
                fb_u8 esc;
                if (is_eof(p)) {
                    set_err(p, p->line, p->col, "unterminated escape sequence");
                    return empty;
                }
                esc = bump(p);
                if (esc == (fb_u8)'"' || esc == (fb_u8)'\\' || esc == (fb_u8)'/'
                    || esc == (fb_u8)'n' || esc == (fb_u8)'r' || esc == (fb_u8)'t') {
                    out_len += 1U;
                } else {
                    set_err(p, p->line, p->col, "invalid escape sequence");
                    return empty;
                }
            } else {
                out_len += 1U;
            }
        }
        if (!closed) {
            set_err(p, sl, sc, "unterminated string literal");
            return empty;
        }
        dst = (char *)fb_arena_alloc_aligned(p->arena, out_len + 1U, 1U);
        if (!dst) {
            set_err(p, sl, sc, "arena out of memory");
            return empty;
        }

        /* Pass 2: decode into exact arena slice */
        p->pos = save_pos;
        p->line = save_line;
        p->col = save_col;
        while (!is_eof(p)) {
            fb_u8 b = bump(p);
            if (b == (fb_u8)'"') {
                break;
            }
            if (b == (fb_u8)'\\') {
                fb_u8 esc = bump(p);
                if (esc == (fb_u8)'n') dst[wi++] = '\n';
                else if (esc == (fb_u8)'r') dst[wi++] = '\r';
                else if (esc == (fb_u8)'t') dst[wi++] = '\t';
                else dst[wi++] = (char)esc;
            } else {
                dst[wi++] = (char)b;
            }
        }
        dst[out_len] = '\0';
        return fb_str_make(dst, out_len);
    }
}

static int parse_hex_color_str(fb_str_t s, double out[4]) {
    fb_u32 d0, d1, i, comps;
    if (s.len != 7U && s.len != 9U) {
        return 0;
    }
    if (s.ptr[0] != '#') {
        return 0;
    }
    comps = (s.len == 7U) ? 3U : 4U;
    for (i = 0U; i < comps; ++i) {
        if (!is_hex_digit((fb_u8)s.ptr[1U + i * 2U], &d0)
            || !is_hex_digit((fb_u8)s.ptr[2U + i * 2U], &d1)) {
            return 0;
        }
        out[i] = (double)((d0 << 4) | d1) / 255.0;
    }
    if (comps == 3U) {
        out[3] = 1.0;
    }
    return 1;
}

static fb_kv_val_t *parse_number(kv_parser_t *p) {
    fb_u32 sl = p->line;
    fb_u32 sc = p->col;
    int neg = 0;
    int is_float = 0;
    int has_digits = 0;
    fb_u32 int_mag = 0U;
    int int_overflow = 0;
    double fval = 0.0;
    double frac_scale = 0.1;
    int exp_neg = 0;
    int exp_val = 0;
    fb_kv_val_t *v;

    if (peek_at(p, 0U) == (fb_u8)'-') {
        neg = 1;
        (void)bump(p);
    } else if (peek_at(p, 0U) == (fb_u8)'+') {
        (void)bump(p);
    }

    /* Hex (0x...) and binary (0b...) integer literals */
    if (peek_at(p, 0U) == (fb_u8)'0'
        && (peek_at(p, 1U) == (fb_u8)'x' || peek_at(p, 1U) == (fb_u8)'X'
            || peek_at(p, 1U) == (fb_u8)'b' || peek_at(p, 1U) == (fb_u8)'B')) {
        fb_u8 rch = peek_at(p, 1U);
        fb_u32 radix = (rch == (fb_u8)'x' || rch == (fb_u8)'X') ? 16U : 2U;
        (void)bump(p);
        (void)bump(p);
        while (!is_eof(p)) {
            fb_u8 b = peek_at(p, 0U);
            fb_u32 d = 0U;
            if (b == (fb_u8)'_') {
                (void)bump(p);
                continue;
            }
            if (!is_hex_digit(b, &d) || d >= radix) {
                break;
            }
            has_digits = 1;
            if (int_mag > (0xFFFFFFFFU - d) / radix) {
                set_err(p, sl, sc, "radix integer literal overflows u32");
                return (fb_kv_val_t *)0;
            }
            int_mag = int_mag * radix + d;
            (void)bump(p);
        }
        if (!has_digits) {
            set_err(p, sl, sc, "invalid radix integer literal");
            return (fb_kv_val_t *)0;
        }
        v = alloc_val(p, FB_KV_INT);
        if (!v) {
            return (fb_kv_val_t *)0;
        }
        v->int_mag = int_mag;
        v->int_neg = (fb_u8)(neg && int_mag != 0U ? 1U : 0U);
        v->int_is_hex = (fb_u8)(radix == 16U ? 1U : 0U);
        return v;
    }

    while (!is_eof(p) && is_digit(peek_at(p, 0U))) {
        fb_u32 d = (fb_u32)(bump(p) - (fb_u8)'0');
        has_digits = 1;
        fval = fval * 10.0 + (double)d;
        if (!int_overflow) {
            if (int_mag > (0xFFFFFFFFU - d) / 10U) {
                int_overflow = 1;
            } else {
                int_mag = int_mag * 10U + d;
            }
        }
    }

    if (peek_at(p, 0U) == (fb_u8)'.') {
        is_float = 1;
        (void)bump(p);
        while (!is_eof(p) && is_digit(peek_at(p, 0U))) {
            fb_u32 d = (fb_u32)(bump(p) - (fb_u8)'0');
            has_digits = 1;
            fval += (double)d * frac_scale;
            frac_scale *= 0.1;
        }
    }

    if (peek_at(p, 0U) == (fb_u8)'e' || peek_at(p, 0U) == (fb_u8)'E') {
        int exp_digits = 0;
        is_float = 1;
        (void)bump(p);
        if (peek_at(p, 0U) == (fb_u8)'-') {
            exp_neg = 1;
            (void)bump(p);
        } else if (peek_at(p, 0U) == (fb_u8)'+') {
            (void)bump(p);
        }
        while (!is_eof(p) && is_digit(peek_at(p, 0U))) {
            fb_u32 d = (fb_u32)(bump(p) - (fb_u8)'0');
            exp_digits = 1;
            if (exp_val < 308) {
                exp_val = exp_val * 10 + (int)d;
            }
        }
        if (!exp_digits) {
            set_err(p, sl, sc, "invalid float exponent");
            return (fb_kv_val_t *)0;
        }
        {
            double pow10 = 1.0;
            int e = exp_val;
            double base = 10.0;
            while (e > 0) {
                if ((e & 1) != 0) {
                    pow10 *= base;
                }
                base *= base;
                e >>= 1;
            }
            if (exp_neg) {
                fval /= pow10;
            } else {
                fval *= pow10;
            }
        }
    }

    if (!has_digits) {
        set_err(p, sl, sc, "invalid number");
        return (fb_kv_val_t *)0;
    }

    if (is_float || int_overflow) {
        v = alloc_val(p, FB_KV_FLOAT);
        if (!v) {
            return (fb_kv_val_t *)0;
        }
        v->float_val = neg ? -fval : fval;
        return v;
    }

    v = alloc_val(p, FB_KV_INT);
    if (!v) {
        return (fb_kv_val_t *)0;
    }
    v->int_mag = int_mag;
    v->int_neg = (fb_u8)(neg && int_mag != 0U ? 1U : 0U);
    v->int_is_hex = 0U;
    return v;
}

static int parse_f64_component(kv_parser_t *p, double *out) {
    fb_kv_val_t *num = parse_number(p);
    if (!num) {
        return 0;
    }
    return fb_kv3_as_f64(num, out);
}

static int parse_float_tuple(kv_parser_t *p, fb_u32 min_n, fb_u32 max_n, double out[4], fb_u32 *got) {
    fb_u32 count = 0U;
    skip_ws_and_comments(p);
    if (p->failed || bump(p) != (fb_u8)'(') {
        set_err(p, p->line, p->col, "expected '(' in constructor");
        return 0;
    }
    for (;;) {
        skip_ws_and_comments(p);
        if (p->failed) {
            return 0;
        }
        if (peek_at(p, 0U) == (fb_u8)')') {
            (void)bump(p);
            break;
        }
        if (count >= 4U) {
            set_err(p, p->line, p->col, "too many components in constructor");
            return 0;
        }
        if (!parse_f64_component(p, &out[count])) {
            return 0;
        }
        count += 1U;
        skip_ws_and_comments(p);
        if (peek_at(p, 0U) == (fb_u8)',') {
            (void)bump(p);
        } else if (peek_at(p, 0U) == (fb_u8)')') {
            (void)bump(p);
            break;
        } else {
            set_err(p, p->line, p->col, "expected ',' or ')' in constructor");
            return 0;
        }
    }
    if (count < min_n || count > max_n) {
        set_err(p, p->line, p->col, "wrong component count in constructor");
        return 0;
    }
    *got = count;
    return 1;
}

static fb_kv_val_t *parse_color_ctor(kv_parser_t *p) {
    double rgba[4];
    fb_u32 got = 0U;
    fb_kv_val_t *v;
    skip_ws_and_comments(p);
    if (p->failed || bump(p) != (fb_u8)'(') {
        set_err(p, p->line, p->col, "expected '(' after color");
        return (fb_kv_val_t *)0;
    }
    skip_ws_and_comments(p);
    if (peek_at(p, 0U) == (fb_u8)'"') {
        fb_str_t s = parse_string_raw(p);
        if (p->failed) {
            return (fb_kv_val_t *)0;
        }
        skip_ws_and_comments(p);
        if (bump(p) != (fb_u8)')') {
            set_err(p, p->line, p->col, "expected ')' after color string");
            return (fb_kv_val_t *)0;
        }
        if (!parse_hex_color_str(s, rgba)) {
            set_err(p, p->line, p->col, "invalid hex color in color(...)");
            return (fb_kv_val_t *)0;
        }
        v = alloc_val(p, FB_KV_COLOR);
        if (!v) {
            return (fb_kv_val_t *)0;
        }
        v->vec[0] = rgba[0];
        v->vec[1] = rgba[1];
        v->vec[2] = rgba[2];
        v->vec[3] = rgba[3];
        return v;
    }
    /* Numeric color(r, g, b[, a]) */
    for (;;) {
        skip_ws_and_comments(p);
        if (p->failed) {
            return (fb_kv_val_t *)0;
        }
        if (peek_at(p, 0U) == (fb_u8)')') {
            (void)bump(p);
            break;
        }
        if (got >= 4U) {
            set_err(p, p->line, p->col, "too many components in color(...)");
            return (fb_kv_val_t *)0;
        }
        if (!parse_f64_component(p, &rgba[got])) {
            return (fb_kv_val_t *)0;
        }
        got += 1U;
        skip_ws_and_comments(p);
        if (peek_at(p, 0U) == (fb_u8)',') {
            (void)bump(p);
        } else if (peek_at(p, 0U) == (fb_u8)')') {
            (void)bump(p);
            break;
        } else {
            set_err(p, p->line, p->col, "expected ',' or ')' in color(...)");
            return (fb_kv_val_t *)0;
        }
    }
    if (got != 3U && got != 4U) {
        set_err(p, p->line, p->col, "color() expects 3 or 4 components");
        return (fb_kv_val_t *)0;
    }
    if (got == 3U) {
        rgba[3] = 1.0;
    }
    v = alloc_val(p, FB_KV_COLOR);
    if (!v) {
        return (fb_kv_val_t *)0;
    }
    v->vec[0] = rgba[0];
    v->vec[1] = rgba[1];
    v->vec[2] = rgba[2];
    v->vec[3] = rgba[3];
    return v;
}

static fb_kv_val_t *parse_array(kv_parser_t *p) {
    fb_kv_val_t *arr;
    fb_kv_item_t *tail = (fb_kv_item_t *)0;
    if (p->depth >= FB_KV3_MAX_DEPTH) {
        set_err(p, p->line, p->col, "maximum KV3 nesting depth exceeded");
        return (fb_kv_val_t *)0;
    }
    (void)bump(p); /* '[' */
    arr = alloc_val(p, FB_KV_ARRAY);
    if (!arr) {
        return (fb_kv_val_t *)0;
    }
    p->depth += 1U;
    for (;;) {
        fb_kv_val_t *elem;
        fb_kv_item_t *node;
        fb_u32 begin;
        skip_ws_and_comments(p);
        if (p->failed) {
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        if (is_eof(p)) {
            set_err(p, p->line, p->col, "unterminated array");
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        if (peek_at(p, 0U) == (fb_u8)']') {
            (void)bump(p);
            break;
        }
        begin = p->pos;
        elem = parse_value(p);
        if (!elem) {
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        node = (fb_kv_item_t *)fb_arena_alloc_zero(p->arena, (fb_u32)sizeof(fb_kv_item_t));
        if (!node) {
            set_err(p, p->line, p->col, "arena out of memory");
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        node->val = elem;
        node->begin = begin;
        node->end = p->pos;
        if (!arr->arr_head) {
            arr->arr_head = node;
        } else {
            tail->next = node;
        }
        tail = node;
        arr->count += 1U;

        skip_ws_and_comments(p);
        if (peek_at(p, 0U) == (fb_u8)',' || peek_at(p, 0U) == (fb_u8)';') {
            (void)bump(p);
        }
    }
    p->depth -= 1U;
    return arr;
}

static fb_str_t parse_bare_key(kv_parser_t *p) {
    fb_u32 start = p->pos;
    fb_u32 len;
    char *copy;
    fb_str_t empty;
    empty.ptr = "";
    empty.len = 0U;
    while (!is_eof(p) && is_key_char(peek_at(p, 0U))) {
        (void)bump(p);
    }
    len = p->pos - start;
    if (len == 0U) {
        set_err(p, p->line, p->col, "expected key");
        return empty;
    }
    copy = fb_arena_strndup(p->arena, p->src + start, len);
    if (!copy) {
        set_err(p, p->line, p->col, "arena out of memory");
        return empty;
    }
    return fb_str_make(copy, len);
}

/* Most records are short. Wide authoring dictionaries need a linear pass.
 * Account for the temporary table in fb_kv3_measure just like the tree. */
static int unique_keys(kv_parser_t *p, fb_kv_val_t *obj) {
    fb_kv_entry_t *entry, *previous;
    fb_kv_entry_t **slots;
    fb_u32 capacity, hash, i;
    if (obj->count < 2U) return 1;
    if (obj->count <= 24U) {
        for (entry = obj->obj_head; entry; entry = entry->next) {
            for (previous = obj->obj_head; previous != entry; previous = previous->next) {
                if (fb_str_eq(previous->key, entry->key)) return 0;
            }
        }
        return 1;
    }
    /* Every key already owns a larger entry in this same 32-bit arena. */
    capacity = obj->count * 2U + 1U;
    slots = (fb_kv_entry_t **)fb_arena_alloc_zero(p->arena, capacity * (fb_u32)sizeof(*slots));
    if (!slots) {
        set_err(p, p->line, p->col, "arena out of memory");
        return 0;
    }
    for (entry = obj->obj_head; entry; entry = entry->next) {
        hash = 2166136261U;
        for (i = 0U; i < entry->key.len; ++i) {
            hash = (hash ^ (fb_u8)entry->key.ptr[i]) * 16777619U;
        }
        i = hash % capacity;
        while (slots[i]) {
            if (fb_str_eq(slots[i]->key, entry->key)) return 0;
            if (++i == capacity) i = 0U;
        }
        slots[i] = entry;
    }
    return 1;
}

static fb_kv_val_t *parse_object_entries(kv_parser_t *p, int expect_brace) {
    fb_kv_val_t *obj;
    fb_kv_entry_t *tail = (fb_kv_entry_t *)0;
    if (p->depth >= FB_KV3_MAX_DEPTH) {
        set_err(p, p->line, p->col, "maximum KV3 nesting depth exceeded");
        return (fb_kv_val_t *)0;
    }
    obj = alloc_val(p, FB_KV_OBJECT);
    if (!obj) {
        return (fb_kv_val_t *)0;
    }
    p->depth += 1U;
    for (;;) {
        fb_str_t key;
        fb_kv_val_t *val;
        fb_kv_entry_t *ent;
        fb_u32 begin;
        skip_ws_and_comments(p);
        if (p->failed) {
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        if (is_eof(p)) {
            if (expect_brace) {
                set_err(p, p->line, p->col, "unterminated object");
                p->depth -= 1U;
                return (fb_kv_val_t *)0;
            }
            break;
        }
        if (expect_brace && peek_at(p, 0U) == (fb_u8)'}') {
            (void)bump(p);
            break;
        }
        if (peek_at(p, 0U) == (fb_u8)'"') {
            key = parse_string_raw(p);
        } else {
            key = parse_bare_key(p);
        }
        if (p->failed) {
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        skip_ws_and_comments(p);
        if (peek_at(p, 0U) != (fb_u8)'=' && peek_at(p, 0U) != (fb_u8)':') {
            set_err(p, p->line, p->col, "expected '=' or ':' after key");
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        (void)bump(p);
        skip_ws_and_comments(p);
        begin = p->pos;
        val = parse_value(p);
        if (!val) {
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        ent = (fb_kv_entry_t *)fb_arena_alloc_zero(p->arena, (fb_u32)sizeof(fb_kv_entry_t));
        if (!ent) {
            set_err(p, p->line, p->col, "arena out of memory");
            p->depth -= 1U;
            return (fb_kv_val_t *)0;
        }
        ent->key = key;
        ent->val = val;
        ent->begin = begin;
        ent->end = p->pos;
        if (!obj->obj_head) {
            obj->obj_head = ent;
        } else {
            tail->next = ent;
        }
        tail = ent;
        obj->count += 1U;

        skip_ws_and_comments(p);
        if (peek_at(p, 0U) == (fb_u8)',' || peek_at(p, 0U) == (fb_u8)';') {
            (void)bump(p);
        }
    }
    p->depth -= 1U;
    if (!unique_keys(p, obj)) {
        if (!p->failed) set_err(p, p->line, p->col, "duplicate object key");
        return (fb_kv_val_t *)0;
    }
    return obj;
}

static fb_kv_val_t *parse_value(kv_parser_t *p) {
    fb_u8 b;
    skip_ws_and_comments(p);
    if (p->failed) {
        return (fb_kv_val_t *)0;
    }
    if (is_eof(p)) {
        set_err(p, p->line, p->col, "unexpected end of input");
        return (fb_kv_val_t *)0;
    }
    b = peek_at(p, 0U);
    if (b == (fb_u8)'{') {
        (void)bump(p);
        return parse_object_entries(p, 1);
    }
    if (b == (fb_u8)'[') {
        return parse_array(p);
    }
    if (b == (fb_u8)'"') {
        fb_str_t s = parse_string_raw(p);
        fb_kv_val_t *v;
        if (p->failed) {
            return (fb_kv_val_t *)0;
        }
        v = alloc_val(p, FB_KV_STRING);
        if (!v) {
            return (fb_kv_val_t *)0;
        }
        v->str_val = s;
        return v;
    }
    if (b == (fb_u8)'#') {
        fb_u32 start = p->pos;
        double rgba[4];
        fb_str_t raw;
        fb_kv_val_t *v;
        (void)bump(p);
        while (!is_eof(p)) {
            fb_u32 d = 0U;
            if (!is_hex_digit(peek_at(p, 0U), &d)) {
                break;
            }
            (void)bump(p);
        }
        raw = fb_str_make(p->src + start, p->pos - start);
        if (!parse_hex_color_str(raw, rgba)) {
            set_err(p, p->line, p->col, "invalid #hex color literal");
            return (fb_kv_val_t *)0;
        }
        v = alloc_val(p, FB_KV_COLOR);
        if (!v) {
            return (fb_kv_val_t *)0;
        }
        v->vec[0] = rgba[0];
        v->vec[1] = rgba[1];
        v->vec[2] = rgba[2];
        v->vec[3] = rgba[3];
        return v;
    }
    if (b == (fb_u8)'-' || b == (fb_u8)'+' || is_digit(b)) {
        return parse_number(p);
    }
    if (is_key_start(b)) {
        fb_u32 start = p->pos;
        fb_u32 len;
        fb_str_t ident;
        fb_kv_val_t *v;
        while (!is_eof(p) && (is_alpha(peek_at(p, 0U)) || is_digit(peek_at(p, 0U)) || peek_at(p, 0U) == (fb_u8)'_')) {
            (void)bump(p);
        }
        len = p->pos - start;
        ident = fb_str_make(p->src + start, len);

        /* Typed asset ref: kind:"target" */
        if (peek_at(p, 0U) == (fb_u8)':' && peek_at(p, 1U) == (fb_u8)'"') {
            char *kcopy;
            fb_str_t target;
            (void)bump(p);
            target = parse_string_raw(p);
            if (p->failed) {
                return (fb_kv_val_t *)0;
            }
            kcopy = fb_arena_strndup(p->arena, ident.ptr, ident.len);
            if (!kcopy) {
                set_err(p, p->line, p->col, "arena out of memory");
                return (fb_kv_val_t *)0;
            }
            v = alloc_val(p, FB_KV_ASSET_REF);
            if (!v) {
                return (fb_kv_val_t *)0;
            }
            v->ref_kind = fb_str_make(kcopy, ident.len);
            v->str_val = target;
            return v;
        }

        if (fb_str_eq_cstr(ident, "true")) {
            v = alloc_val(p, FB_KV_BOOL);
            if (v) v->bool_val = 1;
            return v;
        }
        if (fb_str_eq_cstr(ident, "false")) {
            v = alloc_val(p, FB_KV_BOOL);
            if (v) v->bool_val = 0;
            return v;
        }
        if (fb_str_eq_cstr(ident, "null")) {
            return alloc_val(p, FB_KV_NULL);
        }
        if (fb_str_eq_cstr(ident, "vec2")) {
            double c[4];
            fb_u32 got = 0U;
            if (!parse_float_tuple(p, 2U, 2U, c, &got)) {
                return (fb_kv_val_t *)0;
            }
            v = alloc_val(p, FB_KV_VEC2);
            if (v) {
                v->vec[0] = c[0];
                v->vec[1] = c[1];
            }
            return v;
        }
        if (fb_str_eq_cstr(ident, "vec3")) {
            double c[4];
            fb_u32 got = 0U;
            if (!parse_float_tuple(p, 3U, 3U, c, &got)) {
                return (fb_kv_val_t *)0;
            }
            v = alloc_val(p, FB_KV_VEC3);
            if (v) {
                v->vec[0] = c[0];
                v->vec[1] = c[1];
                v->vec[2] = c[2];
            }
            return v;
        }
        if (fb_str_eq_cstr(ident, "color")) {
            return parse_color_ctor(p);
        }
        set_err(p, p->line, p->col, "unknown identifier");
        return (fb_kv_val_t *)0;
    }

    set_err(p, p->line, p->col, "unexpected character");
    return (fb_kv_val_t *)0;
}

fb_kv_val_t *fb_kv3_parse(
    const char *src,
    fb_u32 src_len,
    fb_arena_t *arena,
    fb_kv_err_t *err_out
) {
    kv_parser_t p;
    fb_kv_val_t *root;
    p.src = src ? src : "";
    p.len = src_len;
    p.pos = 0U;
    p.line = 1U;
    p.col = 1U;
    p.depth = 0U;
    p.arena = arena;
    p.err = err_out;
    p.failed = 0;

    if (err_out) {
        err_out->line = 0U;
        err_out->col = 0U;
        err_out->message[0] = '\0';
    }

    skip_ws_and_comments(&p);
    if (p.failed) {
        return (fb_kv_val_t *)0;
    }
    if (is_eof(&p)) {
        return alloc_val(&p, FB_KV_OBJECT);
    }
    if (peek_at(&p, 0U) == (fb_u8)'{') {
        (void)bump(&p);
        root = parse_object_entries(&p, 1);
    } else {
        root = parse_object_entries(&p, 0);
    }
    if (!root || p.failed) {
        return (fb_kv_val_t *)0;
    }
    skip_ws_and_comments(&p);
    if (p.failed) {
        return (fb_kv_val_t *)0;
    }
    if (!is_eof(&p)) {
        set_err(&p, p.line, p.col, "unexpected trailing token");
        return (fb_kv_val_t *)0;
    }
    return root;
}

const fb_kv_val_t *fb_kv3_get(const fb_kv_val_t *obj, const char *key) {
    const fb_kv_entry_t *e;
    if (!obj || obj->kind != FB_KV_OBJECT || !key) {
        return (const fb_kv_val_t *)0;
    }
    for (e = obj->obj_head; e; e = e->next) {
        if (fb_str_eq_cstr(e->key, key)) {
            return e->val;
        }
    }
    return (const fb_kv_val_t *)0;
}

int fb_kv3_as_u32(const fb_kv_val_t *v, fb_u32 *out) {
    if (!v || v->kind != FB_KV_INT || v->int_neg != 0U) {
        return 0;
    }
    *out = v->int_mag;
    return 1;
}

int fb_kv3_as_i32(const fb_kv_val_t *v, fb_i32 *out) {
    if (!v || v->kind != FB_KV_INT) {
        return 0;
    }
    if (v->int_neg) {
        if (v->int_mag > 0x80000000U) {
            return 0;
        }
        if (v->int_mag == 0x80000000U) {
            *out = (-2147483647 - 1);
            return 1;
        }
        *out = -(fb_i32)v->int_mag;
        return 1;
    }
    if (v->int_mag > 0x7FFFFFFFU) {
        return 0;
    }
    *out = (fb_i32)v->int_mag;
    return 1;
}

int fb_kv3_as_f64(const fb_kv_val_t *v, double *out) {
    if (!v) {
        return 0;
    }
    if (v->kind == FB_KV_FLOAT) {
        *out = v->float_val;
        return 1;
    }
    if (v->kind == FB_KV_INT) {
        double d = (double)v->int_mag;
        *out = v->int_neg ? -d : d;
        return 1;
    }
    return 0;
}

int fb_kv3_as_bool(const fb_kv_val_t *v, int *out) {
    if (!v || v->kind != FB_KV_BOOL) {
        return 0;
    }
    *out = v->bool_val;
    return 1;
}

int fb_kv3_as_str(const fb_kv_val_t *v, fb_str_t *out) {
    if (!v || (v->kind != FB_KV_STRING && v->kind != FB_KV_ASSET_REF)) {
        return 0;
    }
    *out = v->str_val;
    return 1;
}

/* --- Canonical Formatter --- */

static void fmt_indent(fb_buf_t *out, fb_u32 depth) {
    fb_u32 i;
    for (i = 0U; i < depth; ++i) {
        fb_buf_putc(out, '\t');
    }
}

static int str_has_newline(fb_str_t s) {
    fb_u32 i;
    for (i = 0U; i < s.len; ++i) {
        if (s.ptr[i] == '\n') {
            return 1;
        }
    }
    return 0;
}

static int str_has_triple_quote(fb_str_t s) {
    fb_u32 i;
    for (i = 0U; i + 2U < s.len; ++i) {
        if (s.ptr[i] == '"' && s.ptr[i + 1U] == '"' && s.ptr[i + 2U] == '"') {
            return 1;
        }
    }
    return 0;
}

static void fmt_escaped_str(fb_buf_t *out, fb_str_t s) {
    fb_u32 i;
    fb_buf_putc(out, '"');
    for (i = 0U; i < s.len; ++i) {
        char c = s.ptr[i];
        if (c == '"') fb_buf_puts(out, "\\\"");
        else if (c == '\\') fb_buf_puts(out, "\\\\");
        else if (c == '\n') fb_buf_puts(out, "\\n");
        else if (c == '\r') fb_buf_puts(out, "\\r");
        else if (c == '\t') fb_buf_puts(out, "\\t");
        else fb_buf_putc(out, c);
    }
    fb_buf_putc(out, '"');
}

static void fmt_f64(fb_buf_t *out, double f) {
    fb_u32 whole;
    fb_u32 frac;
    double scaled;
    if (f < 0.0) {
        fb_buf_putc(out, '-');
        f = -f;
    }
    if (f >= 4000000000.0) {
        fb_buf_puts(out, "0.0");
        return;
    }
    scaled = f * 1000.0 + 0.5;
    whole = (fb_u32)(scaled / 1000.0);
    frac = (fb_u32)(scaled - (double)whole * 1000.0);
    if (frac >= 1000U) {
        whole += 1U;
        frac -= 1000U;
    }
    fb_buf_put_u32(out, whole);
    fb_buf_putc(out, '.');
    if (frac == 0U) {
        fb_buf_putc(out, '0');
    } else {
        char d[3];
        fb_u32 n = 3U;
        d[0] = (char)('0' + (frac / 100U));
        d[1] = (char)('0' + ((frac / 10U) % 10U));
        d[2] = (char)('0' + (frac % 10U));
        while (n > 1U && d[n - 1U] == '0') {
            n -= 1U;
        }
        fb_buf_putn(out, d, n);
    }
}

static void fmt_val(const fb_kv_val_t *v, fb_buf_t *out, fb_u32 depth) {
    if (!v) {
        fb_buf_puts(out, "null");
        return;
    }
    switch (v->kind) {
        case FB_KV_NULL:
            fb_buf_puts(out, "null");
            break;
        case FB_KV_BOOL:
            fb_buf_puts(out, v->bool_val ? "true" : "false");
            break;
        case FB_KV_INT:
            if (v->int_neg) {
                fb_buf_putc(out, '-');
            }
            if (v->int_is_hex) {
                fb_buf_put_hex_u32(out, v->int_mag, 2U);
            } else {
                fb_buf_put_u32(out, v->int_mag);
            }
            break;
        case FB_KV_FLOAT:
            fmt_f64(out, v->float_val);
            break;
        case FB_KV_STRING:
            if (str_has_newline(v->str_val) && !str_has_triple_quote(v->str_val)) {
                fb_buf_puts(out, "\"\"\"\n");
                fb_buf_put_str(out, v->str_val);
                fb_buf_puts(out, "\"\"\"");
            } else {
                fmt_escaped_str(out, v->str_val);
            }
            break;
        case FB_KV_ASSET_REF:
            fb_buf_put_str(out, v->ref_kind);
            fb_buf_putc(out, ':');
            fmt_escaped_str(out, v->str_val);
            break;
        case FB_KV_VEC2:
            fb_buf_puts(out, "vec2(");
            fmt_f64(out, v->vec[0]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[1]);
            fb_buf_putc(out, ')');
            break;
        case FB_KV_VEC3:
            fb_buf_puts(out, "vec3(");
            fmt_f64(out, v->vec[0]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[1]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[2]);
            fb_buf_putc(out, ')');
            break;
        case FB_KV_COLOR:
            fb_buf_puts(out, "color(");
            fmt_f64(out, v->vec[0]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[1]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[2]);
            fb_buf_puts(out, ", ");
            fmt_f64(out, v->vec[3]);
            fb_buf_putc(out, ')');
            break;
        case FB_KV_ARRAY: {
            const fb_kv_item_t *it;
            if (v->count == 0U) {
                fb_buf_puts(out, "[]");
                break;
            }
            fb_buf_puts(out, "[\n");
            for (it = v->arr_head; it; it = it->next) {
                fmt_indent(out, depth + 1U);
                fmt_val(it->val, out, depth + 1U);
                fb_buf_putc(out, '\n');
            }
            fmt_indent(out, depth);
            fb_buf_putc(out, ']');
            break;
        }
        case FB_KV_OBJECT: {
            const fb_kv_entry_t *e;
            if (v->count == 0U) {
                fb_buf_puts(out, "{}");
                break;
            }
            fb_buf_puts(out, "{\n");
            for (e = v->obj_head; e; e = e->next) {
                fmt_indent(out, depth + 1U);
                fb_buf_put_str(out, e->key);
                fb_buf_puts(out, " = ");
                fmt_val(e->val, out, depth + 1U);
                fb_buf_putc(out, '\n');
            }
            fmt_indent(out, depth);
            fb_buf_putc(out, '}');
            break;
        }
    }
}

int fb_kv3_format(const fb_kv_val_t *val, fb_buf_t *out) {
    fmt_val(val, out, 0U);
    fb_buf_putc(out, '\n');
    return out->overflow ? 0 : 1;
}

int fb_kv3_measure(const char *src, fb_u32 len, void *mem, fb_u32 capacity) {
    fb_arena_t ar;
    fb_kv_err_t err;
    fb_arena_init(&ar, mem, capacity);
    if (!fb_kv3_parse(src, len, &ar, &err))
        return ar.overflow ? -1 : -2;
    return (int)ar.used;
}
