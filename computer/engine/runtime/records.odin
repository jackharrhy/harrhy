// FBRA lengths and offsets are checked by the room reader before these
// borrowed spans arrive. Check identities and cross-record links before
// reusing the previous room's storage.
package simulation

import cfg "direct:cart/config"

import "engine:physics"

import "core:math"
import "engine:archive"
import "computer:vector/faceplate"

ACTOR_BYTES :: archive.ACTOR_BYTES
WIRE_BYTES :: archive.WIRE_BYTES
live_lamp: i32 = -1

board_record_valid :: proc(p: [^]u8) -> bool {
    packed := word_at(p,8)
    flags := archive.panel_flags(packed)
    if flags & archive.PANEL_GANTRY != 0 && packed>>8 > 65536-archive.FITTED { return false }
    if flags == 0 { return true }
    bus :: archive.PANEL_SCREEN | archive.PANEL_BUS
    if flags & archive.PANEL_CHANNELS != 0 && flags & archive.PANEL_TRACK != 0 {
        flags &= 0x3fff
    }
    if flags & archive.PANEL_SUM != 0 { flags &~= archive.STITCH_RETURN }
    if flags & archive.PANEL_MIXER != 0 && flags>>16 <= 3 { flags &= 0xffff }
    if flags & archive.RACKABLE != 0 { flags &~= archive.PANEL_WALL }
    if flags == 2 || flags == 6 || flags == bus || flags == bus | archive.PANEL_SUM || flags == bus | archive.PANEL_SYNTH || flags == bus | archive.PANEL_FX || flags == bus | archive.PANEL_MONITOR || flags == bus | archive.PANEL_TRACK || flags == bus | archive.PANEL_MIXER || flags == bus | archive.PANEL_KEYS || flags == bus | archive.PANEL_GANTRY || flags == bus | archive.PANEL_SELECTOR {
        w, h := float_at(p,60), float_at(p,64)
        return w > 0 && w < 100 && h > 0 && h < 100
    }
    return flags & 255 == 1 && flags>>8 < cfg.ROOM_SUNS
}

copper_valid :: proc(m: ^Mesh) -> bool {
    n := word_at(m.packet,4)
    if m.tex != 0 || m.deltas != 0 || n%4 != 0 { return false }
    previous: f32
    for i in 0..<n {
        uv := m.packet[12+36*i+24:]
        u, pad := float_at(uv), float_at(uv,4)
        if !(u == -1 || (u >= 0 && u <= 1)) ||
           !(pad == REPAIR || (pad >= 1 && pad <= cfg.ROOM_TRACES)) ||
           pad != f32(u32(pad)) || (i%4 != 0 && pad != previous) { return false }
        previous = pad
    }
    return true
}

owner_valid :: proc(m: ^Mesh, records: [][^]u8, links: u32) -> bool {
    v := m.owner
    if is_sky(v) { return (m.tex == 0 || m.tex == SKY_IMAGE) && m.deltas == 0 }
    if v >= DECAL_MESH && v < DECAL_MESH + 4096 { return tile_texture(m.tex) && m.deltas == 0 }
    if v == PORTAL_MESH { return m.tex == 0 && m.deltas == 0 && word_at(m.packet,4)%4 == 0 }
    if v & WIRE_MESH != 0 { return v &~ WIRE_MESH < links && m.tex != CRT_TEXTURE }
    slot, part := v & 65535, v>>16
    if slot >= u32(len(records))+2 || (part != 0 && slot < 2) { return false }
    if m.display && slot>=2 { return word_at(records[slot-2],4)==u32(Entity_Kind.Workspace) }
    if m.tex == CRT_TEXTURE && part != SHELL { return false }
    if part >= SHELL {
        p := records[slot-2]
        if word_at(p,4) != u32(Entity_Kind.Board) || word_at(p,8)&2 == 0 { return false }
        if part == COPPER { return copper_valid(m) }
        if part >= archive.GANTRY && word_at(p,8)&archive.PANEL_GANTRY == 0 { return false }
        if part >= archive.FITTED && part-archive.FITTED >= word_at(p,8)>>8 { return false }
    }
    return true
}

entities_valid :: proc(records: [][^]u8, wires: [^]u8, links, faces: u32, meshes: []Mesh) -> bool {
    count := u32(len(records))
    lamp := false
    for p, i in records {
        id, kind, first := word_at(p), word_at(p,4), word_at(p,12)
        if id == 0 || kind == 0 || kind > u32(Entity_Kind.Workspace) || first > faces ||
           word_at(p,16) > faces-first || p[99] != 0 { return false }
        for prev in records[:i] { if word_at(prev) == id { return false } }
        switch Entity_Kind(kind) {
        case .Board:
            if !board_record_valid(p) { return false }
        case .Lamp:
            if lamp { return false }
            lamp = true
        case .Follow:
            path := word_at(p,ACTOR_BYTES)
            speed := float_at(p,56)
            if path >= count || word_at(records[path],4) != u32(Entity_Kind.Path) ||
               word_at(p,8) > 15 || !(speed >= 0 && speed <= 120) { return false }
            for j in 0..<u32(5) {
                if word_at(p,44+j*4) & 0x7f800000 == 0x7f800000 { return false }
            }
        case .Workspace:
            if p[68]==0 { return false }
            lo,hi:=vec_at(p,20),vec_at(p,32)
            for x,k in lo { if !(hi[k]>x) { return false } }
        case .Current:
            lo,hi,flow := vec_at(p,20),vec_at(p,32),vec_at(p,44)
            for x,k in lo { if !(hi[k] > x) { return false } }
            speed_sq := dot(flow,flow)
            if !(speed_sq > 0 && speed_sq < math.inf_f32(1)) { return false }
        case .Travel, .Warp, .Pull, .Glass, .Slide, .Path:
        }
    }
    for i in 0..<links {
        p := wires[WIRE_BYTES*i:]
        from, to := word_at(p), word_at(p,4)
        if from >= count || to >= count || p[43] != 0 ||
           word_at(records[from],4) != u32(Entity_Kind.Board) { return false }
        kind := Entity_Kind(word_at(records[to],4))
        bit := word_at(p,8)
        if bit < 32 {
            if kind != .Lamp && (kind != .Slide || word_at(records[to],8) != 0) { return false }
        } else if bit == archive.LIFT_BUS {
            if kind != .Slide || word_at(records[to],8) != archive.LIFT_CAR ||
               word_at(records[from],8)&archive.PANEL_SELECTOR == 0 { return false }
        } else {
            if kind != .Board || word_at(records[from],8)&archive.PANEL_BUS == 0 ||
               word_at(records[to],8)&archive.PANEL_BUS == 0 { return false }
            if bit >= archive.PATCH_BUS {
                code := (bit-archive.PATCH_BUS)%64
                if archive.panel_flags(word_at(records[from],8))&archive.STUDIO == 0 || archive.panel_flags(word_at(records[to],8))&archive.STUDIO == 0 ||
                   code%8 > faceplate.TAPS || code/8 > (4 if archive.panel_flags(word_at(records[to],8))&archive.PANEL_SUM != 0 else 1) { return false }
                continue
            }
            switch bit {
            case archive.SERVO_BUS, archive.RAIL_BUS:
                if from != to || word_at(records[from],8)&archive.PANEL_GANTRY == 0 { return false }
            case archive.PACKET_LINK:
            case: return false
            }
        }
    }
    for &m in meshes {
        if (m.deltas != 0 && !lamp) || !owner_valid(&m,records,links) { return false }
        if m.prototype != 0 {
            ref := &meshes[m.prototype-1]
            if ref.owner>>16 != m.owner>>16 ||
               word_at(records[(m.owner&65535)-2],4) != u32(Entity_Kind.Board) ||
               word_at(records[(ref.owner&65535)-2],4) != u32(Entity_Kind.Board) { return false }
        }
    }
    return true
}

// Contact offsets are derived. Cutting an earlier brush can change only
// those two words while leaving the authored actor exactly the same.
same_actor :: proc(a: ^Actor, p: [^]u8) -> bool {
    if a.id != word_at(p) || u32(a.kind) != word_at(p,4) { return false }
    before := (cast([^]u8)a.name)[-68:]
    if word_at(before,8) != word_at(p,8) { return false }
    end := ACTOR_BYTES + (a.kind == .Travel ? 64 : 0)
    if a.kind == .Board && a.flags & archive.PANEL_BUS != 0 {
        n := word_at(p,ACTOR_BYTES+8)
        if n != word_at(before,ACTOR_BYTES+8) { return false }
        end += archive.bus_bytes(word_at(p,8)) + int(n)
    }
    return string(before[20:end]) == string(p[20:end])
}

previous_slot :: proc(old: []Thing_Id, i: int, id: u32) -> int {
    if i < len(old) && old[i].slot != 0 && actor_at(old[i]).id == id { return i }
    for ref,j in old {
        if ref.slot != 0 && actor_at(ref).id == id { return j }
    }
    return -1
}

decode_actor :: proc(records: [][^]u8, i: int) -> Actor {
    p := records[i]
    a := Actor{
        id=word_at(p), kind=Entity_Kind(word_at(p,4)), flags=word_at(p,8),
        first=word_at(p,12), count=word_at(p,16),
        lo=vec_at(p,20), hi=vec_at(p,32), axis=vec_at(p,44),
        rate=float_at(p,56), low=float_at(p,60), high=float_at(p,64),
        name=cast(cstring)&p[68],
    }
    // Gantry records pack fixture count above bit 7. Those bits are not audio capabilities.
    if a.kind == .Board { a.flags = archive.panel_flags(a.flags) }
    if a.kind == .Travel {
        a.mode, a.role = cast(cstring)&p[ACTOR_BYTES], cast(cstring)&p[ACTOR_BYTES+32]
    } else if a.kind == .Follow {
        a.track = records[word_at(p,ACTOR_BYTES)]
    }
    return a
}

// An edit reads the committed snapshot while writing the candidate.
entities_load :: proc(records: [][^]u8, links: [^]u8, next, previous: ^Room_View) {
    if dynamics.open { hardware_changed() }
    old_wires: []Connection
    old: []Thing_Id
    if previous != nil { old,old_wires = previous.actors,previous.wires }
    for &wire, i in next.wires {
        p := links[WIRE_BYTES*i:]
        wire = {word_at(p), word_at(p,4), word_at(p,8), cast(cstring)&p[12], true}
        for old in old_wires {
            if wire.bit == old.bit && string(wire.name) == string(old.name) &&
               actor_at(previous.actors[old.source]).id == word_at(records[wire.source]) &&
               actor_at(previous.actors[old.target]).id == word_at(records[wire.target]) {
                wire.plugged = old.plugged
                break
            }
        }
    }
    live_lamp, board_io.controller = -1, -1
    for b in boards { b.claimed = false }
    for p,i in records {
        a := decode_actor(records,i)
        a.machine = pool.machines[i]
        if a.kind == .Lamp { live_lamp = i32(i) }
        if a.kind == .Board { a.port = max(u32) }
        j := previous_slot(old,i,a.id)
        if j >= 0 && same_actor(actor_at(old[j]),p) {
            ref := old[j]
            old[j] = {}
            prev := actor_at(ref)
            if a.kind != .Follow && a.kind != .Path {
                a.offset, a.t, a.destination = prev.offset, prev.t, prev.destination
                a.driven, a.gone, a.inside = prev.driven, prev.gone, prev.inside
            }
            if a.kind == .Board {
                a.port = prev.port
                boards[a.port].claimed = true
                if board == boards[a.port] { board_io.controller = i32(i) }
            }
            prev^ = a
            next.actors[i] = ref
        } else {
            next.actors[i] = new_thing(a)
        }
    }
    for ref in old { release_thing(ref) }
    if board_io.controller < 0 { release_board() }
    for b,i in boards {
        if b.claimed { continue }
        if b.kind == .Registers { clear_registers() }
        release_machine(&b.bus)
        if b.deck!=nil { b.deck^={} }
        b^ = {port=u32(i),image=b.image,deck=b.deck,scanout=b.scanout,scanout_sums=b.scanout_sums}
    }
    // Inserting a new device ahead of a live one must not reboot it.
    free := 0
    for ref,i in next.actors {
        a := actor_at(ref)
        if a.kind != .Board { continue }
        if a.port == max(u32) {
            for boards[free].claimed { free += 1 }
            a.port, boards[free].claimed = u32(free), true
            bind_board(boards[free],a,records[i])
        }
        if board_io.controller < 0 { board_io.controller = i32(i) }
    }
    when cfg.HAS_PHYSICS { if wheels.body != 0 { physics.fb_rigid_remove(wheels.body) } }
    wheels = {}
    first_furniture = 0
    for ref,i in next.actors {
        a := actor_at(ref)
        if a.kind == .Board && a.flags & (archive.PANEL_KEYS | archive.RACKABLE) != 0 {
            a.next_furniture_slot,first_furniture = first_furniture,i+1
        }
    }
    lead, hand = 0,{}
    for ref in next.actors {
        a := actor_at(ref)
        a.primary,a.returns,a.split_from,a.split_tap = {},{},0,0
        if studio_device(a) { boards[a.port].bus.cables = {} }
    }
    // Install passive feeds before resolving the downstream sockets.
    for wire in next.wires {
        if wire.bit < archive.PATCH_BUS || (wire.bit-archive.PATCH_BUS)%64 >= 8 { continue }
        dst := actor_at(next.actors[wire.target])
        dst.split_from,dst.split_tap = wire.source+1,(wire.bit-archive.PATCH_BUS)%8
    }
    for wire in next.wires {
        if wire.bit < archive.PATCH_BUS || (wire.bit-archive.PATCH_BUS)%64 < 8 { continue }
        code := wire.bit-archive.PATCH_BUS
        ch,tap := int(code%64/8)-1,code%8
        via := wire.source+1 if tap != 0 else u32(0)
        root := split_root(next.actors,via) if via != 0 else wire.source+1
        dst := actor_at(next.actors[wire.target])
        if root != 0 && can_patch(next.actors,root,wire.target,source_tap(next.actors,via,tap)) {
            input_at(dst,ch)^ = {root,via,tap}
            if dst.flags & archive.PANEL_SUM != 0 {
                values := &boards[dst.port].bus.values
                values[faceplate.MIX_START+ch] = u8(min(128,(code/64)%256))
                values[faceplate.MIX_START+4] = u8(min(128,code/16384))
            }
        }
    }
    for wire in next.wires {
        if wire.bit != archive.PACKET_LINK || !wire.plugged { continue }
        dst := actor_at(next.actors[wire.target])
        src := actor_at(next.actors[wire.source])
        if studio_device(dst) && studio_device(src) && can_patch(next.actors,wire.source+1,wire.target) {
            dst.patch_source = wire.source+1
            if src.flags & archive.PANEL_KEYS == 0 {
                for tap in 1..=faceplate.TAPS {
                    if !tap_used(next.actors,wire.source+1,u32(tap)) {
                        dst.via,dst.tap = wire.source+1,u32(tap)
                        break
                    }
                }
            }
        }
    }
    for ref in next.actors {
        a := actor_at(ref)
        if !studio_device(a) { continue }
        for inlet in 0..=input_count(a) {
            boards[a.port].authored_patch[inlet] = route(next.actors,a,inlet)
        }
    }
    board = &offline_board
    if board_io.controller >= 0 { board = boards[actor_at(next.actors[board_io.controller]).port] }
}
