package silicon

Action :: enum u8 { Off, Reset, Idle, Run }
Bus_Change :: u32(1<<28)
GPIO :: u32((1<<27)-1)

// Preserve a complete press/release between two firmware ticks.
latch :: proc(chips: []Chip, cpus: []u16) {
    for id in cpus {
        c := &chips[id]
        c.edges |= (c.input ~ c.previous) & ~Bus_Change
    }
}

// Decide all CPU inputs before any firmware runs. TX is drained only after
// all eligible CPUs return, independent of declaration order.
clock :: proc(chips: []Chip, cpus: []u16, changed: bool) {
    for id in cpus {
        c := &chips[id]
        pins := c.input | (c.edges & ~c.previous & GPIO)
        if changed { pins |= Bus_Change }
        c.wake = changed || !c.sampled || c.previous != pins || c.edges != 0
        c.previous,c.sampled,c.edges,c.ticked = pins,true,0,false
        active := powered(c^) && pins & (1<<31) == 0
        c.sync_pad = active && !c.active
        c.active = active
        switch {
        case !powered(c^): c.action = .Off
        case !active: c.action = .Reset
        case c.flags & 2 != 0 && pins & (1<<30) == 0: c.action = .Idle
        case: c.action = .Run
        }
    }
}

Link :: struct {
    faults: [8]Fault,
    cut: bool,
    jolt, packets, bytes: u32,
    total: u64,
    temperature: u32,
}

link_tick :: proc(links: []Link,frame,ambient,melt: u32) -> bool {
    changed := false
    for &l in links {
        heat := min(u64(l.bytes)*6,u64(max(u32)))>>10
        cooling := (max(ambient,l.temperature)-ambient)>>8
        l.temperature = max(ambient,u32(min(u64(l.temperature)+heat,u64(max(u32))))-cooling)
        lane := frame&7
        if l.temperature >= melt && l.faults[lane] == .Intact {
            l.faults[lane] = .Cut
            changed = true
        }
        l.packets,l.bytes = 0,0
        if l.jolt == 1 { changed = true }
        if l.jolt > 0 { l.jolt -= 1 }
    }
    return changed
}

transmit :: proc(l: ^Link,p: []byte,frame: u32) -> bool {
    keep,force := u8(255),u8(0)
    for f,i in l.faults {
        switch f {
        case .Intact:
        case .Cut: keep &~= 1<<uint(i)
        case .Short_High: force |= 1<<uint(i)
        }
    }
    if keep == 255 && force == 0 && l.jolt == 0 { return false }
    rng := frame*2654435761+l.jolt*40503
    changed := false
    for &b in p {
        x := (b&keep)|force
        if l.jolt != 0 {
            rng = rng*1664525+1013904223
            if rng&3 == 0 { x ~= u8(rng>>24) }
        }
        if x != b { b = x; changed = true }
    }
    return changed
}
