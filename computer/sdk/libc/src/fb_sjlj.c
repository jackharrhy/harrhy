/*
 * fb_sjlj.c - Zero-import freestanding Wasm Exception Handling SJLJ runtime.
 * Compiled with `-fwasm-exceptions -mllvm -wasm-use-legacy-eh=false`
 * (WITHOUT `-mllvm -wasm-enable-sjlj`).
 */
#include <stdint.h>

struct __WasmLongjmpArgs {
    void *env;
    int   val;
};

static struct __WasmLongjmpArgs g_fb_lj_args;

void __wasm_setjmp(void *env, uint32_t label, void *table) {
    uint32_t *e = (uint32_t *)env;
    e[0] = (uint32_t)(uintptr_t)table;
    e[1] = label;
}

uint32_t __wasm_setjmp_test(void *env, void *table) {
    uint32_t *e = (uint32_t *)env;
    return (e[0] == (uint32_t)(uintptr_t)table) ? e[1] : 0U;
}

__attribute__((noreturn))
void __wasm_longjmp(void *env, int val) {
    g_fb_lj_args.env = env;
    g_fb_lj_args.val = (val == 0) ? 1 : val;
    __builtin_wasm_throw(1, &g_fb_lj_args);
}
