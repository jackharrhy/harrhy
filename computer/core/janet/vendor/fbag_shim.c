/*
 * Footbag Managed Janet Amalgamation Shim (`FbagJanet`).
 *
 * Compiles upstream Janet 1.43.1 with hard compile-time capability lockdown
 * (no host filesystem/OS/net/FFI/dynamic modules/ev/threads), custom per-VM
 * memory limit enforcement, per-VM instruction gas budgeting, and a clean
 * platform-agnostic C ABI (zero bindgen/libclang required).
 */

#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif

/* Hard compile-time OS & capability lockdown */
#define JANET_REDUCED_OS
#define JANET_NO_PROCESSES
#define JANET_NO_NET
#define JANET_NO_EV
#define JANET_NO_THREADS
#define JANET_NO_FFI
#define JANET_NO_FFI_JIT
#define JANET_NO_DYNAMIC_MODULES
#define JANET_NO_FILEWATCH
#define JANET_NO_REALPATH
#define JANET_NO_SYMLINKS
#define JANET_NO_UMASK

/* The shim includes stdlib before Janet. Request rand_s on its first inclusion. */
#if defined(_WIN32) && !defined(_CRT_RAND_S)
#define _CRT_RAND_S
#endif
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Forward declarations for custom per-VM allocator & catchable OOM */
void *fbag_janet_malloc(size_t size);
void *fbag_janet_realloc(void *ptr, size_t size);
void *fbag_janet_calloc(size_t nmemb, size_t size);
void fbag_janet_free(void *ptr);
void fbag_janet_oom(void);

#define janet_malloc(X) fbag_janet_malloc((X))
#define janet_realloc(X, Y) fbag_janet_realloc((X), (Y))
#define janet_calloc(X, Y) fbag_janet_calloc((X), (Y))
#define janet_free(X) fbag_janet_free((X))
#define JANET_OUT_OF_MEMORY fbag_janet_oom()

#include "janet.c"

/* 16-byte aligned allocation header for accurate per-VM memory accounting */
#define FBAG_ALLOC_MAGIC 0x464241474A4E5431ULL

typedef struct {
    size_t size;
    uint64_t magic;
} FbagAllocHeader;

static int fbag_mem_would_exceed(size_t add_bytes) {
    if (janet_vm.fbag_mem_limit == 0) return 0;
    if (janet_vm.signal_buf == NULL) return 0;
    if (add_bytes > janet_vm.fbag_mem_limit) return 1;
    if (janet_vm.fbag_mem_used > janet_vm.fbag_mem_limit - add_bytes) return 1;
    return 0;
}

void fbag_janet_oom(void) {
    if (janet_vm.signal_buf != NULL) {
        /* Lift mem cap during panic string allocation + stack unwind so janet_panic never recurses */
        janet_vm.fbag_mem_limit = 0;
        janet_panic("memory limit exceeded");
    }
    fprintf(stderr, "footbag-janet: fatal out of memory outside VM fiber\n");
    abort();
}

void *fbag_janet_malloc(size_t size) {
    if (fbag_mem_would_exceed(size)) {
        return NULL;
    }
    FbagAllocHeader *hdr = (FbagAllocHeader *)malloc(sizeof(FbagAllocHeader) + size);
    if (!hdr) return NULL;
    hdr->size = size;
    hdr->magic = FBAG_ALLOC_MAGIC;
    janet_vm.fbag_mem_used += size;
    return (void *)(hdr + 1);
}

void *fbag_janet_calloc(size_t nmemb, size_t size) {
    if (nmemb != 0 && size > SIZE_MAX / nmemb) {
        return NULL;
    }
    size_t total = nmemb * size;
    void *ptr = fbag_janet_malloc(total);
    if (ptr) {
        memset(ptr, 0, total);
    }
    return ptr;
}

void *fbag_janet_realloc(void *ptr, size_t new_size) {
    if (!ptr) {
        return fbag_janet_malloc(new_size);
    }
    FbagAllocHeader *old_hdr = ((FbagAllocHeader *)ptr) - 1;
    size_t old_size = (old_hdr->magic == FBAG_ALLOC_MAGIC) ? old_hdr->size : 0;
    if (new_size > old_size) {
        size_t delta = new_size - old_size;
        if (fbag_mem_would_exceed(delta)) {
            return NULL;
        }
    }
    FbagAllocHeader *new_hdr = (FbagAllocHeader *)realloc(old_hdr, sizeof(FbagAllocHeader) + new_size);
    if (!new_hdr) return NULL;
    if (janet_vm.fbag_mem_used >= old_size) {
        janet_vm.fbag_mem_used -= old_size;
    } else {
        janet_vm.fbag_mem_used = 0;
    }
    new_hdr->size = new_size;
    new_hdr->magic = FBAG_ALLOC_MAGIC;
    janet_vm.fbag_mem_used += new_size;
    return (void *)(new_hdr + 1);
}

void fbag_janet_free(void *ptr) {
    if (!ptr) return;
    FbagAllocHeader *hdr = ((FbagAllocHeader *)ptr) - 1;
    if (hdr->magic == FBAG_ALLOC_MAGIC) {
        size_t sz = hdr->size;
        hdr->magic = 0;
        if (janet_vm.fbag_mem_used >= sz) {
            janet_vm.fbag_mem_used -= sz;
        } else {
            janet_vm.fbag_mem_used = 0;
        }
        free(hdr);
    } else {
        free(ptr);
    }
}

/* --- Portable FFI Value Container (zero NaN-boxing layout assumptions in callers) --- */

typedef struct {
    uint64_t raw[2];
} FbagVal;

static FbagVal fbag_box(Janet j) {
    FbagVal out;
    out.raw[0] = 0;
    out.raw[1] = 0;
    memcpy(&out, &j, sizeof(Janet));
    return out;
}

static Janet fbag_unbox(FbagVal v) {
    Janet j;
    memcpy(&j, &v, sizeof(Janet));
    return j;
}

/* Type tags mirrored in src/ffi.rs */
enum {
    FBAG_TYPE_NIL = 0,
    FBAG_TYPE_BOOL = 1,
    FBAG_TYPE_NUMBER = 2,
    FBAG_TYPE_STRING = 3,
    FBAG_TYPE_KEYWORD = 4,
    FBAG_TYPE_SYMBOL = 5,
    FBAG_TYPE_BUFFER = 6,
    FBAG_TYPE_ARRAY = 7,
    FBAG_TYPE_TUPLE = 8,
    FBAG_TYPE_TABLE = 9,
    FBAG_TYPE_STRUCT = 10,
    FBAG_TYPE_OTHER = 11
};

/* --- Per-VM host callback --- */

typedef int32_t (*FbagHost)(
    void *user,
    uint32_t cb_id,
    int32_t argc,
    const FbagVal *argv,
    FbagVal *out_val,
    char *err_buf,
    size_t err_buf_len
);

typedef struct {
    JanetVM vm;
    JanetTable *env;
    void *user;
    FbagHost call;
} FbagVmSlot;

static Janet fbag_c_host_dispatch(int32_t argc, Janet *argv) {
    janet_arity(argc, 1, -1);
    uint32_t cb_id = (uint32_t)janet_getinteger(argv, 0);
    int32_t n = argc - 1;
    FbagVal stack_args[32];
    FbagVal *args = stack_args;
    if (n > 32) {
        args = (FbagVal *)malloc((size_t)n * sizeof(FbagVal));
        if (!args) {
            janet_panic("host dispatch out of memory");
        }
    }
    for (int32_t i = 0; i < n; i++) {
        args[i] = fbag_box(argv[i + 1]);
    }
    FbagVal out = fbag_box(janet_wrap_nil());
    char err_buf[1024];
    err_buf[0] = '\0';
    FbagVmSlot *slot = (FbagVmSlot *)janet_vm.user;
    int32_t rc = slot->call(slot->user, cb_id, n, args, &out, err_buf, sizeof(err_buf));
    if (args != stack_args) {
        free(args);
    }
    if (rc != 0) {
        janet_panicf("%s", err_buf[0] ? err_buf : "host call failed");
    }
    return fbag_unbox(out);
}

/* --- VM Handle & Re-Entrant Context Switching --- */



typedef struct {
    JanetVM saved;
    int valid;
} FbagSavedVm;

static void fbag_copy_err(char *err_buf, size_t err_len, const char *msg) {
    if (!err_buf || err_len == 0) return;
    if (!msg) {
        err_buf[0] = '\0';
        return;
    }
    size_t n = strlen(msg);
    if (n >= err_len) n = err_len - 1;
    memcpy(err_buf, msg, n);
    err_buf[n] = '\0';
}

static void fbag_format_janet_err(Janet val, char *err_buf, size_t err_len) {
    if (!err_buf || err_len == 0) return;
    if (janet_checktype(val, JANET_STRING)) {
        JanetString s = janet_unwrap_string(val);
        int32_t slen = janet_string_length(s);
        size_t n = (size_t)slen;
        if (n >= err_len) n = err_len - 1;
        memcpy(err_buf, s, n);
        err_buf[n] = '\0';
        return;
    }
    JanetBuffer *buf = janet_buffer(64);
    janet_formatb(buf, "%v", val);
    size_t n = (size_t)buf->count;
    if (n >= err_len) n = err_len - 1;
    memcpy(err_buf, buf->data, n);
    err_buf[n] = '\0';
}

/* Create a completely isolated, sandboxed FbagJanet VM instance */
void *fbag_vm_create(size_t mem_limit, void *user, FbagHost call) {
    FbagVmSlot *slot = (FbagVmSlot *)calloc(1, sizeof(FbagVmSlot));
    if (!slot) return NULL;
    slot->user = user;
    slot->call = call;

    JanetVM prev;
    janet_vm_save(&prev);
    memset(&janet_vm, 0, sizeof(JanetVM));
    janet_init();
    janet_vm.user = slot;

    /* Create core env while mem_limit is still 0 so stdlib init never OOMs */
    JanetTable *env = janet_core_env(NULL);
    janet_gcroot(janet_wrap_table(env));

    /* Strip any residual OS/file/module host bindings */
    static const char *const STRIP_SYMS[] = {
        "file/open", "file/close", "file/read", "file/write", "file/flush",
        "file/seek", "file/temp", "file/lines", "file/popen", "file/tell",
        "os/exit", "os/getenv", "os/setenv", "os/environ", "os/cwd", "os/cd",
        "os/dir", "os/stat", "os/lstat", "os/mkdir", "os/rmdir", "os/rm",
        "os/rename", "os/link", "os/symlink", "os/chmod", "os/realpath",
        "os/execute", "os/spawn", "os/proc-wait", "os/proc-kill", "os/proc-close",
        "os/shell", "os/sleep", "os/open", "os/pipe", "os/cryptorand",
        "module/add-paths", "module/find", "module/load", "module/expand-path",
        "require", "import", "import*", "dofile", "slurp", "spit", "getline",
        "native", "ffi/native", "ffi/bind", "ffi/defbind", "ffi/call",
        "ev/go", "ev/spawn", "ev/sleep", "ev/call", "net/connect", "net/listen",
        "asm", "disasm", "unmarshal",
        NULL
    };
    for (int i = 0; STRIP_SYMS[i] != NULL; i++) {
        Janet key = janet_csymbolv(STRIP_SYMS[i]);
        janet_table_remove(env, key);
    }

    /* Register internal host dispatcher */
    if (user && call) janet_def(env, "__fbag-dispatch", janet_wrap_cfunction(fbag_c_host_dispatch), NULL);

    /* Lock down runtime capabilities (keep JANET_SANDBOX_COMPILE so eval/macros work!) */
    uint32_t sandbox_mask = JANET_SANDBOX_ALL & ~(uint32_t)JANET_SANDBOX_COMPILE;
    janet_sandbox(sandbox_mask);

    /* Apply hard memory limit and tighten GC interval relative to limit */
    janet_vm.fbag_mem_limit = mem_limit;
    if (mem_limit > 0) {
        size_t target_gc = mem_limit / 4;
        if (target_gc < 65536) target_gc = 65536;
        if (janet_vm.gc_interval > target_gc) {
            janet_vm.gc_interval = target_gc;
        }
    }

    slot->env = env;
    janet_vm_save(&slot->vm);
    janet_vm_load(&prev);
    return (void *)slot;
}

void fbag_vm_destroy(void *raw_slot) {
    if (!raw_slot) return;
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    JanetVM prev;
    janet_vm_save(&prev);
    janet_vm_load(&slot->vm);
    janet_vm.fbag_mem_limit = 0;
    janet_vm.fbag_gas_enabled = 0;
    janet_deinit();
    janet_vm_load(&prev);
    free(slot);
}

void *fbag_vm_enter(void *raw_slot) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    FbagSavedVm *saved = (FbagSavedVm *)malloc(sizeof(FbagSavedVm));
    if (!saved) return NULL;
    janet_vm_save(&saved->saved);
    saved->valid = 1;
    janet_vm_load(&slot->vm);
    janet_vm.user = slot;
    return (void *)saved;
}

void fbag_vm_leave(void *raw_slot, void *raw_saved) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    FbagSavedVm *saved = (FbagSavedVm *)raw_saved;
    if (slot) {
        janet_vm_save(&slot->vm);
    }
    if (saved) {
        if (saved->valid) {
            janet_vm_load(&saved->saved);
        }
        free(saved);
    }
}

void fbag_vm_set_user(void *raw_slot, void *user) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    if (!slot) return;
    slot->user = user;
    slot->vm.user = slot;
}

void fbag_vm_set_gas(uint64_t gas, uint8_t enabled) {
    janet_vm.fbag_gas_left = gas;
    janet_vm.fbag_gas_enabled = enabled;
}

uint64_t fbag_vm_get_gas(void) {
    return janet_vm.fbag_gas_left;
}

void fbag_vm_set_mem_limit(size_t limit) {
    janet_vm.fbag_mem_limit = limit;
}

size_t fbag_vm_get_mem_used(void) {
    return janet_vm.fbag_mem_used;
}

/* Evaluate UTF-8 Janet source inside the currently entered VM's root env.
 * Returns 0 on success, non-zero on parse/compile/runtime/gas/OOM error. */
int32_t fbag_vm_eval_bytes(
    void *raw_slot,
    const uint8_t *bytes,
    int32_t len,
    const char *source_name,
    FbagVal *out_val,
    char *err_buf,
    size_t err_len
) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    JanetTable *env = slot->env;
    if (out_val) *out_val = fbag_box(janet_wrap_nil());
    if (err_buf && err_len > 0) err_buf[0] = '\0';
    if (!source_name) source_name = "<chunk>";

    JanetTryState tstate;
    JanetSignal tsig = janet_try(&tstate);
    if (tsig != 0) {
        fbag_format_janet_err(tstate.payload, err_buf, err_len);
        janet_restore(&tstate);
        return 3;
    }

    const uint8_t *where = janet_cstring(source_name);
    janet_gcroot(janet_wrap_string(where));

    JanetParser *parser = (JanetParser *)janet_abstract(&janet_parser_type, sizeof(JanetParser));
    janet_parser_init(parser);
    janet_gcroot(janet_wrap_abstract(parser));

    int32_t errcode = 0;
    int done = 0;
    int32_t index = 0;
    Janet ret = janet_wrap_nil();

    while (!done) {
        while (janet_parser_has_more(parser)) {
            Janet form = janet_parser_produce(parser);
            JanetCompileResult cres = janet_compile(form, env, where);
            if (cres.status == JANET_COMPILE_OK) {
                JanetFunction *f = janet_thunk(cres.funcdef);
                JanetFiber *fiber = janet_fiber(f, 64, 0, NULL);
                fiber->env = env;
                JanetSignal status = janet_continue(fiber, janet_wrap_nil(), &ret);
                if (status != JANET_SIGNAL_OK && status != JANET_SIGNAL_EVENT) {
                    fbag_format_janet_err(ret, err_buf, err_len);
                    errcode = 3;
                    done = 1;
                    break;
                }
            } else {
                int32_t line = (int32_t)parser->line;
                int32_t col = (int32_t)parser->column;
                if (cres.error_mapping.line > 0 && cres.error_mapping.column > 0) {
                    line = cres.error_mapping.line;
                    col = cres.error_mapping.column;
                }
                JanetString errstr = janet_formatc(
                    "%s:%d:%d: compile error: %s",
                    source_name, line, col, (const char *)cres.error
                );
                fbag_format_janet_err(janet_wrap_string(errstr), err_buf, err_len);
                errcode = 2;
                done = 1;
                break;
            }
        }
        if (done) break;

        switch (janet_parser_status(parser)) {
            case JANET_PARSE_DEAD:
                done = 1;
                break;
            case JANET_PARSE_ERROR: {
                int32_t line = (int32_t)parser->line;
                int32_t col = (int32_t)parser->column;
                JanetString errstr = janet_formatc(
                    "%s:%d:%d: parse error: %s",
                    source_name, line, col, janet_parser_error(parser)
                );
                fbag_format_janet_err(janet_wrap_string(errstr), err_buf, err_len);
                errcode = 1;
                done = 1;
                break;
            }
            case JANET_PARSE_ROOT:
            case JANET_PARSE_PENDING:
                if (index >= len) {
                    janet_parser_eof(parser);
                } else {
                    janet_parser_consume(parser, bytes[index++]);
                }
                break;
        }
    }

    janet_gcunroot(janet_wrap_abstract(parser));
    janet_gcunroot(janet_wrap_string(where));
    janet_restore(&tstate);

    if (errcode == 0 && out_val) {
        *out_val = fbag_box(ret);
    }
    return errcode;
}

/* Check if a symbol exists and is a callable function in the VM's root env. */
int32_t fbag_vm_has_fn(void *raw_slot, const char *fn_name) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    JanetTable *env = slot->env;
    JanetBinding b = janet_resolve_ext(env, janet_csymbol(fn_name));
    if (b.type == JANET_BINDING_NONE) return 0;
    return janet_checktype(b.value, JANET_FUNCTION) || janet_checktype(b.value, JANET_CFUNCTION);
}

/* Call a named top-level function in the currently entered VM's root env.
 * Returns: 0 = ok, -1 = function not found (no error), >0 = runtime/gas/OOM error. */
int32_t fbag_vm_call_fn(
    void *raw_slot,
    const char *fn_name,
    int32_t argc,
    const FbagVal *argv,
    FbagVal *out_val,
    char *err_buf,
    size_t err_len
) {
    FbagVmSlot *slot = (FbagVmSlot *)raw_slot;
    JanetTable *env = slot->env;
    if (out_val) *out_val = fbag_box(janet_wrap_nil());
    if (err_buf && err_len > 0) err_buf[0] = '\0';

    JanetTryState tstate;
    JanetSignal tsig = janet_try(&tstate);
    if (tsig != 0) {
        fbag_format_janet_err(tstate.payload, err_buf, err_len);
        janet_restore(&tstate);
        return 3;
    }

    JanetBinding b = janet_resolve_ext(env, janet_csymbol(fn_name));
    if (b.type == JANET_BINDING_NONE) {
        janet_restore(&tstate);
        return -1;
    }
    if (!janet_checktype(b.value, JANET_FUNCTION) && !janet_checktype(b.value, JANET_CFUNCTION)) {
        janet_restore(&tstate);
        return -1;
    }

    Janet stack_args[32];
    Janet *jargs = stack_args;
    if (argc > 32) {
        jargs = (Janet *)malloc((size_t)argc * sizeof(Janet));
        if (!jargs) {
            janet_restore(&tstate);
            fbag_copy_err(err_buf, err_len, "out of memory allocating args");
            return 3;
        }
    }
    for (int32_t i = 0; i < argc; i++) {
        jargs[i] = fbag_unbox(argv[i]);
    }

    Janet ret = janet_wrap_nil();
    int32_t rc = 0;
    if (janet_checktype(b.value, JANET_FUNCTION)) {
        JanetFunction *fun = janet_unwrap_function(b.value);
        JanetFiber *fiber = janet_fiber(fun, 64, argc, jargs);
        fiber->env = env;
        JanetSignal status = janet_continue(fiber, janet_wrap_nil(), &ret);
        if (status != JANET_SIGNAL_OK && status != JANET_SIGNAL_EVENT) {
            fbag_format_janet_err(ret, err_buf, err_len);
            rc = 3;
        }
    } else {
        JanetCFunction cfun = janet_unwrap_cfunction(b.value);
        ret = cfun(argc, jargs);
    }

    if (jargs != stack_args) {
        free(jargs);
    }
    janet_restore(&tstate);

    if (rc == 0 && out_val) {
        *out_val = fbag_box(ret);
    }
    return rc;
}

/* --- Value Constructors & Inspectors (called while VM is entered!) --- */

FbagVal fbag_val_nil(void) { return fbag_box(janet_wrap_nil()); }
FbagVal fbag_val_bool(int32_t b) { return fbag_box(janet_wrap_boolean(b != 0)); }
FbagVal fbag_val_number(double n) { return fbag_box(janet_wrap_number(n)); }

FbagVal fbag_val_string(const uint8_t *ptr, int32_t len) {
    return fbag_box(janet_stringv(ptr, len));
}

FbagVal fbag_val_keyword(const uint8_t *ptr, int32_t len) {
    return fbag_box(janet_keywordv(ptr, len));
}

FbagVal fbag_val_buffer(const uint8_t *ptr, int32_t len) {
    JanetBuffer *b = janet_buffer(len);
    if (len > 0 && ptr) {
        janet_buffer_push_bytes(b, ptr, len);
    }
    return fbag_box(janet_wrap_buffer(b));
}

FbagVal fbag_val_array_new(int32_t cap) {
    return fbag_box(janet_wrap_array(janet_array(cap)));
}

void fbag_val_array_push(FbagVal arr, FbagVal item) {
    Janet a = fbag_unbox(arr);
    if (janet_checktype(a, JANET_ARRAY)) {
        janet_array_push(janet_unwrap_array(a), fbag_unbox(item));
    }
}

FbagVal fbag_val_table_new(int32_t cap) {
    return fbag_box(janet_wrap_table(janet_table(cap)));
}

void fbag_val_table_put(FbagVal tbl, FbagVal k, FbagVal v) {
    Janet t = fbag_unbox(tbl);
    if (janet_checktype(t, JANET_TABLE)) {
        janet_table_put(janet_unwrap_table(t), fbag_unbox(k), fbag_unbox(v));
    }
}

void fbag_val_gcroot(FbagVal v) {
    janet_gcroot(fbag_unbox(v));
}

void fbag_val_gcunroot(FbagVal v) {
    janet_gcunroot(fbag_unbox(v));
}

int32_t fbag_val_type(FbagVal v) {
    Janet j = fbag_unbox(v);
    switch (janet_type(j)) {
        case JANET_NIL: return FBAG_TYPE_NIL;
        case JANET_BOOLEAN: return FBAG_TYPE_BOOL;
        case JANET_NUMBER: return FBAG_TYPE_NUMBER;
        case JANET_STRING: return FBAG_TYPE_STRING;
        case JANET_KEYWORD: return FBAG_TYPE_KEYWORD;
        case JANET_SYMBOL: return FBAG_TYPE_SYMBOL;
        case JANET_BUFFER: return FBAG_TYPE_BUFFER;
        case JANET_ARRAY: return FBAG_TYPE_ARRAY;
        case JANET_TUPLE: return FBAG_TYPE_TUPLE;
        case JANET_TABLE: return FBAG_TYPE_TABLE;
        case JANET_STRUCT: return FBAG_TYPE_STRUCT;
        default: return FBAG_TYPE_OTHER;
    }
}

int32_t fbag_val_as_bool(FbagVal v) {
    return janet_truthy(fbag_unbox(v)) ? 1 : 0;
}

double fbag_val_as_number(FbagVal v) {
    Janet j = fbag_unbox(v);
    return janet_checktype(j, JANET_NUMBER) ? janet_unwrap_number(j) : 0.0;
}

const uint8_t *fbag_val_as_bytes(FbagVal v, int32_t *out_len) {
    Janet j = fbag_unbox(v);
    if (out_len) *out_len = 0;
    switch (janet_type(j)) {
        case JANET_STRING:
        case JANET_KEYWORD:
        case JANET_SYMBOL: {
            const uint8_t *s = janet_unwrap_string(j);
            if (out_len) *out_len = janet_string_length(s);
            return s;
        }
        case JANET_BUFFER: {
            JanetBuffer *b = janet_unwrap_buffer(j);
            if (out_len) *out_len = b->count;
            return b->data;
        }
        default:
            return NULL;
    }
}

int32_t fbag_val_seq_len(FbagVal v) {
    Janet j = fbag_unbox(v);
    if (janet_checktype(j, JANET_ARRAY)) {
        return janet_unwrap_array(j)->count;
    }
    if (janet_checktype(j, JANET_TUPLE)) {
        return janet_tuple_length(janet_unwrap_tuple(j));
    }
    return 0;
}

FbagVal fbag_val_seq_get(FbagVal v, int32_t idx) {
    Janet j = fbag_unbox(v);
    if (janet_checktype(j, JANET_ARRAY)) {
        JanetArray *a = janet_unwrap_array(j);
        if (idx >= 0 && idx < a->count) return fbag_box(a->data[idx]);
    } else if (janet_checktype(j, JANET_TUPLE)) {
        const Janet *t = janet_unwrap_tuple(j);
        int32_t len = janet_tuple_length(t);
        if (idx >= 0 && idx < len) return fbag_box(t[idx]);
    }
    return fbag_val_nil();
}

int32_t fbag_val_dict_len(FbagVal v) {
    Janet j = fbag_unbox(v);
    if (janet_checktype(j, JANET_TABLE)) {
        return janet_unwrap_table(j)->count;
    }
    if (janet_checktype(j, JANET_STRUCT)) {
        return janet_struct_length(janet_unwrap_struct(j));
    }
    return 0;
}

int32_t fbag_val_dict_entries(FbagVal v, FbagVal *out_keys, FbagVal *out_vals, int32_t cap) {
    Janet j = fbag_unbox(v);
    const JanetKV *kvs = NULL;
    int32_t kv_cap = 0;
    if (janet_checktype(j, JANET_TABLE)) {
        JanetTable *t = janet_unwrap_table(j);
        kvs = t->data;
        kv_cap = t->capacity;
    } else if (janet_checktype(j, JANET_STRUCT)) {
        const JanetKV *s = janet_unwrap_struct(j);
        kvs = s;
        kv_cap = janet_struct_capacity(s);
    } else {
        return 0;
    }
    int32_t written = 0;
    for (int32_t i = 0; i < kv_cap && written < cap; i++) {
        if (!janet_checktype(kvs[i].key, JANET_NIL)) {
            out_keys[written] = fbag_box(kvs[i].key);
            out_vals[written] = fbag_box(kvs[i].value);
            written++;
        }
    }
    return written;
}

/* A rooted fiber stays inside one VM entry and one instruction budget.
 * The host services yields only after janet_continue has returned. */
int32_t fbag_fiber_step(void *raw, void **root, const char *name,
                        const double *numbers, int32_t n, FbagVal *out,
                        char *error, size_t cap) {
    JanetTryState ts;
    if (janet_try(&ts)) {
        fbag_format_janet_err(ts.payload, error, cap);
        janet_restore(&ts);
        return -1;
    }
    if (n < 0 || n > 32) {
        janet_restore(&ts);
        return -1;
    }
    Janet args[32];
    for (int i = 0; i < n; ++i) args[i] = janet_wrap_number(numbers[i]);
    Janet input = janet_wrap_tuple(janet_tuple_n(args, n));
    JanetFiber *fiber = *root;
    if (!fiber) {
        JanetTable *env = ((FbagVmSlot *)raw)->env;
        JanetBinding b = janet_resolve_ext(env, janet_csymbol(name));
        if (b.type == JANET_BINDING_NONE || !janet_checktype(b.value, JANET_FUNCTION) ||
            !(fiber = janet_fiber(janet_unwrap_function(b.value), 64, n ? 1 : 0, &input))) {
            fbag_copy_err(error, cap, "missing hook or invalid arity");
            janet_restore(&ts);
            return -1;
        }
        fiber->env = env;
        janet_gcroot(janet_wrap_fiber(fiber));
        *root = fiber;
        input = janet_wrap_nil();
    }
    Janet result = janet_wrap_nil();
    JanetSignal sig = janet_continue(fiber, input, &result);
    if (sig != JANET_SIGNAL_OK && sig != JANET_SIGNAL_YIELD) {
        fbag_format_janet_err(result, error, cap);
        janet_restore(&ts);
        return -1;
    }
    *out = fbag_box(result);
    janet_restore(&ts);
    return sig == JANET_SIGNAL_YIELD ? 1 : 0;
}

void fbag_fiber_release(void *root) {
    if (root) janet_gcunroot(janet_wrap_fiber((JanetFiber *)root));
}
