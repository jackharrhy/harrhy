package wasm

import "core:fmt"
import "core:os"
import "core:strings"

// Link after the Odin object so its builtins take priority over compiler-rt.
lua :: proc(b: ^Build) -> string {
    sdk := env("WASI_SDK_PATH",join(b.root,"target/wasi-sdk"))
    cc := join(sdk, "bin/clang.exe" if ODIN_OS == .Windows else "bin/clang")
    if issue := run(b.work,[]string{cc,"-Os","-ffunction-sections","-fdata-sections",
            "-c",join(b.root,"sdk/lua/cartridge.c"),"-o","lua.o"}); issue != "" { return issue }
    // Keep libc teardown out of exported frame functions. Cartridge instances
    // own their lifetime and cannot poll WASI file descriptors.
    append(&b.objects,"lua.o","--export=__wasm_call_ctors","--wrap=__wasi_poll_oneoff")
    for flag in ([2]string{"--print-file-name=libc.a","--print-libgcc-file-name"}) {
        state,out,diag,err := os.process_exec({command=[]string{cc,flag}},context.allocator)
        defer delete(diag)
        defer delete(out)
        file := strings.trim_space(string(out))
        if err!=nil || !state.success || !os.is_file(file) {
            return fmt.aprintf("cannot resolve WASI archive from %s %s",cc,flag)
        }
        append(&b.objects,strings.clone(file))
    }
    return ""
}
