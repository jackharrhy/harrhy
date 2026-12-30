// Borrowed views of the local C parser tree. Source spans are byte offsets.
// A reparse invalidates every view, even if the arena stayed at the same address.
package kv3_view

Kind :: enum i32 { Null, Bool, Int, Float, String, Asset, Vec2, Vec3, Color, Array, Object }

Span :: struct {
    ptr: [^]u8,
    len: u32,
}

Item :: struct {
    value: ^Value,
    next: ^Item,
    begin, end: u32,
}

Field :: struct {
    key: Span,
    value: ^Value,
    next: ^Field,
    begin, end: u32,
}

Value :: struct {
    kind: Kind,
    boolean: b32,
    magnitude: u32,
    negative, hex: b8,
    numeric: f64,
    str, ref_kind: Span,
    vec: [4]f64,
    count: u32,
    items: ^Item,
    fields: ^Field,
}

#assert(size_of(Item) == (24 when size_of(rawptr) == 8 else 16))
#assert(size_of(Field) == (40 when size_of(rawptr) == 8 else 24))
#assert(offset_of(Value, vec) == (56 when size_of(rawptr) == 8 else 40))
#assert(offset_of(Value, items) == (96 when size_of(rawptr) == 8 else 76))

view :: proc(s: Span) -> string {
    return string(s.ptr[:s.len])
}

field :: proc(obj: ^Value, key: string) -> ^Field {
    if obj == nil || obj.kind != .Object { return nil }
    for f := obj.fields; f != nil; f = f.next {
        if view(f.key) == key { return f }
    }
    return nil
}

get :: proc(obj: ^Value, key: string) -> ^Value {
    f := field(obj, key)
    return f == nil ? nil : f.value
}

text :: proc(v: ^Value) -> string {
    if v == nil || (v.kind != .String && v.kind != .Asset) { return "" }
    return view(v.str)
}

unsigned :: proc(v: ^Value, fallback: u32 = 0) -> u32 {
    return v != nil && v.kind == .Int && !v.negative ? v.magnitude : fallback
}

number :: proc(v: ^Value, fallback: f64 = 0) -> f64 {
    if v == nil { return fallback }
    if v.kind == .Float { return v.numeric }
    if v.kind != .Int { return fallback }
    magnitude := f64(v.magnitude)
    return v.negative ? -magnitude : magnitude
}

try_point :: proc(v: ^Value) -> ([3]f32, bool) {
    if v == nil { return {}, false }
    if v.kind == .Vec3 { return {f32(v.vec[0]), f32(v.vec[1]), f32(v.vec[2])}, true }
    if v.kind != .Array || v.count != 3 { return {}, false }
    p: [3]f32
    item := v.items
    for &x in p {
        if item == nil || (item.value.kind != .Int && item.value.kind != .Float) { return {}, false }
        x = f32(number(item.value))
        item = item.next
    }
    return p, true
}

point :: proc(v: ^Value, fallback: [3]f32 = {}) -> [3]f32 {
    p, ok := try_point(v)
    return ok ? p : fallback
}
