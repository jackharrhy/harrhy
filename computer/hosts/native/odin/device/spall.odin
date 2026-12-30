package device

import "core:os"
import "core:prof/spall"

@(private)
spall_ctx: spall.Context
@(private)
spall_buf: spall.Buffer
@(private)
spall_mem: []u8
@(private)
spall_on: bool

spall_open :: proc() {
    if spall_on { return }
    path := os.get_env("COMPUTER_SPALL", context.temp_allocator)
    if path == "" { return }
    ctx, ok := spall.context_create_with_scale(path, false, 1.0)
    if !ok { return }
    mem := make([]u8, spall.BUFFER_DEFAULT_SIZE)
    buf, bok := spall.buffer_create(mem)
    if !bok {
        delete(mem)
        spall.context_destroy(&ctx)
        return
    }
    spall_ctx, spall_buf, spall_mem, spall_on = ctx, buf, mem, true
}

spall_close :: proc() {
    if !spall_on { return }
    spall.buffer_destroy(&spall_ctx, &spall_buf)
    spall.context_destroy(&spall_ctx)
    delete(spall_mem)
    spall_mem = nil
    spall_on = false
}

@(deferred_in=spall_end)
spall_scope :: proc(name: string, args := "") -> bool {
    if !spall_on { return false }
    spall._buffer_begin(&spall_ctx, &spall_buf, name, args)
    return true
}

@(private)
spall_end :: proc(_, _: string) {
    if !spall_on { return }
    spall._buffer_end(&spall_ctx, &spall_buf)
}
