package stitch_session

import "core:strings"
import res "../resource"

// These entries are references. A graph and its children never copy the assets.
// Only the host can publish lib/ and only direct aliases of those entries can
// become read-only files in another program's launch namespace.
publish_library :: proc(g: ^Graph, path: string) -> bool {
    if !strings.has_prefix(path, "lib/") || strings.contains_any(path, "\n\r\t") { return false }
    token, status := res.publish(&g.ns, 0, path, {.Observe,.Read,.Delegate}, {kind=.Bytes})
    return status == .Ok && res.update(&g.ns, token, transmute([]byte)path) == .Ok
}

library_target :: proc(g: ^Graph, name: string) -> string {
    f, status := res.open(&g.ns, 0, name, {.Read})
    if status != .Ok { return "" }
    parent := g.ns.entries[f.token.slot].parent
    if parent.generation == 0 { return "" }
    src := &g.ns.entries[parent.slot]
    if src.token != parent || !strings.has_prefix(src.name,"lib/") { return "" }
    return src.name
}

library_alias :: proc(path:string) -> bool {
    return strings.has_prefix(path,"mnt/font/") || strings.has_prefix(path,"mnt/theme/") ||
           strings.has_prefix(path,"mnt/lib/")
}

bind_library :: proc(g: ^Graph, name, target: string) -> bool {
    if !library_alias(name) || !strings.has_prefix(target, "lib/") { return false }
    f, status := res.open(&g.ns, 0, target, {.Read,.Observe,.Delegate})
    if status != .Ok { return false }
    _, issue := res.bind(&g.ns, f, 0, name, {.Read,.Observe})
    return issue == .Ok
}

// The theme button changes the same launch binding as a terminal bind.
// The compositor control protocol numbers Graphite first, then Bond.
select_theme :: proc(g: ^Graph, preset: u32) -> bool {
    if preset > 1 { return false }
    name :: "mnt/theme/active.fgs1"
    target := "lib/theme/bond.fgs1" if preset == 1 else "lib/theme/graphite.fgs1"
    if library_target(g, name) == target { return true }
    if _, ready := res.open(&g.ns, 0, target, {.Read,.Observe,.Delegate}); ready != .Ok { return false }
    if old, status := res.open(&g.ns, 0, name, {.Observe}); status == .Ok {
        if !res.revoke(&g.ns, old.token) { return false }
    }
    return bind_library(g, name, target)
}

inherit_library :: proc(g, parent:^Graph) {
    for &e in parent.ns.entries {
        if e.scope!=0 || !library_alias(e.name) {continue}
        target:=library_target(parent,e.name)
        if target != "" { bind_library(g, e.name, target) }
    }
}
