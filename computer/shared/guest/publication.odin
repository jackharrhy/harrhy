package guest

import r "../resource"

// Host-facing publications on a standalone port. A shared authority owns
// its namespace and must issue or revoke its grants itself.
provide :: proc(p:^Port, name:string, rights:r.Rights, data:[]byte = nil) -> r.Status {
    if p.shared != nil {return .Denied}
    if rights != {} && rights != {.Read} && rights != {.Write} {return .Invalid}
    if len(data) > 0 && rights != {.Read} {return .Invalid}
    if path, ok := r.canonical(name); !ok || path != name {return .Invalid}
    if rights == {} && p.local.revision == 0 {return .Ok}
    ns, issue := namespace(p)
    if issue != .Ok {return issue}
    if rights == {} {
        for e in ns.entries {
            if e.scope == p.scope && e.name == name && e.parent.generation == 0 {
                r.revoke(ns, e.token)
                break
            }
        }
        return .Ok
    }
    f, status := r.open(ns, p.scope, name, rights)
    if status == .Absent {
        f.token, status = r.publish(ns, p.scope, name, rights, {})
    }
    if status != .Ok {return status}
    if .Write in rights {return .Ok}
    status = r.update(ns, f.token, data)
    if status != .Ok {r.revoke(ns, f.token)}
    return status
}

// Borrow committed output until the next host call. The cartridge needs
// Write alone and receives no access to a consumer's private state.
output :: proc(p:^Port, name:string) -> ([]byte, bool) {
    if p.shared != nil {return nil, false}
    for &e in p.local.entries {
        if e.scope == p.scope && e.name == name && .Write in e.rights && e.parent.generation == 0 {
            return e.data[:], true
        }
    }
    return nil, false
}
