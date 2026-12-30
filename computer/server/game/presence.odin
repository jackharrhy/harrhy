package game

import "core:math"
import "core:time"
import n "../../core/network"
import w "../../core/wasm"

TRAVEL :: 0x5452564c
Portal :: struct {
    touching, inside: bool,
    destination: [dynamic]byte,
}

// Preserve occupancy across a seat handoff, but never the departing user's
// pending trip. A body still standing in the gateway must step out first.
portal_contacts :: proc(seats: []Hosted_Seat, tx: []byte) {
    cursor: int
    for {
        e,more,valid := w.next_event(tx,&cursor)
        if !valid || !more { break }
        if e.id != TRAVEL || e.target == 0 || int(e.target) > len(seats) || len(e.data) == 0 { continue }
        seat := &seats[e.target-1]
        gate := &seat.gate
        if gate.touching { continue }
        gate.touching = true
        if seat.connected && !gate.inside && len(gate.destination) == 0 {
            append(&gate.destination,..e.data)
        }
    }
    for &seat in seats {
        seat.gate.inside,seat.gate.touching = seat.gate.touching,false
    }
}

PRESENCE :: 0x50524553
NAME :: 0x4e414d45
Earshot :: struct {
    sequence: u32,
    origin: [3]f32,
    positioned: bool,
    last, listening: time.Tick,
}

reset_earshot :: proc(seat: ^Hosted_Seat, connected: bool) {
    clear(&seat.gate.destination)
    seat.name = {}
    seat.connected = connected
    seat.ear = {}
}

presence :: proc(s: ^Authority, peer: ^n.Peer, m: n.Message) -> n.Message {
    seats := s.hosted.seats
    if m.status != .OK || peer.player == 0 || peer.player != m.player || int(m.player) > len(seats) ||
       !seats[m.player-1].connected || s.world.members[m.player].generation != peer.generation {
        return {status=.Denied}
    }
    r := n.Message{kind=.Read, action=m.action, player=m.player, subject=m.subject}
    r.revision = s.hosted.roster
    gate := &seats[m.player-1].gate
    if m.action == TRAVEL {
        if int(m.subject) >= len(gate.destination) { return {status=.Malformed} }
        r.argument = u32(len(gate.destination))
        count := copy(r.digest[:],gate.destination[m.subject:])
        if int(m.subject)+count == len(gate.destination) { clear(&gate.destination) }
    } else if m.action == NAME {
        if int(m.subject) >= len(seats) { return {status=.Malformed} }
        seat := &seats[m.subject]
        if m.argument > 0 {
            if m.subject != peer.player-1 || int(m.argument) > len(seat.name) { return {status=.Denied} }
            name := m.digest
            for c in name[:m.argument] {
                if c < 32 || c > 126 { return {status=.Malformed} }
            }
            seat.name = {}
            copy(seat.name[:],name[:m.argument])
            s.hosted.roster += 1
        }
        r.digest = seat.name
    } else {
        if int(m.subject) >= len(seats) { return {status=.Malformed} }
        r.argument = u32(len(seats))
        r.sequence = u64(len(gate.destination))
        for seat,i in seats[m.subject:][:min(len(r.digest), len(seats)-int(m.subject))] {
            r.digest[i] = u8(seat.connected)
        }
    }
    return r
}

// Only a committed FBS1 state can place a speaker. The envelope has
// already been stripped by world_event. Never accept positions from media.
locate :: proc(seats: []Hosted_Seat, frame: n.World_Frame) {
    for &seat,i in seats {
        seat.ear.positioned = false
        if seat.connected {
            seat.ear.origin, seat.ear.positioned = n.listener_origin(frame,i,len(seats))
        }
    }
}

gain :: proc(from, to: ^Hosted_Seat) -> f32 {
    if !from.connected || !to.connected || !from.ear.positioned || !to.ear.positioned { return 0 }
    d := from.ear.origin - to.ear.origin
    d2 := d.x*d.x + d.y*d.y + d.z*d.z
    if !(d2 < 16*16) { return 0 }
    return min(1,(16-math.sqrt(d2))/14)
}

// Connection identity is the only source of player and generation. Empty
// pulses renew a listener. A delayed sample can never overwrite newer audio.
current_seat :: proc(s:^Authority,peer:n.Peer) -> ^Hosted_Seat {
    if peer.player==0 || int(peer.player)>len(s.hosted.seats) ||
       peer.generation!=s.world.members[peer.player].generation {return nil}
    seat:=&s.hosted.seats[peer.player-1]
    return seat if seat.connected else nil
}

voice_input :: proc(s:^Authority,peer:n.Peer,bytes:[]byte,now:time.Tick) -> bool {
    me:=current_seat(s,peer)
    if me==nil {return false}
    seq:=n.speech_sequence(bytes)
    if seq<=me.ear.sequence {return false}
    me.ear.sequence=seq
    me.ear.listening=now
    if len(bytes)!=len(n.Speech) || time.tick_diff(me.ear.last,now)<10*time.Millisecond {return false}
    me.ear.last=now
    return true
}

voice_level :: proc(s:^Authority,speaker,listener:n.Peer,now:time.Tick) -> f32 {
    from,to:=current_seat(s,speaker),current_seat(s,listener)
    if from==nil || to==nil || from==to || time.tick_diff(to.ear.listening,now)>250*time.Millisecond {return 0}
    return gain(from,to)
}
