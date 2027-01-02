// Guest handles name opens, never namespace entries. A port belongs to one
// instance. Only the host can attach it to a shared namespace and pick its scope.
package guest

import le "core:encoding/endian"
import "core:unicode/utf8"
import r "../resource"
import "../relay"

Port :: struct {
    shared: ^r.Namespace,
    scope: r.Scope,
    local: r.Namespace,
    files: [dynamic]Open,
    free: [dynamic]u32,
    resume: r.Handle,
    pending: Replacement,
}

@(private)
namespace :: proc(p: ^Port) -> (^r.Namespace, r.Status) {
    if p.shared != nil {return p.shared, .Ok}
    if p.local.revision == 0 {
        _, status := r.publish(&p.local, p.scope, "env/scratch", {.Read,.Write,.Observe}, {})
        if status != .Ok {return nil, status}
    }
    return &p.local, .Ok
}

// A checkpoint is a read-only grant for init. Even a handle kept by the
// cartridge must stop working when the callback returns.
resume :: proc(p: ^Port, data: []byte) -> bool {
    ns, status := namespace(p)
    if status != .Ok || len(data) == 0 || p.resume.generation != 0 {return false}
    h, result := r.publish(ns, p.scope, "mnt/resume/state.fgs1", {.Read}, {})
    if result != .Ok {return false}
    if r.update(ns, h, data) != .Ok {
        r.revoke(ns, h)
        return false
    }
    p.resume = h
    return true
}

resumed :: proc(p: ^Port) {
    finish(p)
    if p.resume.generation == 0 {return}
    ns, _ := namespace(p)
    r.revoke(ns, p.resume)
    p.resume = {}
}

Open :: struct {
    file: r.File,
    generation: u32,
}

destroy :: proc(p: ^Port) {
    resumed(p)
    r.destroy(&p.local)
    delete(p.files)
    delete(p.free)
    p^ = {}
}

@(private)
keep :: proc(p: ^Port, f: r.File) -> (r.Handle, r.Status) {
    index: u32
    if len(p.free) > 0 {
        index = pop(&p.free)
    } else {
        if u64(len(p.files)) >= u64(max(u32)) {return {}, .Exhausted}
        index = u32(len(p.files))
        if _, err := append(&p.files, Open{}); err != nil {return {}, .Exhausted}
    }
    slot := &p.files[index]
    slot.generation += 1
    slot.file = f
    return {index, slot.generation}, .Ok
}

// The transport has its own negative errors. Reserve a distinct range for
// resource failures so a budget error cannot be mistaken for a conflict.
dispatch :: proc(p: ^Port, req, out: []byte) -> i32 {
    n, status := call(p, req, out)
    if status != .Ok {finish(p)}
    return i32(n) if status == .Ok else -32 - i32(status)
}

@(private)
call :: proc(p: ^Port, req, out: []byte) -> (int, r.Status) {
    if len(req) < 20 || len(req) > 1024 || len(out) == 0 {return 0, .Invalid}
    op, _ := le.get_u32(req, .Little)
    if op != 10 && p.pending.data != nil {finish(p)}
    slot, _ := le.get_u32(req[4:], .Little)
    gen, _ := le.get_u32(req[8:], .Little)
    arg, _ := le.get_u64(req[12:], .Little)
    body := req[20:]
    // Profile selection is pure. It neither subscribes to a track nor grants one.
    if op == 8 {
        pair: [2]relay.Endpoint
        if slot != 0 || gen != 0 || arg != 0 || len(body) != size_of(pair) ||
           len(out) < size_of(relay.Profile) {return 0, .Invalid}
        copy((cast(^[size_of(pair)]byte)&pair)[:], body)
        // Room replay and buffered provider profiles are host-only.
        for endpoint in pair {
            if endpoint.kind > relay.AUDIO ||
               (endpoint.kind == relay.AUDIO && !relay.audio_offer(endpoint.profile)) {
                return 0, .Unsupported
            }
        }
        profile := relay.negotiate(pair[0], pair[1])
        if profile == {} {return 0, .Unsupported}
        return copy(out, (cast(^[size_of(profile)]byte)&profile)[:]), .Ok
    }
    ns, issue := namespace(p)
    if issue != .Ok {return 0, issue}
    if op == 1 || op == 7 {
        name := string(body)
        if !utf8.valid_string(name) {return 0, .Invalid}
        if op == 7 {
            names, status := r.list(ns, p.scope, name)
            defer delete(names)
            if status != .Ok {return 0, status}
            size := 0
            for child in names {
                if len(child) >= len(out)-size {return 0, .Exhausted}
                size += len(child)+1
            }
            at := 0
            for child in names {
                at += copy(out[at:], transmute([]byte)child)
                out[at] = '\n'
                at += 1
            }
            return at, .Ok
        }
        if len(out) < 8 || arg > 127 {return 0, .Invalid}
        f, status := r.open(ns, p.scope, name, transmute(r.Rights)u16(arg))
        if status != .Ok {return 0, status}
        h, result := keep(p, f)
        if result != .Ok {return 0, result}
        le.put_u32(out, .Little, h.slot)
        le.put_u32(out[4:], .Little, h.generation)
        return 8, .Ok
    }
    if op < 2 || op > 6 && op != 9 && op != 10 {return 0, .Invalid}
    if op != 4 && op != 10 && len(body) != 0 {return 0, .Invalid}
    if gen == 0 || slot >= u32(len(p.files)) {return 0, .Stale}
    item := &p.files[slot]
    f := &item.file
    if item.generation != gen || f.token.generation == 0 {return 0, .Stale}
    switch op {
    case 2:
        if len(out) < 24 {return 0, .Invalid}
        desc, status := r.stat(ns, f^)
        if status != .Ok {return 0, status}
        le.put_u64(out, .Little, r.document_size(ns, f^))
        le.put_u64(out[8:], .Little, desc.revision)
        le.put_u16(out[16:], .Little, transmute(u16)f.rights)
        le.put_u16(out[18:], .Little, u16(desc.kind))
        le.put_u32(out[20:], .Little, 0)
        return 24, .Ok
    case 3:
        if arg > u64(max(i32)) {return 0, .Invalid}
        return r.read(ns, f^, out, int(arg))
    case 4:
        return 0, r.write(ns, f^, body, arg)
    case 5:
        changed, status := r.changed(ns, f)
        if changed {out[0] = 1}
        return int(changed), status
    case 6:
        r.close(f)
        if gen != max(u32) {append(&p.free, slot)}
        return 0, .Ok
    case 9:
        if len(out) < 16 || len(out) > MAX_DOCUMENT {return 0, .Exhausted}
        if arg > u64(max(i32)) {return 0, .Invalid}
        n, revision, size, status := r.read_version(ns, f^, out[16:], int(arg))
        if status != .Ok {return 0, status}
        if n == 0 && arg < size {return 0, .Exhausted}
        le.put_u64(out, .Little, revision)
        le.put_u64(out[8:], .Little, size)
        return n + 16, .Ok
    case 10:
        return 0, write_part(p, ns, {slot, gen}, f^, arg, body)
    }
    return 0, .Unsupported
}
