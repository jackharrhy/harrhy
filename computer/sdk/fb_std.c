/*
 * fb_std.c - Freestanding Dependable C89 `.fstd` Standards Verifier & ABI Codegen
 */
#include "fb_std.h"

static void reg_fail(fb_std_registry_t *reg, const char *a, fb_str_t b, const char *c) {
    fb_buf_t eb;
    if (reg->error[0] != '\0') {
        return;
    }
    fb_buf_init(&eb, reg->error, (fb_u32)sizeof(reg->error));
    if (a) fb_buf_puts(&eb, a);
    if (b.len > 0U) fb_buf_put_str(&eb, b);
    if (c) fb_buf_puts(&eb, c);
}

static int parse_status(fb_str_t s, fb_std_status_t *out) {
    if (fb_str_eq_cstr(s, "draft")) { *out = FB_STD_STATUS_DRAFT; return 1; }
    if (fb_str_eq_cstr(s, "review")) { *out = FB_STD_STATUS_REVIEW; return 1; }
    if (fb_str_eq_cstr(s, "active")) { *out = FB_STD_STATUS_ACTIVE; return 1; }
    if (fb_str_eq_cstr(s, "frozen")) { *out = FB_STD_STATUS_FROZEN; return 1; }
    if (fb_str_eq_cstr(s, "deprecated")) { *out = FB_STD_STATUS_DEPRECATED; return 1; }
    return 0;
}

static int parse_abi_ty(fb_str_t s, fb_abi_ty_t *out) {
    if (fb_str_eq_cstr(s, "u8")) { *out = FB_ABI_TY_U8; return 1; }
    if (fb_str_eq_cstr(s, "u16")) { *out = FB_ABI_TY_U16; return 1; }
    if (fb_str_eq_cstr(s, "u32")) { *out = FB_ABI_TY_U32; return 1; }
    if (fb_str_eq_cstr(s, "usize")) { *out = FB_ABI_TY_USIZE; return 1; }
    return 0;
}

static fb_u8 default_hex_digits(fb_abi_ty_t ty) {
    if (ty == FB_ABI_TY_U8) return 2U;
    if (ty == FB_ABI_TY_U16) return 4U;
    return 8U;
}

static int add_sym(
    fb_std_registry_t *reg,
    fb_u32 doc_idx,
    fb_str_t name,
    fb_abi_ty_t ty,
    fb_u32 value,
    fb_u8 hex,
    fb_str_t doc
) {
    fb_u32 i;
    fb_std_sym_t *s;
    if (name.len == 0U) {
        return 1;
    }
    for (i = 0U; i < reg->sym_count; ++i) {
        if (fb_str_eq(reg->syms[i].name, name)) {
            reg_fail(reg, "duplicate ABI symbol: ", name, "");
            return 0;
        }
    }
    if (reg->sym_count >= FB_STD_MAX_SYMS) {
        reg_fail(reg, "too many ABI symbols (max 512)", fb_str_make("", 0U), "");
        return 0;
    }
    s = &reg->syms[reg->sym_count++];
    s->name = name;
    s->ty = ty;
    s->value = value;
    s->hex = hex;
    s->hex_digits = default_hex_digits(ty);
    s->doc = doc;
    s->doc_idx = doc_idx;
    return 1;
}

static int find_doc_by_id(const fb_std_registry_t *reg, fb_str_t id, fb_u32 *idx_out) {
    fb_u32 i;
    for (i = 0U; i < reg->doc_count; ++i) {
        if (fb_str_eq(reg->docs[i].id, id)) {
            *idx_out = i;
            return 1;
        }
    }
    return 0;
}

static int verify_packets(fb_std_registry_t *reg, fb_u32 doc_idx, const fb_kv_val_t *root) {
    const fb_kv_val_t *pkts = fb_kv3_get(root, "packets");
    const fb_kv_item_t *it;
    if (!pkts) {
        return 1;
    }
    if (pkts->kind != FB_KV_ARRAY) {
        reg_fail(reg, "packets must be an array in ", reg->docs[doc_idx].id, "");
        return 0;
    }
    for (it = pkts->arr_head; it; it = it->next) {
        const fb_kv_val_t *p = it->val;
        const fb_kv_val_t *fields;
        const fb_kv_item_t *fit;
        fb_str_t pid;
        fb_str_t ptitle;
        fb_str_t size_sym;
        fb_u32 wire_bytes = 0U;
        int has_wire_bytes = 0;
        int var_tail = 0;
        fb_u32 cursor = 0U;

        if (!p || p->kind != FB_KV_OBJECT) {
            reg_fail(reg, "packet entry must be an object in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        if (!fb_kv3_as_str(fb_kv3_get(p, "id"), &pid)) {
            reg_fail(reg, "packet missing id in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        ptitle = fb_str_make("", 0U);
        (void)fb_kv3_as_str(fb_kv3_get(p, "title"), &ptitle);
        has_wire_bytes = fb_kv3_as_u32(fb_kv3_get(p, "wire_bytes"), &wire_bytes);
        (void)fb_kv3_as_bool(fb_kv3_get(p, "variable_tail"), &var_tail);

        fields = fb_kv3_get(p, "fields");
        if (!fields || fields->kind != FB_KV_ARRAY || fields->count == 0U) {
            reg_fail(reg, "packet missing fields: ", pid, "");
            return 0;
        }
        for (fit = fields->arr_head; fit; fit = fit->next) {
            const fb_kv_val_t *f = fit->val;
            fb_u32 off = 0U;
            fb_u32 sz = 0U;
            if (!f || f->kind != FB_KV_OBJECT
                || !fb_kv3_as_u32(fb_kv3_get(f, "offset"), &off)
                || !fb_kv3_as_u32(fb_kv3_get(f, "size"), &sz)) {
                reg_fail(reg, "invalid field offset/size in packet: ", pid, "");
                return 0;
            }
            if (off < cursor) {
                reg_fail(reg, "overlapping or non-monotonic field offset in packet: ", pid, "");
                return 0;
            }
            if (sz == 0U && !(var_tail && fit->next == (const fb_kv_item_t *)0)) {
                reg_fail(reg, "zero-size field only allowed on final variable_tail field: ", pid, "");
                return 0;
            }
            cursor = off + sz;
        }
        if (has_wire_bytes && !var_tail && cursor != wire_bytes) {
            reg_fail(reg, "packet field byte sum does not match wire_bytes: ", pid, "");
            return 0;
        }
        if (fb_kv3_as_str(fb_kv3_get(p, "abi_size_symbol"), &size_sym)) {
            if (!has_wire_bytes) {
                reg_fail(reg, "abi_size_symbol requires wire_bytes on packet: ", pid, "");
                return 0;
            }
            if (!add_sym(reg, doc_idx, size_sym, FB_ABI_TY_USIZE, wire_bytes, 0U, ptitle)) {
                return 0;
            }
        }
    }
    return 1;
}

static int load_doc_tables(fb_std_registry_t *reg, fb_u32 doc_idx) {
    const fb_kv_val_t *root = reg->docs[doc_idx].root;
    const fb_kv_val_t *arr;
    const fb_kv_item_t *it;

    /* 1. Constants */
    arr = fb_kv3_get(root, "constants");
    if (arr) {
        if (arr->kind != FB_KV_ARRAY) {
            reg_fail(reg, "constants must be an array in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        for (it = arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *c = it->val;
            fb_str_t name;
            fb_str_t ty_s;
            fb_str_t doc_s;
            fb_abi_ty_t ty = FB_ABI_TY_U32;
            fb_u32 val = 0U;
            int hex_b = 0;
            if (!c || c->kind != FB_KV_OBJECT
                || !fb_kv3_as_str(fb_kv3_get(c, "name"), &name)
                || !fb_kv3_as_str(fb_kv3_get(c, "ty"), &ty_s)
                || !parse_abi_ty(ty_s, &ty)
                || !fb_kv3_as_u32(fb_kv3_get(c, "value"), &val)) {
                reg_fail(reg, "invalid constant entry in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            if (!fb_kv3_as_bool(fb_kv3_get(c, "hex"), &hex_b)) {
                const fb_kv_val_t *vv = fb_kv3_get(c, "value");
                hex_b = (vv && vv->kind == FB_KV_INT && vv->int_is_hex) ? 1 : 0;
            }
            doc_s = fb_str_make("", 0U);
            (void)fb_kv3_as_str(fb_kv3_get(c, "doc"), &doc_s);
            if (!add_sym(reg, doc_idx, name, ty, val, (fb_u8)(hex_b ? 1U : 0U), doc_s)) {
                return 0;
            }
        }
    }

    /* 2. Scoped Opcodes */
    arr = fb_kv3_get(root, "opcodes");
    if (arr) {
        if (arr->kind != FB_KV_ARRAY) {
            reg_fail(reg, "opcodes must be an array in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        for (it = arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *o = it->val;
            fb_str_t ns;
            fb_str_t name;
            fb_str_t sym;
            fb_str_t doc_s;
            fb_u32 code = 0U;
            fb_std_opcode_t *op;
            if (!o || o->kind != FB_KV_OBJECT
                || !fb_kv3_as_str(fb_kv3_get(o, "namespace"), &ns)
                || !fb_kv3_as_u32(fb_kv3_get(o, "code"), &code)
                || code > 255U
                || !fb_kv3_as_str(fb_kv3_get(o, "name"), &name)
                || !fb_kv3_as_str(fb_kv3_get(o, "doc"), &doc_s)) {
                reg_fail(reg, "invalid opcode entry in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            sym = fb_str_make("", 0U);
            (void)fb_kv3_as_str(fb_kv3_get(o, "abi_symbol"), &sym);
            if (reg->opcode_count >= FB_STD_MAX_OPCODES) {
                reg_fail(reg, "too many opcodes (max 256)", fb_str_make("", 0U), "");
                return 0;
            }
            op = &reg->opcodes[reg->opcode_count++];
            op->ns = ns;
            op->code = code;
            op->name = name;
            op->abi_symbol = sym;
            op->doc = doc_s;
            op->doc_idx = doc_idx;
            if (sym.len > 0U) {
                if (!add_sym(reg, doc_idx, sym, FB_ABI_TY_U8, code, 1U, doc_s)) {
                    return 0;
                }
            }
        }
    }

    /* 3. Directional GPIO Pins */
    arr = fb_kv3_get(root, "pins");
    if (arr) {
        if (arr->kind != FB_KV_ARRAY) {
            reg_fail(reg, "pins must be an array in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        for (it = arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *p = it->val;
            fb_str_t cc;
            fb_str_t dir_s;
            fb_str_t name;
            fb_str_t sym;
            fb_str_t repr_s;
            fb_str_t doc_s;
            fb_u32 bit = 0U;
            fb_u8 dir = 0U;
            fb_u8 is_mask = 0U;
            fb_std_pin_t *pn;
            if (!p || p->kind != FB_KV_OBJECT
                || !fb_kv3_as_str(fb_kv3_get(p, "chip_class"), &cc)
                || !fb_kv3_as_u32(fb_kv3_get(p, "bit"), &bit)
                || bit > 31U
                || !fb_kv3_as_str(fb_kv3_get(p, "dir"), &dir_s)
                || !fb_kv3_as_str(fb_kv3_get(p, "name"), &name)
                || !fb_kv3_as_str(fb_kv3_get(p, "doc"), &doc_s)) {
                reg_fail(reg, "invalid pin entry in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            if (fb_str_eq_cstr(dir_s, "in")) dir = 0U;
            else if (fb_str_eq_cstr(dir_s, "out")) dir = 1U;
            else if (fb_str_eq_cstr(dir_s, "bidir")) dir = 2U;
            else {
                reg_fail(reg, "invalid pin dir in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            if (fb_kv3_as_str(fb_kv3_get(p, "abi_repr"), &repr_s)) {
                if (fb_str_eq_cstr(repr_s, "mask")) is_mask = 1U;
                else if (fb_str_eq_cstr(repr_s, "index")) is_mask = 0U;
                else {
                    reg_fail(reg, "invalid pin abi_repr in ", reg->docs[doc_idx].id, "");
                    return 0;
                }
            }
            sym = fb_str_make("", 0U);
            (void)fb_kv3_as_str(fb_kv3_get(p, "abi_symbol"), &sym);
            if (reg->pin_count >= FB_STD_MAX_PINS) {
                reg_fail(reg, "too many pins (max 128)", fb_str_make("", 0U), "");
                return 0;
            }
            pn = &reg->pins[reg->pin_count++];
            pn->chip_class = cc;
            pn->bit = bit;
            pn->dir = dir;
            pn->is_mask = is_mask;
            pn->name = name;
            pn->abi_symbol = sym;
            pn->doc = doc_s;
            pn->doc_idx = doc_idx;
            if (sym.len > 0U) {
                fb_u32 sym_val = is_mask ? (1U << bit) : bit;
                if (!add_sym(reg, doc_idx, sym, FB_ABI_TY_U32, sym_val, is_mask, doc_s)) {
                    return 0;
                }
            }
        }
    }

    /* 4. FLINK Ports */
    arr = fb_kv3_get(root, "ports");
    if (arr) {
        if (arr->kind != FB_KV_ARRAY) {
            reg_fail(reg, "ports must be an array in ", reg->docs[doc_idx].id, "");
            return 0;
        }
        for (it = arr->arr_head; it; it = it->next) {
            const fb_kv_val_t *pt = it->val;
            fb_str_t cc;
            fb_str_t alloc_s;
            fb_str_t name;
            fb_str_t sym;
            fb_str_t doc_s;
            fb_u32 port_num = 0U;
            fb_u8 is_fixed = 0U;
            fb_std_port_t *pr;
            if (!pt || pt->kind != FB_KV_OBJECT
                || !fb_kv3_as_str(fb_kv3_get(pt, "chip_class"), &cc)
                || !fb_kv3_as_u32(fb_kv3_get(pt, "port"), &port_num)
                || port_num > 15U
                || !fb_kv3_as_str(fb_kv3_get(pt, "alloc"), &alloc_s)
                || !fb_kv3_as_str(fb_kv3_get(pt, "name"), &name)
                || !fb_kv3_as_str(fb_kv3_get(pt, "doc"), &doc_s)) {
                reg_fail(reg, "invalid port entry in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            if (fb_str_eq_cstr(alloc_s, "fixed")) is_fixed = 1U;
            else if (fb_str_eq_cstr(alloc_s, "dynamic")) is_fixed = 0U;
            else {
                reg_fail(reg, "invalid port alloc in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            /* Enforce dynamic 0xFE IDENT discovery law on fb_w32 ports 0..6 and 8..15 */
            if (is_fixed && fb_str_eq_cstr(cc, "fb_w32") && port_num != 7U) {
                reg_fail(reg, "dynamic IDENT violation: fixed fb_w32 port != 7 in ", reg->docs[doc_idx].id, "");
                return 0;
            }
            sym = fb_str_make("", 0U);
            (void)fb_kv3_as_str(fb_kv3_get(pt, "abi_symbol"), &sym);
            if (reg->port_count >= FB_STD_MAX_PORTS) {
                reg_fail(reg, "too many ports (max 64)", fb_str_make("", 0U), "");
                return 0;
            }
            pr = &reg->ports[reg->port_count++];
            pr->chip_class = cc;
            pr->port = port_num;
            pr->is_fixed = is_fixed;
            pr->name = name;
            pr->abi_symbol = sym;
            pr->doc = doc_s;
            pr->doc_idx = doc_idx;
            if (sym.len > 0U) {
                if (!add_sym(reg, doc_idx, sym, FB_ABI_TY_U16, port_num, 0U, doc_s)) {
                    return 0;
                }
            }
        }
    }

    /* 5. Packets */
    if (!verify_packets(reg, doc_idx, root)) {
        return 0;
    }

    return 1;
}

int fb_std_load_and_verify(
    const fb_std_input_t *inputs,
    fb_u32 input_count,
    fb_arena_t *arena,
    fb_std_registry_t *reg
) {
    fb_u32 i;
    fb_u32 j;

    fb_mem_zero(reg, (fb_u32)sizeof(fb_std_registry_t));
    if (input_count > FB_STD_MAX_DOCS) {
        reg_fail(reg, "too many .fstd documents (max 64)", fb_str_make("", 0U), "");
        return 0;
    }

    /* Pass 1: Parse every .fstd document and extract core metadata */
    for (i = 0U; i < input_count; ++i) {
        fb_kv_err_t perr;
        fb_kv_val_t *root = fb_kv3_parse(inputs[i].src, inputs[i].src_len, arena, &perr);
        fb_std_doc_t *doc;
        fb_str_t status_s;
        const fb_kv_val_t *deps;
        const fb_kv_val_t *exps;
        const fb_kv_item_t *it;

        if (!root) {
            reg_fail(reg, "KV3 parse error in ", fb_str_from_cstr(inputs[i].path), ": ");
            {
                fb_buf_t eb;
                fb_buf_init(&eb, reg->error, (fb_u32)sizeof(reg->error));
                fb_buf_puts(&eb, inputs[i].path ? inputs[i].path : "<input>");
                fb_buf_putc(&eb, ':');
                fb_buf_put_u32(&eb, perr.line);
                fb_buf_putc(&eb, ':');
                fb_buf_put_u32(&eb, perr.col);
                fb_buf_puts(&eb, ": ");
                fb_buf_puts(&eb, perr.message);
            }
            return 0;
        }
        doc = &reg->docs[reg->doc_count];
        doc->path = fb_str_from_cstr(inputs[i].path);
        doc->root = root;

        if (!fb_kv3_as_str(fb_kv3_get(root, "id"), &doc->id)
            || !fb_kv3_as_str(fb_kv3_get(root, "code"), &doc->code)
            || !fb_kv3_as_str(fb_kv3_get(root, "title"), &doc->title)
            || !fb_kv3_as_u32(fb_kv3_get(root, "layer"), &doc->layer)
            || doc->layer > 7U
            || !fb_kv3_as_str(fb_kv3_get(root, "status"), &status_s)
            || !parse_status(status_s, &doc->status)
            || !fb_kv3_as_u32(fb_kv3_get(root, "revision"), &doc->revision)
            || doc->revision == 0U) {
            reg_fail(reg, "missing or invalid required standard header fields in ", doc->path, "");
            return 0;
        }

        doc->c_header = fb_str_make("", 0U);
        (void)fb_kv3_as_str(fb_kv3_get(root, "c_header"), &doc->c_header);

        /* Unique document ID */
        for (j = 0U; j < reg->doc_count; ++j) {
            if (fb_str_eq(reg->docs[j].id, doc->id)) {
                reg_fail(reg, "duplicate standard id: ", doc->id, "");
                return 0;
            }
        }

        deps = fb_kv3_get(root, "depends_on");
        if (deps) {
            if (deps->kind != FB_KV_ARRAY) {
                reg_fail(reg, "depends_on must be an array in ", doc->id, "");
                return 0;
            }
            for (it = deps->arr_head; it; it = it->next) {
                fb_str_t dref;
                if (!fb_kv3_as_str(it->val, &dref) || doc->dep_count >= FB_STD_MAX_DEPS) {
                    reg_fail(reg, "invalid depends_on entry in ", doc->id, "");
                    return 0;
                }
                doc->deps[doc->dep_count++] = dref;
            }
        }

        exps = fb_kv3_get(root, "exports_required");
        if (exps) {
            if (exps->kind != FB_KV_ARRAY) {
                reg_fail(reg, "exports_required must be an array in ", doc->id, "");
                return 0;
            }
            for (it = exps->arr_head; it; it = it->next) {
                fb_str_t ename;
                if (!fb_kv3_as_str(it->val, &ename) || doc->export_count >= FB_STD_MAX_EXPORTS) {
                    reg_fail(reg, "invalid exports_required entry in ", doc->id, "");
                    return 0;
                }
                doc->exports[doc->export_count++] = ename;
            }
        }

        reg->doc_count += 1U;
    }

    /* Pass 2: Strict Layer DAG + Status Monotonicity */
    for (i = 0U; i < reg->doc_count; ++i) {
        const fb_std_doc_t *doc = &reg->docs[i];
        fb_u32 d;
        for (d = 0U; d < doc->dep_count; ++d) {
            fb_u32 dep_idx = 0U;
            const fb_std_doc_t *dep;
            if (!find_doc_by_id(reg, doc->deps[d], &dep_idx)) {
                reg_fail(reg, "unresolved depends_on target: ", doc->deps[d], "");
                return 0;
            }
            dep = &reg->docs[dep_idx];
            if (dep->layer >= doc->layer) {
                reg_fail(reg, "layer DAG violation (dep.layer must be < self.layer) in ", doc->id, "");
                return 0;
            }
            if ((doc->status == FB_STD_STATUS_ACTIVE || doc->status == FB_STD_STATUS_FROZEN)
                && (dep->status == FB_STD_STATUS_DRAFT || dep->status == FB_STD_STATUS_DEPRECATED)) {
                reg_fail(reg, "status monotonicity violation (active/frozen depends on draft/deprecated) in ", doc->id, "");
                return 0;
            }
        }
    }

    /* Pass 3: Load constants, opcodes, pins, ports, packets */
    for (i = 0U; i < reg->doc_count; ++i) {
        if (!load_doc_tables(reg, i)) {
            return 0;
        }
    }

    /* Pass 4: Scoped opcode collision & global disjointness */
    for (i = 0U; i < reg->opcode_count; ++i) {
        for (j = i + 1U; j < reg->opcode_count; ++j) {
            const fb_std_opcode_t *a = &reg->opcodes[i];
            const fb_std_opcode_t *b = &reg->opcodes[j];
            if (a->code != b->code) {
                continue;
            }
            if (fb_str_eq(a->ns, b->ns)
                || fb_str_eq_cstr(a->ns, "global")
                || fb_str_eq_cstr(b->ns, "global")) {
                reg_fail(reg, "opcode collision: ", a->name, " conflicts with another opcode in same/global namespace");
                return 0;
            }
        }
    }

    /* Pass 5: Directional GPIO pin collision */
    for (i = 0U; i < reg->pin_count; ++i) {
        for (j = i + 1U; j < reg->pin_count; ++j) {
            const fb_std_pin_t *a = &reg->pins[i];
            const fb_std_pin_t *b = &reg->pins[j];
            if (a->bit != b->bit || !fb_str_eq(a->chip_class, b->chip_class)) {
                continue;
            }
            if (a->dir == b->dir || a->dir == 2U || b->dir == 2U) {
                reg_fail(reg, "GPIO pin collision: ", a->name, " conflicts with another pin on same chip_class/dir");
                return 0;
            }
        }
    }

    /* Pass 6: Fixed port collision */
    for (i = 0U; i < reg->port_count; ++i) {
        for (j = i + 1U; j < reg->port_count; ++j) {
            const fb_std_port_t *a = &reg->ports[i];
            const fb_std_port_t *b = &reg->ports[j];
            if (a->is_fixed && b->is_fixed
                && a->port == b->port
                && fb_str_eq(a->chip_class, b->chip_class)) {
                reg_fail(reg, "fixed FLINK port collision: ", a->name, "");
                return 0;
            }
        }
    }

    return 1;
}

int fb_std_doc_emits_abi(const fb_std_registry_t *reg, fb_u32 doc_idx) {
    const fb_std_doc_t *doc;
    if (doc_idx >= reg->doc_count) {
        return 0;
    }
    doc = &reg->docs[doc_idx];
    if (doc->c_header.len == 0U) {
        return 0;
    }
    if (doc->status == FB_STD_STATUS_DRAFT || doc->status == FB_STD_STATUS_DEPRECATED) {
        return 0;
    }
    return 1;
}

static void emit_guard_ident(fb_str_t c_header, fb_buf_t *out) {
    fb_u32 i = 0U;
    fb_buf_puts(out, "FB_GEN_");
    if (c_header.len > 4U
        && c_header.ptr[0] == 'g' && c_header.ptr[1] == 'e'
        && c_header.ptr[2] == 'n' && c_header.ptr[3] == '/') {
        i = 4U;
    }
    for (; i < c_header.len; ++i) {
        char c = c_header.ptr[i];
        if (c >= 'a' && c <= 'z') {
            fb_buf_putc(out, (char)(c - 'a' + 'A'));
        } else if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
            fb_buf_putc(out, c);
        } else {
            fb_buf_putc(out, '_');
        }
    }
}

int fb_std_emit_c89_header(const fb_std_registry_t *reg, fb_u32 doc_idx, fb_buf_t *out) {
    const fb_std_doc_t *doc;
    fb_u32 i;
    if (doc_idx >= reg->doc_count) {
        return 0;
    }
    doc = &reg->docs[doc_idx];

    fb_buf_puts(out, "/*\n * @generated by `footbag spec sync` from ");
    fb_buf_put_str(out, doc->id);
    fb_buf_puts(out, " (Layer ");
    fb_buf_put_u32(out, doc->layer);
    fb_buf_puts(out, ")\n * ");
    fb_buf_put_str(out, doc->title);
    fb_buf_puts(out, "\n * DO NOT EDIT BY HAND: edit data/standards/<std>.fstd and run `footbag spec sync`.\n */\n");

    fb_buf_puts(out, "#ifndef ");
    emit_guard_ident(doc->c_header, out);
    fb_buf_puts(out, "\n#define ");
    emit_guard_ident(doc->c_header, out);
    fb_buf_puts(out, "\n\n");

    for (i = 0U; i < reg->sym_count; ++i) {
        const fb_std_sym_t *s = &reg->syms[i];
        fb_u32 pad;
        if (s->doc_idx != doc_idx) {
            continue;
        }
        fb_buf_puts(out, "#define ");
        fb_buf_put_str(out, s->name);
        pad = (s->name.len < 24U) ? (24U - s->name.len) : 1U;
        while (pad > 0U) {
            fb_buf_putc(out, ' ');
            pad -= 1U;
        }
        if (s->hex) {
            fb_buf_put_hex_u32(out, s->value, (fb_u32)s->hex_digits);
        } else {
            fb_buf_put_u32(out, s->value);
        }
        fb_buf_puts(out, "U\n");
    }

    fb_buf_puts(out, "\n#endif /* ");
    emit_guard_ident(doc->c_header, out);
    fb_buf_puts(out, " */\n");
    return out->overflow ? 0 : 1;
}

static const char *rust_ty_name(fb_abi_ty_t ty) {
    switch (ty) {
        case FB_ABI_TY_U8: return "u8";
        case FB_ABI_TY_U16: return "u16";
        case FB_ABI_TY_USIZE: return "usize";
        case FB_ABI_TY_U32:
        default: return "u32";
    }
}

int fb_std_emit_rust_abi(const fb_std_registry_t *reg, fb_buf_t *out) {
    fb_u32 i;
    fb_u32 d;
    fb_u32 e;
    int any_exports = 0;

    fb_buf_puts(out, "// @generated by `footbag spec sync` directly from data/standards/*.fstd.\n");
    fb_buf_puts(out, "// DO NOT EDIT BY HAND: edit data/standards/*.fstd and run `footbag spec sync`.\n");
    fb_buf_puts(out, "#![allow(dead_code)]\n\n");

    for (d = 0U; d < reg->doc_count; ++d) {
        if (!fb_std_doc_emits_abi(reg, d)) {
            continue;
        }
        fb_buf_puts(out, "// --- ");
        fb_buf_put_str(out, reg->docs[d].id);
        fb_buf_puts(out, " (Layer ");
        fb_buf_put_u32(out, reg->docs[d].layer);
        fb_buf_puts(out, "): ");
        fb_buf_put_str(out, reg->docs[d].title);
        fb_buf_puts(out, " ---\n");
        for (i = 0U; i < reg->sym_count; ++i) {
            const fb_std_sym_t *s = &reg->syms[i];
            if (s->doc_idx != d) {
                continue;
            }
            fb_buf_puts(out, "pub const ");
            fb_buf_put_str(out, s->name);
            fb_buf_puts(out, ": ");
            fb_buf_puts(out, rust_ty_name(s->ty));
            fb_buf_puts(out, " = ");
            if (s->hex) {
                fb_buf_put_hex_u32(out, s->value, (fb_u32)s->hex_digits);
            } else {
                fb_buf_put_u32(out, s->value);
            }
            fb_buf_puts(out, ";\n");
        }
        fb_buf_putc(out, '\n');
    }

    for (d = 0U; d < reg->doc_count; ++d) {
        if (fb_std_doc_emits_abi(reg, d) && reg->docs[d].export_count > 0U) {
            any_exports = 1;
            break;
        }
    }
    if (any_exports) {
        fb_buf_puts(out, "pub const FB_WASM_EXPORTS_REQUIRED: &[&str] = &[\n");
        for (d = 0U; d < reg->doc_count; ++d) {
            if (!fb_std_doc_emits_abi(reg, d)) {
                continue;
            }
            for (e = 0U; e < reg->docs[d].export_count; ++e) {
                fb_buf_puts(out, "    \"");
                fb_buf_put_str(out, reg->docs[d].exports[e]);
                fb_buf_puts(out, "\",\n");
            }
        }
        fb_buf_puts(out, "];\n");
    }

    return out->overflow ? 0 : 1;
}

fb_u32 fb_std_registry_sizeof(void) {
    return (fb_u32)sizeof(fb_std_registry_t);
}

int fb_std_check_kv3(
    const char *src,
    fb_u32 src_len,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    char *err_buf,
    fb_u32 err_cap
) {
    fb_arena_t arena;
    fb_kv_err_t err;
    fb_kv_val_t *root;
    fb_arena_init(&arena, arena_mem, arena_cap);
    root = fb_kv3_parse(src, src_len, &arena, &err);
    if (!root) {
        if (err_buf && err_cap > 0U) {
            fb_buf_t eb;
            fb_buf_init(&eb, err_buf, err_cap);
            fb_buf_put_u32(&eb, err.line);
            fb_buf_putc(&eb, ':');
            fb_buf_put_u32(&eb, err.col);
            fb_buf_puts(&eb, ": ");
            fb_buf_puts(&eb, err.message);
        }
        return 0;
    }
    return 1;
}

int fb_std_load_and_verify_raw(
    const fb_std_input_t *inputs,
    fb_u32 input_count,
    fb_u8 *arena_mem,
    fb_u32 arena_cap,
    fb_std_registry_t *reg
) {
    fb_arena_t arena;
    fb_arena_init(&arena, arena_mem, arena_cap);
    return fb_std_load_and_verify(inputs, input_count, &arena, reg);
}

const char *fb_std_error(const fb_std_registry_t *reg) {
    return reg ? reg->error : "null registry";
}

void fb_std_stats(const fb_std_registry_t *reg, fb_u32 out_stats[5]) {
    if (!reg || !out_stats) {
        return;
    }
    out_stats[0] = reg->doc_count;
    out_stats[1] = reg->sym_count;
    out_stats[2] = reg->opcode_count;
    out_stats[3] = reg->pin_count;
    out_stats[4] = reg->port_count;
}

int fb_std_doc_header_path(const fb_std_registry_t *reg, fb_u32 idx, char *out, fb_u32 cap) {
    fb_buf_t b;
    if (!reg || idx >= reg->doc_count || !out || cap == 0U) {
        return 0;
    }
    if (!fb_std_doc_emits_abi(reg, idx)) {
        out[0] = '\0';
        return 0;
    }
    fb_buf_init(&b, out, cap);
    fb_buf_put_str(&b, reg->docs[idx].c_header);
    return b.overflow ? 0 : 1;
}

int fb_std_emit_c89_header_raw(
    const fb_std_registry_t *reg,
    fb_u32 idx,
    char *out,
    fb_u32 cap,
    fb_u32 *out_len
) {
    fb_buf_t b;
    int ok;
    fb_buf_init(&b, out, cap);
    ok = fb_std_emit_c89_header(reg, idx, &b);
    if (out_len) {
        *out_len = b.len;
    }
    return ok;
}

int fb_std_emit_rust_abi_raw(
    const fb_std_registry_t *reg,
    char *out,
    fb_u32 cap,
    fb_u32 *out_len
) {
    fb_buf_t b;
    int ok;
    fb_buf_init(&b, out, cap);
    ok = fb_std_emit_rust_abi(reg, &b);
    if (out_len) {
        *out_len = b.len;
    }
    return ok;
}
