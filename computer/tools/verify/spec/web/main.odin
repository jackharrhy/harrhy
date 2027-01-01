package main

import "base:runtime"
import "../views"
import "../../../../shared/guest"
import r "../../../../shared/resource"
import host "../../../../hosts/web/session"

project: views.Host

@(export)
project_advance :: proc "c"(tick: u32) {
    context = runtime.default_context()
    context.allocator = runtime.default_wasm_allocator()
    if tick == 0 {
        for id in u32(2)..=3 {
            p := new(guest.Port)
            p.scope = r.Scope(id)
            p.shared = &project.graph.ns
            host.ports[id] = p
        }
    }
    views.advance(&project, tick)
}
