package tests

import "core:testing"
import kv "computer:kv3"

@(test)
document_scratch :: proc(t: ^testing.T) {
    storage := [5]u8{0, 0, 0, 0, 42}
    b := kv.buffer(storage[:4])
    kv.append(&b, "a")
    kv.append(&b, "bc")
    testing.expect_value(t, string(kv.finish(&b)), "abc")
    kv.append(&b, "d")
    testing.expect(t, kv.finish(&b) == nil && bool(b.overflow))
    testing.expect_value(t, storage[4], u8(42))

    b = kv.buffer(storage[:2])
    kv.append(&b, "abc")
    kv.append(&b, "a")
    testing.expect(t, b.used == 0 && kv.finish(&b) == nil)
    b = kv.buffer(nil)
    testing.expect(t, kv.finish(&b) == nil)
}

@(test)
map_literals :: proc(t: ^testing.T) {
    memory: [96]u8
    b := kv.buffer(memory[:])
    kv.vector(&b, -0.000000001, 1.9999999999, 0.125)
    kv.integer(&b, 0xffffffff)
    kv.quote(&b, "a\"b\\c")
    testing.expect_value(t, kv.written(&b), "vec3(-0.000000001, 2, 0.125)4294967295\"a\\\"b\\\\c\"")
    kv.coordinate(&b, -2000000001)
    testing.expect(t, bool(b.overflow) && kv.written(&b) == "")
}
