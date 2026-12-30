// Offline adapter. No file callbacks, external VM images or host function imports.
#include "bto_compile.h"
#include "skd_gen.h"
#include "skd_link.h"
#include "skd_math.h"
#include "skd_verify_bounded_cost.h"
#include "skd_vm_loader.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    SKDContext ctx;
    SKDSystem system;
    SKDReporter reporter;
    SKDRandom random;
    SKDHashSeed entropy;
    SKDIRModule linked;
    SKDBufferStream output;
    char error[2048];
} Program;

static void *allocate(void *data, size_t n, size_t align) {
    (void)data;
    if (align < sizeof(void *)) align = sizeof(void *);
    if (n > SIZE_MAX - align - sizeof(void *)) return NULL;
    unsigned char *raw = malloc(n + align + sizeof(void *));
    if (!raw) return NULL;
    void **p = (void **)SKD_ALIGN((uintptr_t)(raw + sizeof(void *)), align);
    p[-1] = raw;
    return p;
}

static void release(void *data, void *p, size_t n, size_t align) {
    (void)data;
    (void)n;
    (void)align;
    if (p) free(((void **)p)[-1]);
}

static void *resize(void *data, void *p, size_t old, size_t n, size_t align) {
    void *next = allocate(data, n, align);
    if (next && p) {
        memcpy(next, p, old < n ? old : n);
        release(data, p, old, align);
    }
    return next;
}

static SKDBool seed(void *data, void *dst, size_t n) {
    if (n != sizeof(SKDHashSeed)) return false;
    memcpy(dst, data, n);
    return true;
}

static void report(void *data, const SKDDiagnostic *d) {
    Program *p = data;
    size_t i = strlen(p->error);
    SKDString status = skd_status_string(d->status);
#define STR(s) (int)skd_string_length(s), (const char *)skd_slice_data(s)
    snprintf(p->error + i, sizeof p->error - i, "%.*s (%u:%u) %.*s\n",
             STR(status), d->line, d->column, STR(d->message));
#undef STR
}

static SKDString string(const char *s) {
    return skd_string_make((SKDUint8 *)s, strlen(s));
}

static SKDStatus compile(Program *p, const char *name, const char *text, SKDIRModules imports,
                         SKDIRModule *module) {
    BTOParseOptions parse = bto_parse_default_options();
    parse.name = string(name);
    parse.source = string(text);
    parse.imports = imports;
    BTOAST ast;
    SKDStatus status = bto_parse(&parse, &ast, &p->ctx);
    if (!status) {
        BTOCompileOptions options = bto_compile_default_options();
        options.ast = &ast;
        status = bto_compile(&options, module, &p->ctx);
        if (!status) status = skd_ir_verify(module, &p->ctx);
    } else {
        skd_ir_module_init(module, &p->ctx);
    }
    bto_ast_fini(&ast);
    return status;
}

/* Mirrors Profile in src/lib.rs. Only grid has no per-lane early exit in
 * the driver. Grant cooperative operations only to its storage program. */
enum { GENERAL, MATERIAL, STORAGE, HOST_LAYERS, HOST_PASS };

static int grid_program(const SKDIRModule *module) {
    int found = 0;
    for skd_slice_each(SKDIRFunction* const, elem, module->functions) {
        const SKDIRFunction *fn = *elem;
        if (!fn->stage) continue;
        if (found || fn->stage != SKD_IR_STAGE_COMPUTE ||
            !skd_string_equal(fn->symbol.name, SKD_STRING("grid"))) return 0;
        found = 1;
    }
    return found;
}

static SKDStatus link_program(Program *p, const char *std, const char *library,
                              const char *source, int profile) {
    const int material = profile == MATERIAL;
    SKDIRModule modules[3];
    const SKDIRModule *list[] = { modules, modules + 1, modules + 2 };
    SKDLinkOptions link = skd_link_default_options();
    size_t count = 0;
    SKDStatus status = compile(p, "std.bento", std, (SKDIRModules){0}, &modules[count++]);
    if (!status && library) {
        status = compile(p, "library.bento", library, (SKDIRModules){list, count}, &modules[count]);
        count++;
    }
    const SKDType *vec = NULL;
    SKDString allow[] = { SKD_STRING("std") };
    SKDLinkHook hook = { SKD_STRING("shade"), { &vec, 1 }, NULL, SKD_IR_STAGE_ALL, SKD_IR_SCOPE_THREAD };
    SKDLinkContract contract = { SKD_STRING("effect"), { allow, 1 }, { &hook, 1 } };
    const SKDLinkContract *contracts[] = { NULL, &contract, NULL };
    if (!status && material) {
        if (!library || !skd_type_intern_vector(&modules[1].types, &p->ctx,
                skd_type_scalar_of(&SKD_TYPE_F32), 4, &vec)) {
            status = SKD_STATUS_INVALID;
        } else {
            hook.result = vec;
            status = skd_link_check_contract(&modules[1], &contract, &p->ctx);
            link.contracts = contracts;
        }
    }
    if (!status) {
        status = compile(p, "host.bento", source, (SKDIRModules){list, count}, &modules[count]);
        count++;
    }
    if (!status) {
        link.modules = (SKDIRModules){list, count};
        status = skd_link(&link, &p->linked, &p->ctx);
    } else {
        skd_ir_module_init(&p->linked, &p->ctx);
    }
    for (size_t i = count; i; i--) skd_ir_module_fini(&modules[i - 1]);
    if (!status) status = skd_ir_verify(&p->linked, &p->ctx);
    if (!status) status = skd_ir_instantiate(NULL, &p->linked, &p->ctx);
    if (!status) status = skd_ir_verify(&p->linked, &p->ctx);
    // Promote local induction variables to PHIs without inlining or loop inversion.
    SKDOptOptions promote = { SKD_OPT_MEM2REG };
    if (!status) status = skd_opt(&promote, &p->linked, NULL, &p->ctx);
    if (!status) status = skd_ir_verify(&p->linked, &p->ctx);
    SKDCostPolicy policy = material
        ? (SKDCostPolicy){0, 1024, 64, 0, 8192, 0, 0}
        : (SKDCostPolicy){~0u, 4096*1024, 4096*64, 4096*8, 65536, 0, 0};
    // Trusted built-in print sheets visit up to 32 glyphs x 128 curves,
    // each with six packed coordinate fetches and two winding evaluations.
    if (profile == HOST_LAYERS) policy = (SKDCostPolicy){128, 4096*1024, 4096*32, 4096*8, 65536, 0, 0};
    if (!status && profile == HOST_PASS) {
        policy.allow_image_store = 1;
        policy.max_workgroup_bytes = 16384;
    }
    if (!status && profile == STORAGE && grid_program(&p->linked)) policy.max_workgroup_bytes = 16384;
    if (!status) status = skd_verify_bounded_cost(&p->linked, &policy, &p->ctx);
    return status;
}

void fb_close(Program *p) {
    skd_ir_module_fini(&p->linked);
    skd_buffer_stream_fini(&p->output);
    skd_context_fini(&p->ctx);
    free(p);
}

#if defined(__wasm32__)
/* The web compiler owns a fresh instance per link. A compiler exception
 * unwinds into the caller, which discards the whole instance. */
static SKDBool wasm_execute(SKDExcept *env, void (*fn)(void *), void *data) {
    (void)env;
    fn(data);
    return 1;
}
static void wasm_raise(SKDExcept *env) {
    (void)env;
    __builtin_trap();
}
static const SKDExceptHandling wasm_exceptions = { wasm_execute, wasm_raise };
#endif

Program *fb_open(const char *std, const char *library, const char *source, int profile,
                 const uint64_t *entropy, char *error, size_t capacity) {
    static const SKDAllocator allocator = { allocate, resize, release, NULL };
    Program *p = calloc(1, sizeof *p);
    if (!p) return NULL;
    memcpy(&p->entropy, entropy, sizeof p->entropy);
    p->random = (SKDRandom){seed, &p->entropy};
    p->system = (SKDSystem){NULL, &allocator, &p->random, NULL, NULL};
#if defined(__wasm32__)
    p->system.except = &wasm_exceptions;
#endif
    p->reporter = (SKDReporter){report, p};
    if (!skd_context_init(&p->ctx, &p->system, &p->reporter)) {
        free(p);
        return NULL;
    }
    skd_buffer_stream_init(&p->output, &p->ctx, &allocator);
    SKDStatus status = link_program(p, std, library, source, profile);
    if (status) {
        snprintf(error, capacity, "Bento %d: %s", status, p->error);
        fb_close(p);
        return NULL;
    }
    return p;
}

const char *fb_error(Program *p) { return p->error; }

#define OPTIONS (SKD_OPT_ALL & ~SKD_OPT_IFCONV)
uint32_t fb_flags(void) { return OPTIONS; }

// Reflection uses exactly the same module, descriptor sets and storage
// offset as the SPIR-V writer. The caller owns the two destination arrays.
int fb_binding(Program *p, size_t *cursor, char *name, size_t capacity, uint32_t *fields) {
    SKDIRGlobals globals = p->linked.globals;
    while (*cursor < skd_slice_length(globals)) {
        const SKDIRGlobal *g = skd_slice_load(globals, *cursor);
        ++*cursor;
        if (g->storage != SKD_IR_STORAGE_BOUND) continue;
        SKDIRBind kind = (SKDIRBind)g->binding.kind;
        const SKDType *t = g->symbol.type;
        uint64_t slot = skd_ir_bind_slot(skd_ir_bind_counts(&p->linked), g->binding);
        size_t length = skd_string_length(g->symbol.name);
        if (length >= capacity || slot > UINT32_MAX) return -1;
        memcpy(name, skd_slice_data(g->symbol.name), length);
        name[length] = 0;
        fields[0] = skd_ir_bind_row(kind)->set;
        fields[1] = (uint32_t)slot;
        fields[2] = kind == SKD_IR_BIND_CONSTANT ? t->size : 0;
        fields[3] = kind == SKD_IR_BIND_STORAGE ? (t->kind == SKD_TYPE_KIND_ARRAY
            ? (uint32_t)skd_layout_stride(t) : t->size) : 0;
        fields[4] = g->binding.number;
        return 1;
    }
    return 0;
}

int fb_emit(Program *p, const char *entry, const char *target, const uint8_t **bytes, size_t *size) {
    p->error[0] = 0;
    SKDIRModule clone;
    skd_ir_module_init(&clone, &p->ctx);
    SKDStatus status = skd_ir_module_clone(&clone, &p->linked, &p->ctx);
    SKDGenOptions gen = skd_gen_default_options();
    gen.entry = string(entry);
    if (!strcmp(target,"cart_surface")) {
        gen.target = SKD_STRING("wgsl");
        gen.environment = SKD_STRING("cart_surface");
    } else if (!strcmp(target,"fe")) {
        gen.target = SKD_STRING("wgsl");
        gen.environment = SKD_STRING("footbag");
    } else if (!strcmp(target,"host_layers") || !strcmp(target,"host_pass")) {
        gen.target = SKD_STRING("wgsl");
        gen.environment = string(target);
    } else gen.target = string(target);
    gen.opt = OPTIONS;
    /* Recheck the dominating test at lowering, before loop inversion. */
    if (!strcmp(target,"fe") || !strcmp(target,"cart_surface")) gen.opt &= ~SKD_OPT_INVERT;
    /* WGSL has division but cannot return the high and low words of UMULE. */
    if (!strcmp(target, "fe") || !strcmp(target,"host_pass")) gen.opt &= ~SKD_OPT_ALGEBRA;
    /* Global DCE drops non-stage exports from linked modules. A named WGSL
     * library function is itself the root. Emit only its reachable callees. */
    if (!strcmp(target, "wgsl") && strstr(entry, "::")) gen.opt &= ~SKD_OPT_DCE;
    if (!strcmp(target, "spirv")) {
        gen.environment = SKD_STRING("vulkan1.1");
        gen.version = 130;
        gen.spirv_entry_name = SKD_STRING("main");
    } else if (!strcmp(target, "air")) {
        gen.environment = SKD_STRING("macos14");
    }
    skd_buffer_stream_reset(&p->output);
    if (!status) status = skd_gen(&gen, &clone, &p->output.stream, &p->ctx);
    SKDString out;
    if (!status) status = skd_buffer_stream_result(&p->output, &out);
    if (!status) {
        *bytes = skd_slice_data(out);
        *size = skd_string_length(out);
    }
    skd_ir_module_fini(&clone);
    return status;
}

static size_t lanes(const SKDType *t) {
    if (!skd_type_is_lane(t) || !skd_type_is_float(t) || skd_type_scalar_of(t).bits != 32) return 0;
    return skd_type_lanes(t);
}

int fb_eval(Program *p, const char *name, const float *inputs, size_t input_count, float *outputs) {
    p->error[0] = 0;
    for skd_slice_enumerate(id, p->linked.functions) {
        const SKDIRFunction *fn = skd_slice_load(p->linked.functions, id);
        if (!skd_string_equal(fn->symbol.name, string(name)) || !skd_ir_body(fn)
            || fn->stage != SKD_IR_STAGE_NONE) continue;
        const SKDType *type = fn->symbol.type;
        SKDTypes params = skd_type_params(type);
        const SKDType *ret = skd_type_result(type);
        size_t width = lanes(ret);
        if (!width || width > 4 || skd_slice_length(params) > 16) continue;
        SKDUint64 data[16][4], answer[4] = {0};
        SKDConst args[16], result = { ret, { answer, width } };
        size_t at = 0;
        for skd_slice_enumerate(i, params) {
            const SKDType *arg = skd_slice_load(params, i);
            size_t len = lanes(arg);
            if (!len || len > 4 || len > input_count - at) return -1;
            for (size_t j = 0; j < len; j++) data[i][j] = skd_f32_bits(inputs[at++]);
            args[i] = (SKDConst){arg, { data[i], len }};
        }
        if (at != input_count) return -1;
        SKDIRModule clone;
        skd_ir_module_init(&clone, &p->ctx);
        SKDStatus status = skd_ir_module_clone(&clone, &p->linked, &p->ctx);
        SKDVMOptions options = skd_vm_default_options();
        options.checked = true;
        SKDVMLoader loader;
        skd_vm_loader_init(&options, &loader, &p->ctx);
        SKDWords entries = {0};
        if (!status) status = skd_vm_loader_compile(&loader, &clone, (SKDWords){0}, &entries, SKD_LOCATION_NONE);
        if (!status) status = skd_vm_loader_call(&loader, skd_slice_load(entries, id), type,
                                                 args, &result, 1000000, SKD_LOCATION_NONE);
        skd_vm_loader_fini(&loader);
        skd_ir_module_fini(&clone);
        if (status) return -1;
        for (size_t j = 0; j < width; j++) outputs[j] = skd_f32_from_bits((SKDUint32)answer[j]);
        return (int)width;
    }
    return -1;
}
