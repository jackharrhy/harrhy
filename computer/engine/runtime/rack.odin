package simulation

import "engine:archive"
import "computer:draw"
import "computer:vector/faceplate"

// A lead is held by its source, independent of where the module is seated.
// Zero is the empty hand. Both handles expire at room installation.
lead, grip, finger: u32

studio_device :: proc(a: ^Actor) -> bool {
    return a.kind == .Board && a.flags & archive.STUDIO != 0
}

midi_source :: proc(a: ^Actor) -> bool {
    return a.flags & (archive.PANEL_KEYS|archive.PANEL_TRACK) != 0
}

cv_sender :: proc(a:^Actor) -> bool { return a.flags & archive.PANEL_MIXER != 0 && a.flags & 0xffff0000 == archive.CV_SEND }
cv_receiver :: proc(a:^Actor) -> bool { return a.flags & archive.PANEL_MIXER != 0 && a.flags & 0xffff0000 == archive.CV_RECEIVE }

// Follow the upstream channel through a passive mult. Its output socket
// number belongs to the mult, not to the sequencer.
source_tap :: proc(actors: []Thing_Id,via,tap:u32) -> u32 {
    node, result := via,tap
    for _ in actors {
        if node == 0 { break }
        a := actor_at(actors[node-1])
        if a.split_from == 0 { break }
        node,result = a.split_from,a.split_tap
        if result == 0 { break }
    }
    return result
}

compatible :: proc(src,dst: ^Actor,tap:u32) -> bool {
    if src == dst || src.flags & archive.PANEL_MONITOR != 0 || midi_source(dst) { return false }
    if cv_sender(src) || cv_receiver(dst) { return cv_sender(src) && cv_receiver(dst) }
    if src.flags & archive.PANEL_TRACK != 0 && src.flags & archive.PANEL_CHANNELS != 0 && src.flags & archive.PANEL_INSERTS == 0 {
        if tap == 0 { return dst.flags & (archive.PANEL_SUM|archive.PANEL_FX|archive.PANEL_MONITOR) != 0 }
        return dst.flags & (archive.PANEL_SYNTH|archive.PANEL_MIXER) != 0
    }
    if src.flags & archive.PANEL_TRACK != 0 && dst.flags & archive.PANEL_SUM != 0 { return true }
    if src.flags & archive.PANEL_TRACK != 0 && src.flags & archive.PANEL_INSERTS != 0 && dst.flags & archive.PANEL_FX != 0 { return true }
    return midi_source(src) == (dst.flags & (archive.PANEL_SYNTH|archive.PANEL_MIXER) != 0)
}

rear_bus :: proc(a: ^Actor) -> bool {
    if a.flags & archive.PANEL_WALL != 0 { return a.flags & archive.PANEL_TRACK == 0 && !cv_sender(a) }
    return a.flags & (archive.PANEL_TRACK|archive.PANEL_SUM) != 0
}
rear_out :: proc(a:^Actor) -> bool { return rear_bus(a) || a.flags & archive.PANEL_TRACK != 0 }
rear_in :: proc(a: ^Actor) -> bool {
    if a.flags & archive.PANEL_WALL != 0 { return a.flags & (archive.PANEL_SUM|archive.PANEL_FX) != 0 }
    return a.flags & (archive.PANEL_MIXER|archive.PANEL_SYNTH|archive.PANEL_MONITOR) != 0
}

jack_pos :: proc(a: ^Actor,output: bool,ch := 0) -> Vec {
    p := (a.lo+a.hi)*0.5+a.offset
    right := Vec{a.axis.z,0,-a.axis.x}
    if a.flags & archive.PANEL_MONITOR != 0 { return p-right*0.42-a.axis*0.91-Vec{0,0.45,0} }
    if a.flags & archive.PANEL_KEYS != 0 { return p+right*0.42-a.axis*0.405-Vec{0,0.145,0} }
    x := f32(faceplate.mix_x(ch)) if !output && a.flags & archive.PANEL_SUM != 0 else f32(output ? -0.42 : 0.42)
    if output ? rear_out(a) : rear_in(a) { return p-right*x-a.axis*0.625+Vec{0,0.05,0} }
    return p+right*x+a.axis*0.09+Vec{0,faceplate.JACK_Y-1.65,0}
}

input_count :: proc(a: ^Actor) -> int { return a.flags & archive.PANEL_SUM != 0 ? 4 : 1 }
input_at :: proc(a: ^Actor,ch: int) -> ^Patch { return ch == 0 ? &a.primary : &a.returns[ch-1] }

unplug :: proc(a: ^Actor,ch := 0) {
    if a.flags & (archive.PANEL_SYNTH|archive.PANEL_MIXER) != 0 { midi(boards[a.port],0xb0,123,0) }
    boards[a.port].bus.cables[ch] = {}
    input_at(a,ch)^ = {}
}

patch_action :: proc(w: ^Actor_World,i: u32,ch := 0) {
    dst := actor_at(w.actors[i])
    input := input_at(dst,ch)
    if lead == 0 {
        if input.patch_source != 0 { lead,grip,finger = input.patch_source,input.via,input.tap; unplug(dst,ch) }
        else if dst.flags & archive.PANEL_MONITOR == 0 { lead,grip,finger = i+1,0,0 }
        return
    }
    if lead == i+1 { lead = 0; return }
    if !can_patch(w.actors,lead,i,source_tap(w.actors,grip,finger)) { return }
    if input.patch_source != 0 { unplug(dst,ch) }
    input^ = {lead,grip,finger}
    boards[dst.port].bus.cables[ch] = {}
    lead = 0
}

// Mark every node upstream of source, following every mixer channel.
// A visited flag per actor keeps this bounded even for a malformed graph.
can_patch :: proc(actors: []Thing_Id,source,i: u32,tap:u32 = 0) -> bool {
    if !compatible(actor_at(actors[source-1]),actor_at(actors[i]),tap) { return false }
    for ref in actors { actor_at(ref).visited = false }
    actor_at(actors[source-1]).visited = true
    changed := true
    for changed {
        changed = false
        for ref in actors {
            a := actor_at(ref)
            if !a.visited { continue }
            for ch in 0..<input_count(a) {
                p := input_at(a,ch)
                cursor := p.patch_source if p.via == 0 else split_root(actors,p.via)
                if cursor == 0 { continue }
                if cursor == i+1 { return false }
                prev := actor_at(actors[cursor-1])
                if !prev.visited { prev.visited,changed = true,true }
            }
        }
    }
    return true
}

unplugged_at: Vec

touch_jack :: proc(w: ^Actor_World,i: u32,eye,ray: Vec) -> bool {
    unplugged_at = {}
    a := actor_at(w.actors[i])
    pad := Vec{0.09,0.09,0.09}
    behind := dot(eye-rack_center(a)-a.offset,a.axis)<0
    if behind == rear_bus(a) && a.flags & (archive.PANEL_KEYS|archive.PANEL_MONITOR) == 0 {
        for tap in 0..=faceplate.TAPS {
            if tap == 0 && a.flags & archive.PANEL_TRACK != 0 { continue }
            p := mult_pos(a,u32(tap))-eye
            if trace_bounds(p-pad,p+pad,ray,2.9) >= 2.9 { continue }
            if tap == 0 { feed_splitter(w.actors,i+1) }
            else { take_tap(w.actors,i+1,u32(tap)) }
            return true
        }
    }
    for output in ([2]bool{true,false}) {
        if output && a.flags & archive.PANEL_MONITOR != 0 || !output && midi_source(a) { continue }
        if behind != (output ? rear_out(a) || a.flags & archive.PANEL_KEYS != 0 : rear_in(a)) { continue }
        if !output {
            for ch in 0..<input_count(a) {
                p := jack_pos(a,false,ch)-eye
                if trace_bounds(p-pad,p+pad,ray,2.9) < 2.9 {
                    if lead == 0 { unplugged_at = p+eye }
                    patch_action(w,i,ch)
                    return true
                }
            }
            continue
        }
        p := jack_pos(a,output)-eye
        if trace_bounds(p-pad,p+pad,ray,2.9) >= 2.9 { continue }
        lead,grip,finger = lead == i+1 ? 0 : i+1,0,0
        return true
    }
    return false
}

drop_lead :: proc() {
    origin := unplugged_at
    unplugged_at = {}
    if lead == 0 { return }
    w := frame_world()
    eye,ray := player_eye(),player_gaze()
    // Cabinet bounds overlap the sight line to neighbouring faceplates.
    // Pick the nearest socket itself, stopping at solid room geometry.
    best := f32(2.9)
    obstacle: Hit
    if trace(&w.scene,eye,ray*best,&obstacle) { best *= obstacle.t }
    target,channel := -1,-1
    pad := Vec{0.10,0.10,0.10}
    for ref,i in w.actors {
        a := actor_at(ref)
        if a.gone || !studio_device(a) || midi_source(a) || u32(i)+1 == lead { continue }
        behind := dot(eye-rack_center(a)-a.offset,a.axis)<0
        for ch in -1..<input_count(a) {
            p: Vec
            if ch < 0 {
                if behind != rear_bus(a) || a.flags & archive.PANEL_MONITOR != 0 { continue }
                p = mult_pos(a,0)
            } else {
                if behind != rear_in(a) { continue }
                p = jack_pos(a,false,ch)
            }
            if length(p-origin)<0.01 { continue }
            t := trace_bounds(p-eye-pad,p-eye+pad,ray,best)
            if t < best { best,target,channel = t,i,ch }
        }
    }
    if target < 0 { return }
    if channel < 0 { feed_splitter(w.actors,u32(target)+1) }
    else { patch_action(&w,u32(target),channel) }
}

// A bay belongs to the metalwork. A module may be in any bay or loose.
// Offsets are committed only on drop, so cancelling never rewires the room.
Rack_Hand :: struct {
    origin, shift: Vec,
    active, whole, legal, snap: bool,
}
hand: Rack_Hand

rack_center :: proc(a: ^Actor) -> Vec { return (a.lo+a.hi)*0.5 }
rackable :: proc(a: ^Actor) -> bool { return a.kind == .Board && a.flags & archive.RACKABLE != 0 }

put_back :: proc(actors: []Thing_Id, commit := false) {
    if !hand.active { return }
    for ref in actors {
        a := actor_at(ref)
        if !rackable(a) { continue }
        if !commit {
            if a.lifting { a.offset -= hand.shift }
            if a.lifting_bay { a.bay -= hand.shift }
        }
        a.lifting,a.lifting_bay = false,false
    }
    hand = {}
}

lift_rack :: proc(w: ^Actor_World,a: ^Actor,whole: bool) {
    hand = {active=true,whole=whole,origin=rack_center(a)+(whole ? a.bay : a.offset)}
    lead,grip,finger = 0,0,0
    release_notes()
    if !whole { a.lifting = true; return }
    a.lifting_bay = true
    // Collect a continuous row of bolted bays, including empty bays.
    changed := true
    for changed {
        changed = false
        for ref in w.actors {
            b := actor_at(ref)
            if !b.lifting_bay { continue }
            p := rack_center(b)+b.bay
            for other in w.actors {
                m := actor_at(other)
                if !rackable(m) || dot(b.axis,m.axis)<0.999 { continue }
                c := rack_center(m)
                if length(c+m.offset-p)<0.025 { m.lifting = true }
                d := c+m.bay-p
                if !m.lifting_bay && abs(d.y)<0.025 && abs(dot(d,b.axis))<0.025 && abs(length(d)-1.4)<0.025 {
                    m.lifting_bay,changed = true,true
                }
            }
        }
    }
}

rack_place :: proc(w: ^Actor_World,eye,ray: Vec) {
    hit: Hit
    surface := trace(&w.scene,eye,ray*4.5,&hit)
    hand.snap,hand.legal = false,surface && hit.normal.y>0.95
    target := eye+ray*1.85-Vec{0,0.70,0}
    if hand.legal { target = hit.p+Vec{0,0.393,0} }
    if !hand.whole {
        best := min(3.2,hit.t*4.5)
        for ref in w.actors {
            a := actor_at(ref)
            if !rackable(a) { continue }
            p := rack_center(a)+a.bay
            r := Vec{0.65,0.43,0.24}
            t := trace_bounds(p-r-eye,p+Vec{r.x,1.29,r.z}-eye,ray,best)
            if t < best { target,best,hand.snap,hand.legal = p,t,true,true }
        }
    }
    delta := target-hand.origin
    for ref in w.actors {
        a := actor_at(ref)
        if !a.lifting && !a.lifting_bay { continue }
        p := rack_center(a)+(a.lifting_bay ? a.bay : a.offset)+delta-hand.shift
        right := Vec{a.axis.z,0,-a.axis.x}
        if hand.legal && !hand.snap {
            // Both feet need supporting material. Avoid placement through walls.
            for sign in ([2]f32{-1,1}) {
                foot := p+right*(0.58*sign)
                support: Hit
                if !trace(&w.scene,foot,{0,-0.46,0},&support) ||
                   abs(support.p.y-p.y+0.393)>0.035 || support.normal.y<0.95 ||
                   trace(&w.scene,foot,{0,1.28,0},&support) { hand.legal = false }
            }
        }
        for other in w.actors {
            b := actor_at(other)
            if !rackable(b) { continue }
            for shell in ([2]bool{true,false}) {
                if shell && b.lifting_bay || !shell && b.lifting { continue }
                d := rack_center(b)+(shell ? b.bay : b.offset)-p
                if shell && hand.snap && length(d)<0.025 && dot(a.axis,b.axis)>0.999 { continue }
                if abs(dot(d,right))<1.36 && abs(d.y)<1.63 && abs(dot(d,a.axis))<0.95 { hand.legal = false }
            }
        }
    }
    if !hand.legal {
        // Keep the load between the player and any obstruction, above the floor.
        p := eye+ray*min(1.3,max(0.4,hit.t*4.5-0.62))
        p.y = max(eye.y-0.86,p.y-0.58)
        delta = p-hand.origin
    }
    for ref in w.actors {
        a := actor_at(ref)
        if a.lifting { a.offset += delta-hand.shift }
        if a.lifting_bay { a.bay += delta-hand.shift }
    }
    hand.shift = delta
}

rack_grab :: proc(w: ^Actor_World,eye,ray: Vec,click: bool) -> cstring {
    if hand.active {
        rack_place(w,eye,ray)
        if !hand.legal { return "Find a clear surface    Right click to return" }
        slot := hand.snap
        if click { put_back(w.actors,true) }
        return slot ? "Click to seat in empty bay" : "Click to set down"
    }
    if lead != 0 { return nil }
    obstacle: Hit
    best := f32(2.9)
    if trace(&w.scene,eye,ray*best,&obstacle) { best *= obstacle.t }
    chosen: ^Actor
    whole := false
    for ref in w.actors {
        a := actor_at(ref)
        if !rackable(a) { continue }
        right := Vec{a.axis.z,0,-a.axis.x}
        for side in -1..=1 {
            p := rack_center(a)-eye
            r := Vec{0.255,0.058,0.068}
            if side == 0 {
                p += a.offset+a.axis*0.19-Vec{0,0.06,0}
                r = {abs(right.x)*0.255+abs(a.axis.x)*0.068,0.058,abs(right.z)*0.255+abs(a.axis.z)*0.068}
            } else {
                p += a.bay+right*(0.64*f32(side))+a.axis*0.207+Vec{0,0.39,0}
                r = {0.053,0.206,0.053}
            }
            t := trace_bounds(p-r,p+r,ray,best)
            if t<best { best,chosen,whole = t,a,side!=0 }
        }
    }
    if chosen == nil { return nil }
    if click { lift_rack(w,chosen,whole) }
    return whole ? "Lift patched rack" : "Pull module"
}

Wheels :: struct {
    slot: u32,
    body: u64,
    handle: Vec,
    reach: f32,
    grabbed: bool,
}
wheels: Wheels

keyboard_box :: proc(a: ^Actor) -> (Vec,Vec) {
    p := rack_center(a)+a.offset-Vec{0,0.50,0}
    half := (a.hi-a.lo)*0.5
    half.y = 0.74
    return p,half
}

wheel_grip :: proc(a: ^Actor,eye,ray: Vec) -> f32 {
    right := Vec{a.axis.z,0,-a.axis.x}
    for side in ([2]f32{-1,1}) {
        h := rack_center(a)+a.offset+right*(side*0.91)+a.axis*0.517-Vec{0,0.10,0}-eye
        pad := Vec{0.11,0.085,0.11}
        t := trace_bounds(h-pad,h+pad,ray,2.9)
        if t<2.9 { return t }
    }
    return 0
}

rack_hint :: proc(w: ^Actor_World,i: u32) -> cstring {
    a := actor_at(w.actors[i])
    if lead != 0 {
        if lead == i+1 { return "Click OUT to cancel" }
        if !can_patch(w.actors,lead,i,source_tap(w.actors,grip,finger)) { return "Incompatible jack    Right click to cancel" }
        return "Click or release over IN"
    }
    if rackable(a) && !rear_bus(a) && player_gaze().y > 0.25 {
        if a.flags & archive.PANEL_TRACK != 0 { return "MIDI OUT    Drag a channel to MIDI IN" }
        return "MULT    Click a tap to split    IN to repatch"
    }
    if a.flags & archive.PANEL_KEYS != 0 {
        if wheels.grabbed { return "Release to brake" }
        if wheel_grip(a,player_eye(),player_gaze())>0 { return "Hold to wheel keyboard" }
        return "Play keys    Gold grips to move"
    }
    if a.flags & archive.PANEL_MONITOR != 0 { return a.patch_source == 0 ? "Speaker   /   No input" : "Speaker    Rear XLR input" }
    if a.patch_source != 0 { return "Pull gold tab    Side grip lifts rack" }
    return "Click OUT to patch    Pull gold tab"
}

mult_pos :: proc(a: ^Actor,tap: u32) -> Vec {
    p := (a.lo+a.hi)*0.5+a.offset
    right := Vec{a.axis.z,0,-a.axis.x}
    if rear_bus(a) { return p-right*f32(faceplate.socket_x(int(tap)))-a.axis*0.625+Vec{0,0.32,0} }
    return p+right*f32(faceplate.socket_x(int(tap)))+a.axis*0.09+Vec{0,faceplate.MULT_Y-1.65,0}
}

tap_used :: proc(actors: []Thing_Id,bank,tap: u32) -> bool {
    for ref in actors {
        a := actor_at(ref)
        if a.split_from == bank && a.split_tap == tap { return true }
        for ch in 0..<input_count(a) {
            p := input_at(a,ch)
            if p.via == bank && p.tap == tap { return true }
        }
    }
    return false
}

// Resolve passive branches at patch time. They neither add a tick of
// latency nor run another copy of the source DSP.
split_root :: proc(actors: []Thing_Id,bank: u32) -> u32 {
    node := bank
    for _ in actors {
        a := actor_at(actors[node-1])
        if a.split_from == 0 { return a.flags & archive.PANEL_MONITOR == 0 ? node : 0 }
        if a.split_tap == 0 { return a.split_from }
        node = a.split_from
    }
    return 0
}

take_tap :: proc(actors: []Thing_Id,bank,tap: u32) {
    if lead != 0 { lead = 0; return }
    if tap_used(actors,bank,tap) { return }
    lead,grip,finger = split_root(actors,bank),bank,tap
}

feed_splitter :: proc(actors: []Thing_Id,bank: u32) {
    a := actor_at(actors[bank-1])
    old,old_tap := a.split_from,a.split_tap
    if lead == 0 && old == 0 { return }
    if grip == bank && lead != 0 { return }
    if lead == 0 || lead == bank && grip == 0 { a.split_from,a.split_tap = 0,0 }
    else { a.split_from,a.split_tap = grip == 0 ? lead : grip,finger }
    if lead != 0 && split_root(actors,bank) == 0 {
        a.split_from,a.split_tap = old,old_tap
        return
    }
    boards[a.port].bus.cables[4] = {}
    // Resolve the whole fan-out before changing any downstream source.
    for ref,i in actors {
        dst := actor_at(ref)
        for ch in 0..<input_count(dst) {
            p := input_at(dst,ch)
            if p.via == 0 { continue }
            root := split_root(actors,p.via)
            if root != 0 && !can_patch(actors,root,u32(i),source_tap(actors,p.via,p.tap)) {
                a.split_from,a.split_tap = old,old_tap
                return
            }
        }
    }
    for ref in actors {
        dst := actor_at(ref)
        for ch in 0..<input_count(dst) {
            p := input_at(dst,ch)
            if p.via == 0 { continue }
            root := split_root(actors,p.via)
            if root != p.patch_source && dst.flags & archive.PANEL_SYNTH != 0 { midi(boards[dst.port],0xb0,123,0) }
            p.patch_source = root
            if root == 0 { p^ = {} }
        }
    }
    lead = 0
}

// One pinned chain per destination. The installed span plus a service loop
// sets a lead's length once, independently of the display refresh rate.
Cord :: struct {
    length, paid: f32,
    now, prev: [7]Vec,
}

drape :: proc(c: ^Cord,start,end: Vec,slack: f32,face: Vec,floor: f32,permanent: bool) -> bool {
    span := length(end-start)
    if c.length == 0 {
        c.length = span+slack
        c.paid = span + min(slack,0.12)
        for &p,i in c.now { p = start+(end-start)*(f32(i)/6) }
        c.prev = c.now
    }
    if span > c.length+0.04 && permanent { return false }
    c.now[0],c.now[6] = start,end
    // Retract excess behind the strain relief without stretching past the plug.
    desired := min(c.length,span+min(slack,0.08+0.12*span))
    c.paid += clamp(desired-c.paid,-1.8*DT,3.6*DT)
    link := max(span,c.paid)/6
    for i in 1..<6 {
        p := c.now[i]
        c.now[i] += (p-c.prev[i])*0.958-Vec{0,9.81*DT*DT,0}
        c.prev[i] = p
    }
    for _ in 0..<6 {
        for k in 0..<6 {
            d := c.now[k+1]-c.now[k]
            dist := length(d)
            if dist < 0.00001 { continue }
            push := d*((dist-link)/dist)
            if k>0 { c.now[k] += push*(k==5 ? 1 : 0.5) }
            if k<5 { c.now[k+1] -= push*(k==0 ? 1 : 0.5) }
        }
        for i in 1..<6 {
            t := f32(i)/6
            p := &c.now[i]
            p.y = max(p.y,floor)
            // Keep the bend outside the faceplate and clear the knob caps.
            skin := start+(end-start)*t
            p^ += face*max(0,0.48*t*(1-t)-dot(p^-skin,face))
        }
    }
    return true
}

hand_cord: Cord
hand_source: u32

plug_tip :: proc() -> Vec {
    return player_eye()+player_gaze()*0.58-Vec{0,0.045,0}
}

step_cords :: proc(actors: []Thing_Id) {
    if lead!=hand_source || lead==0 {
        hand_cord = {}
        hand_source = lead
    }
    if lead>0 && lead<=u32(len(actors)) {
        anchor := jack_pos(actor_at(actors[lead-1]),true)
        if grip!=0 { anchor = mult_pos(actor_at(actors[grip-1]),finger) }
        tip := plug_tip()
        hand_cord.length = max(hand_cord.length,length(tip-anchor)+0.075)
        if hand_cord.paid==0 { hand_cord.length=0 }
        drape(&hand_cord,anchor,tip,0.36,{},player_eye().y-1.92,false)
    }
    for ref,i in actors {
        dst := actor_at(ref)
        if !studio_device(dst) { continue }
        cables := &boards[dst.port].bus.cables
        for ch in 0..=input_count(dst) {
            feed := ch == input_count(dst)
            idx := feed ? 4 : ch
            branch := Patch{dst.split_from,dst.split_from,dst.split_tap} if feed else input_at(dst,ch)^
            if branch.patch_source == 0 { cables[idx] = {}; continue }
            src := actor_at(actors[(branch.via==0 ? branch.patch_source : branch.via)-1])
            p := jack_pos(src,true) if branch.tap==0 else mult_pos(src,branch.tap)
            q := mult_pos(dst,0) if feed else jack_pos(dst,false,ch)
            speaker := dst.flags & archive.PANEL_MONITOR != 0
            keys := src.flags & archive.PANEL_KEYS != 0
            slack := f32(0.16+0.10*length(q-p))
            if keys { slack = 2.1 }
            if speaker { slack = 3.5 }
            front := -dst.axis if (feed ? rear_bus(dst) : rear_in(dst)) else dst.axis
            // Retain front patch cords above the top of the displays.
            floor := min(p.y,q.y)-0.115
            if keys { floor = p.y-1.07; front = {} }
            if speaker { floor = dst.lo.y-0.374 }
            if !drape(&cables[idx],p,q,slack,front,floor,!src.lifting && !dst.lifting) {
                if feed {
                    // Dropping a feed returns this multiple to its local source.
                    saved := [3]u32{lead,grip,finger}
                    lead,grip,finger = 0,0,0
                    feed_splitter(actors,u32(i)+1)
                    lead,grip,finger = saved[0],saved[1],saved[2]
                } else { unplug(dst,ch) }
            }
        }
    }
}

// Render at a finer spacing than the physical chain. Keep straight plug
// barrels along each socket normal, even while the hanging span moves.
lead_segment :: proc(batch:^draw.Batch,a,b:Vec,width:f32,color:u32) {
    delta := b-a
    d := max(0.0001,length(delta))
    n := delta/d
    it := draw.instance((a+b)*0.5)
    it.scale = {width,width,d+width*0.22}
    it.tint = color
    q := sqrt(max(0,2+2*n.z))
    if q<0.0001 { it.rot = {0,1,0,0} }
    else { it.rot = {-n.y/q,n.x/q,0,q*0.5} }
    draw.push(batch,it)
}

sleeve_curve :: proc(batch:^draw.Batch,path:[7]Vec,steps:int,width:f32,tint:u32) {
    prev := path[0]
    for i in 1..=steps {
        u := f32(i)*6/f32(steps)
        k := min(5,int(u))
        t := u-f32(k)
        p0,p1,p2,p3 := path[max(0,k-1)],path[k],path[k+1],path[min(6,k+2)]
        next := p1+0.5*t*((p2-p0)+t*((2*p0-5*p1+4*p2-p3)+t*(3*(p1-p2)+p3-p0)))
        lead_segment(batch,prev,next,width,tint)
        prev = next
    }
}

draw_lead :: proc(r: draw.Ring,id: u32,options: draw.Options,start,end: Vec,tint: u32,lane: u32 = 0,held := false,cord: ^Cord = nil,exit:Vec={0,0,1},entry:Vec={0,0,1}) -> bool {
    span := length(end-start)
    if span<0.005 { return true }
    a,b := start+exit*0.098,end+entry*0.098
    path: [7]Vec
    for &p,i in path {
        t := f32(i)/6
        shape := 4*t*(1-t)
        p = a+(b-a)*t
        if cord!=nil && cord.length>0 {
            p += (cord.now[i]-(start+(end-start)*t))*0.68
        } else {
            p.y -= shape*(held ? min(0.33,span*0.2) : min(0.1,span*0.12))
        }
        p += (exit+entry)*(shape*(0.032+0.013*f32(lane)))
    }
    if !bind_material(r,0,options) { return false }
    steps := clamp(int(span*12)+9,12,42)
    batch,ok := scene_batch(r,id,u32(steps+6),0,options)
    if !ok { return false }
    for side in 0..<2 {
        base := start if side==0 else end
        axis := exit if side==0 else entry
        lead_segment(&batch,base,base+axis*0.044,0.059,held && side==1 ? 0xffbad0d9 : 0xff302d29)
        lead_segment(&batch,base+axis*0.044,base+axis*0.059,0.055,tint)
        lead_segment(&batch,base+axis*0.059,base+axis*0.098,0.035,0xff353332)
    }
    sleeve_curve(&batch,path,steps,0.018,tint)
    return draw.finish(&batch)==.None
}

// Reserve the worst valid route for each connected input. A plug may
// move between a short lead and two floor tails during the same tick.
patch_reserve :: proc(actors: []Thing_Id) -> (u64,u32) {
    leads := u32(lead!=0)
    for ref in actors {
        a:=actor_at(ref)
        if !studio_device(a) { continue }
        if has_deck(a) { leads+=3+u32(len(card_seats))+workspace.outlets+workspace.bus_count } // bays and player hands
        if a.split_from!=0 { leads+=1 }
        if a.split_from==0 && a.flags & (archive.PANEL_KEYS|archive.PANEL_MONITOR)==0 { leads+=1 }
        for ch in 0..<input_count(a) {
            if input_at(a,ch).patch_source!=0 { leads+=1 }
        }
    }
    // Material + batch headers, then at most two 32-instance tails.
    return u64(leads)*(128+64*48),2*leads
}

patch_cords :: proc(r: draw.Ring,v: ^Room_View,id,slot: u32,options: draw.Options) -> bool {
    src := actor_at(v.actors[slot])
    start := jack_pos(src,true)
    out_axis := -src.axis if rear_bus(src) || src.flags & archive.PANEL_KEYS!=0 else src.axis
    tint := faceplate.CV if cv_sender(src) else faceplate.MIDI if midi_source(src) else faceplate.AUDIO
    if src.flags & (archive.PANEL_KEYS|archive.PANEL_MONITOR|archive.PANEL_TRACK) == 0 && src.split_from == 0 && (tap_used(v.actors,slot+1,1) || tap_used(v.actors,slot+1,2) || tap_used(v.actors,slot+1,3) || tap_used(v.actors,slot+1,4)) {
        if !draw_lead(r,id,options,start,mult_pos(src,0),tint,exit=out_axis,entry=out_axis) { return false }
    }
    for ref in v.actors {
        dst := actor_at(ref)
        if dst.split_from != 0 && split_root(v.actors,dst.split_from) == slot+1 && dst.split_tap != 0 ||
           dst.split_from == slot+1 && dst.split_tap == 0 {
            p := start if dst.split_tap == 0 else mult_pos(actor_at(v.actors[dst.split_from-1]),dst.split_tap)
            if !draw_lead(r,id,options,p,mult_pos(dst,0),tint,dst.split_tap,cord=&boards[dst.port].bus.cables[4],exit=out_axis,entry=rear_bus(dst) ? -dst.axis : dst.axis) { return false }
        }
        if !studio_device(dst) { continue }
        for ch in 0..<input_count(dst) {
            branch := input_at(dst,ch)
            if branch.patch_source != slot+1 { continue }
            p := start if branch.via == 0 else mult_pos(actor_at(v.actors[branch.via-1]),branch.tap)
            end := jack_pos(dst,false,ch)
            socket := src if branch.via == 0 else actor_at(v.actors[branch.via-1])
            if dst.flags & archive.PANEL_MONITOR != 0 && socket.flags & archive.PANEL_WALL != 0 { continue }
            cable := faceplate.AUDIO if dst.flags & (archive.PANEL_SUM|archive.PANEL_FX|archive.PANEL_MONITOR) != 0 else tint
            if cable == faceplate.AUDIO && (dst.flags & archive.PANEL_MONITOR != 0 || rear_bus(socket) && !rear_in(dst) || length(end-p)>5) {
                if !speaker_run(r,id,options,p,end,socket,dst,branch.tap) { return false }
            } else if !draw_lead(r,id,options,p,end,cable,branch.tap,cord=&boards[dst.port].bus.cables[ch],exit=(branch.via == 0 ? rear_out(socket) : rear_bus(socket)) || socket.flags & archive.PANEL_KEYS!=0 ? -socket.axis : socket.axis,entry=rear_in(dst) ? -dst.axis : dst.axis) { return false }
        }
    }
    if lead == slot+1 {
        p := start if grip == 0 else mult_pos(actor_at(v.actors[grip-1]),finger)
        return draw_lead(r,id,options,p,plug_tip(),src.flags & archive.PANEL_TRACK != 0 && finger == 0 ? faceplate.AUDIO : tint,held=true,cord=&hand_cord,exit=out_axis,entry= -player_gaze())
    }
    return true
}

// A floor run has two local tails. Keep front-panel jumpers against the case
// before dropping behind it, so neither tail crosses a screen or aisle.
floor_tail :: proc(batch:^draw.Batch,plug,axis:Vec,floor:f32,rear,xlr:bool,lane:u32) {
    width := f32(0.022)
    if xlr { width=0.039 }
    outward := -axis if rear else axis
    tip := plug+outward*0.105
    lead_segment(batch,plug,plug+outward*0.06,width*2.6,0xff9b9790)
    lead_segment(batch,plug+outward*0.06,tip,width*1.8,0xff242321)
    path: [7]Vec
    path[0] = tip
    if rear {
        path[1] = tip+outward*0.09-Vec{0,0.03,0}
        path[2] = tip+outward*0.17-Vec{0,0.14,0}
        path[3] = tip+outward*(0.23+0.024*f32(lane))-Vec{0,0.33,0}
    } else {
        // Front jack to a recessed feed-through. Continue at the rear.
        socket := plug-Vec{0,0.116,0}
        bend := plug+axis*0.148-Vec{0,0.058,0}
        lead_segment(batch,tip,bend,width,0xff282523)
        lead_segment(batch,bend,socket+axis*0.072,width,0xff282523)
        lead_segment(batch,socket+axis*0.072,socket,width*1.7,0xff34302c)
        lead_segment(batch,socket,socket-axis*0.018,width*2.7,0xff9a948b)
        path[0] = socket-axis*0.96
        path[1] = path[0]-axis*0.105
        path[2] = path[1]-axis*0.105-Vec{0,0.08,0}
        path[3] = path[2]-axis*0.048-Vec{0,0.18,0}
    }
    foot := path[3]-axis*0.11
    foot.y = floor+0.074
    path[4] = path[3]*0.74+foot*0.26-axis*0.09
    path[5] = path[3]*0.12+foot*0.88
    path[6] = foot
    sleeve_curve(batch,path,24,width,0xff282523)
    lead_segment(batch,foot,foot-Vec{0,0.05,0},width*2,0xff99928a)
    lead_segment(batch,foot-Vec{0,0.05,0},foot-Vec{0,0.082,0},0.15,0xff46413c)
}

speaker_run :: proc(r: draw.Ring,id: u32,options: draw.Options,p,q: Vec,src,dst: ^Actor,tap: u32) -> bool {
    if !bind_material(r,0,options) { return false }
    count := u32(56)
    if !rear_bus(src) { count+=4 }
    if !rear_in(dst) { count+=4 }
    batch,ok := scene_batch(r,id,count,0,options)
    if !ok { return false }
    xlr := dst.flags & archive.PANEL_MONITOR != 0
    floor_tail(&batch,p,src.axis,src.lo.y-0.08,rear_bus(src),xlr,tap)
    floor_tail(&batch,q,dst.axis,dst.lo.y-(xlr ? 0.40 : 0.08),rear_in(dst),xlr,tap)
    return draw.finish(&batch)==.None
}
