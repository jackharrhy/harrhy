package player

import "core:strings"
import "core:os"
import "core:fmt"
import a "../../../../core/assets"
import w "../../../../core/wasm"
import session "../../../../shared/session"

// The image is owned by the host, including when a cart executes remotely.
// Spans in the session table borrow immutable pages for the process lifetime.
@(private)
system_archive: []byte
@(private)
system_entries: []a.Entry
@(private)
system_digest: a.Digest
@(private)
system_path: string

open_library :: proc(root: string) -> string {
    if len(system_archive) != 0 { return "system library already open" }
    path := fmt.tprintf("%s/play/system.fgs1", root)
    data, err := os.read_entire_file(path, context.allocator)
    if err != nil { return fmt.tprintf("missing system library %s", path) }
    items, reason := a.mount(data)
    if reason != "" { delete(data); return reason }
    for e in items {
        if !strings.has_prefix(e.path, "lib/") || strings.contains(e.path, " ") {
            delete(items)
            delete(data)
            return "invalid system resource name"
        }
    }
    system_archive, system_entries, system_digest = data, items, a.digest(data)
    system_path = fmt.aprintf("%s/play/system.pack", root)
    return ""
}

close_library :: proc() {
    delete(system_path)
    system_path = ""
    delete(system_entries)
    delete(system_archive)
    system_entries, system_archive, system_digest = nil, nil, {}
}

mount_library :: proc(s: ^w.Session, graph: ^session.Graph) {
    s.library_path = system_path
    for e in system_entries {
        s.files[e.path] = e.data
        if e.path == "lib/bitmap/unifont" { s.library_pin = e.data }
        if strings.has_prefix(e.path,"lib/font/") {
            key:=strings.concatenate({"mnt/", e.path[4:]},context.temp_allocator)
            mount_alias(s,key,e.data)
        }
    }
    if graph==nil {return}
    for &e in graph.ns.entries {
        if e.scope!=0 || !session.library_alias(e.name) {continue}
        name:=session.library_target(graph,e.name)
        if data,ok:=s.files[name];ok {
            mount_alias(s,e.name,data)
        }
    }
}

@(private)
mount_alias :: proc(s:^w.Session,name:string,data:[]byte) {
    if name in s.files {s.files[name]=data;return}
    key:=strings.clone(name)
    append(&s.resident,transmute([]byte)key)
    s.files[key]=data
}

// Take the launch view from the guest. The desktop may have rebound a name
// since then. Only send paths, never private mounts or guest-supplied bytes.
library_bindings :: proc(s: ^w.Session) -> []byte {
    result: [dynamic]byte
    for name, data in s.files {
        if !session.library_alias(name) { continue }
        if strings.has_prefix(name, "mnt/font/") &&
           raw_data(s.files[strings.concatenate({"lib/", name[4:]},context.temp_allocator)]) == raw_data(data) { continue }
        for source, bytes in s.files {
            if !strings.has_prefix(source, "lib/") || raw_data(bytes) != raw_data(data) { continue }
            append(&result, ..transmute([]byte)name)
            append(&result, 0)
            append(&result, ..transmute([]byte)source)
            append(&result, 0)
            break
        }
    }
    return result[:]
}

restore_bindings :: proc(g: ^session.Graph, bytes: []byte) -> bool {
    if len(bytes) == 0 { return true }
    for e in system_entries {
        if !session.publish_library(g, e.path) { return false }
    }
    rest := string(bytes)
    for rest != "" {
        name, _, tail := strings.partition(rest, "\x00")
        source, end, after := strings.partition(tail, "\x00")
        if end == "" || a.virtual_path(name) != "" || !session.bind_library(g, name, source) { return false }
        rest = after
    }
    return true
}
