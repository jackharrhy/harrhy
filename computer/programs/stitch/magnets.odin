package stitch

import cv "shared:canvas"
import "shared:graph"
import "shared:studio"
import "computer:pins"

Magnet :: struct {
    hit: Hit,
    pos: cv.Point,
    handle, epoch:u32,
}
magnet: Magnet

socket_position :: proc(h:Hit) -> cv.Point {
    if h.kind==HIT_PIN_IN || h.kind==HIT_PIN_OUT {
        w:=&wins[h.a]
        return {w.card_x+(w.card_w if h.kind==HIT_PIN_OUT else 0),pin_y(w,h.b)}
    }
    return {(h.x0+h.x1)*0.5,(h.y0+h.y1)*0.5}
}

can_land :: proc(h:Hit) -> bool {
    if cap_kind==CAP_WIRE_DRAG {
        if cap_target>=u32(len(wins)) || h.a>=u32(len(wins)) {return false}
        a,b,s,t:=cap_target,h.a,wire_drag_pin,h.b
        if is_output(a,s) {
            if h.kind!=HIT_PIN_IN {return false}
        } else {
            if h.kind!=HIT_PIN_OUT {return false}
            a,b,s,t=b,a,t,s
        }
        src,dst,ok:=cart_ports(a,s,b,t)
        return ok && graph.accepts(&diagram,src,dst)
    }
    src:=drag_source()
    switch h.kind {
    case HIT_RETURN: return can_patch(src,module_port(false,int(h.a)))
    case HIT_FIELD_IN: return can_patch(src,field_port(int(h.a),int(h.b),false))
    case HIT_PIN_IN:
        if cap_kind!=CAP_AUDIO || src.socket!=studio.STEREO || pins.kind(pins.AUDIO,h.b)!=.Audio {return false}
        if has_return(h.a) {
            j,ok:=pins.lookup(pin_layout(h.a),"monitors")
            if !ok || pins.input(pin_layout(h.a),j)!=h.b {return false}
        }
        return graph.accepts(&diagram,src,{cart_nodes[h.a],int(h.b/16),.Audio,false})
    }
    return false
}

same_pin :: proc(a,b:Hit) -> bool {return a.kind==b.kind && a.a==b.a && a.b==b.b}
is_pin :: proc(h:Hit) -> bool {
    return h.kind==HIT_PIN_IN || h.kind==HIT_PIN_OUT || h.kind==HIT_FIELD_IN || h.kind==HIT_RETURN || h.kind==HIT_JACK || h.kind==HIT_FIELD_OUT
}

// Input hit boxes can include a whole label. Distance is always measured
// from the physical socket. An explicit incompatible hit blocks redirection.
resolve_pin :: proc(x,y:f32) -> ^Hit {
    previous:=magnet
    magnet={}
    direct:=find_top_hit(x,y)
    if direct!=nil && direct.kind!=HIT_DESK_BG && direct.kind!=HIT_WIN_CONTENT && !is_pin(direct^) {return direct}
    if !build_diagram() {return nil}
    best:=f32(1e9)
    for i:=hit_count;i>0;i-=1 {
        h:=hits[i-1]
        if !is_pin(h) {continue}
        exact:=direct!=nil && is_pin(direct^)
        if exact && !same_pin(direct^,h) {continue}
        pos:=socket_position(h)
        latched:=same_pin(h,previous.hit)
        score:=cv.magnet_score(pos-[2]f32{x,y},latched)
        if exact {score= -10}
        if score>=best {continue}
        if actual:=find_top_hit(pos.x,pos.y);actual==nil || !same_pin(actual^,h) {continue}
        if !can_land(h) {continue}
        m:=Magnet{hit=h,pos=pos}
        if h.kind==HIT_PIN_IN || h.kind==HIT_PIN_OUT {
            m.handle,m.epoch=wins[h.a].handle,wins[h.a].epoch
            if latched && (m.handle!=previous.handle || m.epoch!=previous.epoch) {return nil}
        }
        best,magnet=score,m
        if exact {break}
    }
    if magnet.hit.kind!=0 {return &magnet.hit}
    if direct!=nil && is_pin(direct^) {return nil}
    return direct
}

lead_tip :: proc() -> (f32,f32) {
    if magnet.hit.kind!=0 {return magnet.pos.x,magnet.pos.y}
    return mouse_x,mouse_y
}
