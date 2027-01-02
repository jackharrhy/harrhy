#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <wasmtime.h>

#ifdef _WIN32
#define API __declspec(dllexport)
#else
#define API __attribute__((visibility("default")))
#endif

typedef int32_t (*Sys)(void *, uint8_t *, size_t, const uint32_t *);
typedef struct {
    wasmtime_store_t *store;
    wasmtime_context_t *ctx;
    wasmtime_instance_t instance;
    wasmtime_memory_t memory;
    uint64_t budget;
    Sys call;
    void *data;
} Guest;

static int ok(wasmtime_error_t *error) {
    if (!error) return 1;
    wasmtime_error_delete(error);
    return 0;
}

API wasm_engine_t *cj_wt_engine(void) {
    wasm_config_t *cfg = wasm_config_new();
    if (!cfg) return NULL;
    wasmtime_config_consume_fuel_set(cfg, true);
    wasmtime_config_epoch_interruption_set(cfg, true);
#ifdef WASMTIME_FEATURE_THREADS
    wasmtime_config_wasm_threads_set(cfg, false);
#endif
    return wasm_engine_new_with_config(cfg);
}
API void cj_wt_interrupt(wasm_engine_t *engine) { wasmtime_engine_increment_epoch(engine); }
API void cj_wt_destroy(wasm_engine_t *engine) { wasm_engine_delete(engine); }
API void cj_wt_drop(wasmtime_module_t *m) { wasmtime_module_delete(m); }

API wasmtime_module_t *cj_wt_compile(wasm_engine_t *engine, const uint8_t *bytes, size_t n) {
    wasmtime_module_t *m = NULL;
    if (!ok(wasmtime_module_new(engine, bytes, n, &m))) return NULL;
    return m;
}

API int cj_wt_budget(Guest *g, uint64_t fuel) {
    g->budget = fuel;
    wasmtime_context_set_epoch_deadline(g->ctx, 1);
    return ok(wasmtime_context_set_fuel(g->ctx, fuel));
}
API uint64_t cj_wt_used(Guest *g) {
    uint64_t left;
    return ok(wasmtime_context_get_fuel(g->ctx, &left)) ? g->budget - left : UINT64_MAX;
}
API uint8_t *cj_wt_view(Guest *g, size_t *size) {
    *size = wasmtime_memory_data_size(g->ctx, &g->memory);
    return wasmtime_memory_data(g->ctx, &g->memory);
}
API int cj_wt_grow(Guest *g, uint32_t pages) {
    uint64_t old;
    return ok(wasmtime_memory_grow(g->ctx, &g->memory, pages, &old));
}
API void cj_wt_close(Guest *g) {
    if (g->store) wasmtime_store_delete(g->store);
    free(g);
}

static wasm_trap_t *dispatch(void *env, wasmtime_caller_t *caller,
        const wasmtime_val_t *args, size_t argc, wasmtime_val_t *out, size_t nout) {
    Guest *g = env;
    wasmtime_extern_t exp;
    // A start function may call the import before instance_new returns.
    if (argc != 6 || nout != 1 || !wasmtime_caller_export_get(caller, "memory", 6, &exp))
        return wasmtime_trap_new("bad syscall", 11);
    if (exp.kind != WASMTIME_EXTERN_MEMORY) {
        wasmtime_extern_delete(&exp);
        return wasmtime_trap_new("bad memory", 10);
    }
    wasmtime_context_t *ctx = wasmtime_caller_context(caller);
    uint8_t *mem = wasmtime_memory_data(ctx, &exp.of.memory);
    size_t size = wasmtime_memory_data_size(ctx, &exp.of.memory);
    uint32_t a[6];
    for (size_t i = 0; i < 6; i++) a[i] = args[i].of.i32;
    out[0].kind = WASMTIME_I32;
    out[0].of.i32 = g->call(g->data, mem, size, a);
    wasmtime_extern_delete(&exp);
    return NULL;
}

static int matches(const wasm_name_t *name, const char *key) {
    return name->size == strlen(key) && !memcmp(name->data, key, name->size);
}

API Guest *cj_wt_open(wasm_engine_t *engine, wasmtime_module_t *module,
        uint32_t pages, uint64_t fuel, Sys call, void *data) {
    Guest *g = calloc(1, sizeof(*g));
    if (!g) return NULL;
    g->store = wasmtime_store_new(engine, NULL, NULL);
    if (!g->store) goto fail;
    wasmtime_store_limiter(g->store, (int64_t)pages * 65536, -1, 1, -1, 1);
    g->ctx = wasmtime_store_context(g->store);
    if (!cj_wt_budget(g, fuel)) goto fail;
    g->data = data;
    g->call = call;
    wasm_importtype_vec_t imports;
    wasmtime_module_imports(module, &imports);
    size_t n = imports.size;
    int allowed = !n || (n == 1 && call &&
        matches(wasm_importtype_module(imports.data[0]), "env") &&
        matches(wasm_importtype_name(imports.data[0]), "fe_sys"));
    wasm_importtype_vec_delete(&imports);
    if (!allowed) goto fail;
    wasmtime_extern_t imp = {.kind = WASMTIME_EXTERN_FUNC};
    if (n) {
        wasm_valtype_vec_t params, results;
        wasm_valtype_vec_new_uninitialized(&params, 6);
        for (int j = 0; j < 6; j++) params.data[j] = wasm_valtype_new_i32();
        wasm_valtype_vec_new_uninitialized(&results, 1);
        results.data[0] = wasm_valtype_new_i32();
        wasm_functype_t *type = wasm_functype_new(&params, &results);
        wasmtime_func_new(g->ctx, type, dispatch, g, NULL, &imp.of.func);
        wasm_functype_delete(type);
    }
    wasm_trap_t *trap = NULL;
    if (!ok(wasmtime_instance_new(g->ctx, module, &imp, n, &g->instance, &trap))) goto fail;
    if (trap) { wasm_trap_delete(trap); goto fail; }
    wasmtime_extern_t mem;
    if (!wasmtime_instance_export_get(g->ctx, &g->instance, "memory", 6, &mem)) goto fail;
    if (mem.kind != WASMTIME_EXTERN_MEMORY) { wasmtime_extern_delete(&mem); goto fail; }
    g->memory = mem.of.memory;
    wasmtime_extern_delete(&mem);
    return g;
fail:
    cj_wt_close(g);
    return NULL;
}

API int cj_wt_has(Guest *g, const char *name, size_t n) {
    wasmtime_extern_t f;
    if (!wasmtime_instance_export_get(g->ctx, &g->instance, name, n, &f)) return 0;
    int found = f.kind == WASMTIME_EXTERN_FUNC;
    wasmtime_extern_delete(&f);
    return found;
}

API uint32_t cj_wt_call(Guest *g, const char *name, size_t len,
        const uint32_t *words, size_t n, uint32_t *out, uint32_t floats) {
    wasmtime_val_t local[8], result;
    wasmtime_extern_t f;
    if (!wasmtime_instance_export_get(g->ctx, &g->instance, name, len, &f)) return 2;
    if (f.kind != WASMTIME_EXTERN_FUNC) { wasmtime_extern_delete(&f); return 2; }
    wasmtime_val_t *args = n <= 8 ? local : calloc(n, sizeof(*args));
    if (!args) { wasmtime_extern_delete(&f); return 2; }
    for (size_t j = 0; j < n; j++) {
        if (j < 32 && (floats & (1u << j))) {
            args[j].kind = WASMTIME_F32;
            memcpy(&args[j].of.f32, words + j, 4);
        } else {
            args[j].kind = WASMTIME_I32;
            args[j].of.i32 = words[j];
        }
    }
    wasm_trap_t *trap = NULL;
    int called = ok(wasmtime_func_call(g->ctx, &f.of.func, args, n, out ? &result : NULL, out ? 1 : 0, &trap));
    wasmtime_extern_delete(&f);
    if (args != local) free(args);
    if (trap) { wasm_trap_delete(trap); return 1; }
    if (!called) return 2;
    if (!out) return 0;
    if (result.kind != WASMTIME_I32) { wasmtime_val_unroot(&result); return 2; }
    *out = result.of.i32;
    return 0;
}
