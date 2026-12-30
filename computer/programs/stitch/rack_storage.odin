package stitch

import "computer:pins"
import "computer:canvas"

// A map template is the immutable base of the room document. Its nodes
// have the same identities on every display, independent of who joins first.
// Apply journal rows (including deletions) over it before opening cables.
seed_project :: proc() {
    if !extend(&shared.panes,len(wins)) { return }
    for p,i in rack.ports[:rack.n] {
        w:=&wins[p]
        w.terminal=rack.nodes[i].terminal
        shared.panes[p]={0x80000000+u32(i),app_key(w.app_idx),{w.cx,w.cy},{w.cw,w.ch}}
    }
    shared.defaults=take(canvas.Change,rack.e)
    for e,i in rack.edges[:rack.e] {
        src,dst:=rack.ports[e.from],rack.ports[e.to]
        layout:=pin_layout(dst)
        kind,_:=pins.port(layout,u32(e.socket))
        pin:=pins.send(e.output) if kind==pins.AUDIO else kind
        shared.defaults[i]={u32le(shared.board),canvas.WIRE,u32le(shared.panes[dst].id),u32le(shared.panes[src].id),u32le(pin),u32le(pins.input(layout,u32(e.socket)))}
    }
    seed_terminals()
}

// A bound node also describes how to present other devices of its type.
// Give each extra jack a stable document identity, independent of slot order.
// It starts unplugged. Only the room document can add a cable to it.
seed_terminals :: proc() {
    focus:=focused_port
    defer {
        focused_port=focus
        sync_audio_focus()
    }
    for &jack in world_io[:world_count] {
        name:=canvas.socket_name(&jack)
        prototype:=u32(NO_WINDOW)
        for p in rack.ports[:rack.n] {
            if wins[p].terminal==name {prototype=NO_WINDOW;break}
            if bound:=world_socket(p); bound!=nil && bound.pin==jack.pin && prototype==NO_WINDOW {
                prototype=p
            }
        }
        if prototype==NO_WINDOW {continue}
        hash:=u32(2166136261)~u32(jack.pin)
        for b in transmute([]byte)name {hash=(hash~u32(b))*16777619}
        id:=0xc0000000 | (hash&0x3fffffff)
        if pane_at(id)!=NO_WINDOW {continue}
        p:=find_free_port()
        if p>=u32(len(wins)) || !extend(&shared.panes,len(wins)) {return}
        spawn_window_at(p,wins[prototype].app_idx)
        w:=&wins[p]
        if !w.used {return}
        w.terminal=name
        w.cx,w.cy,w.cw,w.ch=wins[prototype].cx,wins[prototype].cy,wins[prototype].cw,wins[prototype].ch
        shared.panes[p]={id,app_key(w.app_idx),{w.cx,w.cy},{w.cw,w.ch}}
    }
}


// Save document ports and names. A stale cart or changed schema cannot
// inherit a connection merely by reusing a former display handle.
CABLE_TAG :: 0x334b4352
OLD_TAG :: 0x324b4352
Cable_Record :: struct { src,dst:u32, from,to,jack,send:string }
restored_links:[]Cable_Record

link_record :: proc(src,dst,index:u32,output:u32=0) -> Cable_Record {
    kind,name:=pins.port(pin_layout(dst),index)
    send:=pin_name(kind)
    if kind==pins.AUDIO {_,send=pins.port(pins.outputs(pin_layout(src)),output)}
    return {src,dst,port_app(src),port_app(dst),name,send}
}

// The old two-input projector stored both leads on its own pane. Insert
// one ordinary mixer per affected personal pane before resolving the names.
// The room template keeps the old two-input node ID on the mixer instead.
split_legacy_projection :: proc() -> bool {
    if shared.board!=0 {return false}
    for l in restored_links {
        if l.to!="projector" || l.jack!="inset" || port_app(l.dst)!=l.to || port_app(l.src)!=l.from {continue}
        app:=find_catalog_by_id("composite")
        if app>=catalog_count {return false}
        p:=find_free_port()
        if p>=u32(len(wins)) {return false}
        links:=take(Cable_Record,len(restored_links)+1)
        if links==nil {return false}
        focus:=focused_port
        spawn_window_at(p,app)
        if !wins[p].used {return false}
        if focus<u32(len(wins)) && wins[focus].used {focus_window(focus)}
        w:=&wins[p]
        dest:=wins[l.dst]
        w.cx,w.cy=dest.cx,dest.cy+dest.ch+48
        copy(links,restored_links)
        for &link in links[:len(restored_links)] {
            if link.dst!=l.dst || link.to!=l.to {continue}
            link.dst,link.to=p,"composite"
            if link.jack=="inset" {link.jack="layer"}
        }
        links[len(restored_links)]=link_record(p,l.dst,0)
        restored_links=links
        return true
    }
    return false
}

restore_cables :: proc() {
    if len(restored_links)==0 || catalog_count<catalog_expected { return }
    for link in restored_links {
        for p in ([2]u32{link.src,link.dst}) {
            if p>=u32(len(wins)) || !wins[p].used { continue }
            if wins[p].state==STITCH_PORT_DORMANT { wake_dormant_window(p) }
            if wins[p].state==STITCH_PORT_BOOTING { return }
        }
    }
    if split_legacy_projection() {return}
    for l in restored_links {
        legacy:=l.from=="bentopad"
        if port_app(l.src)!=("editor" if legacy else l.from) || port_app(l.dst)!=l.to { continue }
        j,found:=pins.lookup(pin_layout(l.dst),"shader" if legacy else l.jack)
        if !found {continue}
        source,_:=pins.port(pin_layout(l.dst),j)
        if source==pins.AUDIO {
            send,ok_send:=pins.lookup(pins.outputs(pin_layout(l.src)),l.send)
            if !ok_send {continue}
            source=pins.send(send)
        }
        key:=pins.input(pin_layout(l.dst),j)
        if shared.board!=0 {
            if l.src>=u32(len(shared.panes)) || l.dst>=u32(len(shared.panes)) {continue}
            changed:=false
            for row in shared.rows[:shared.count] {
                c:=row.change
                if (c.kind==canvas.UNWIRE || c.kind==canvas.WIRE) && u32(c.node)==shared.panes[l.dst].id && u32(c.y)==key &&
                   (u32(c.property)==shared.panes[l.src].id || c.kind==canvas.WIRE && !pins.audio_output(source)) {
                    changed=true
                    break
                }
            }
            if changed {continue}
        }
        connect_pins(l.src,l.dst,source,key)
    }
    restored_links=nil
}

cable_records :: proc(dst:[]byte) -> int {
    at,count:=0,0
    for w in wires[:wire_count] {
        if _,ok:=pins.sampler(w.from_pin,w.to_pin); !ok {continue}
        l:=link_record(w.from_port,w.to_port,(w.to_pin-1)/16,w.from_pin/16)
        if len(dst)>0 { put(dst,at,l.src); put(dst,at+4,l.dst) }
        at+=8
        for name in ([4]string{l.from,l.to,l.jack,l.send}) {
            if len(dst)>0 { put(dst,at,u32(len(name))); copy(dst[at+4:],name) }
            at+=4+((len(name)+3)&~3)
        }
        count+=1
    }
    if count==0 {
        any:=false
        for w in wins { if w.used && (audio_pane(w.port) || pin_flags(w.port)&pins.BENTO_OUT!=0) { any=true; break } }
        if !any { return 0 }
    }
    if len(dst)>0 {
        put(dst,at,u32(count))
        put(dst,at+4,u32(at))
        put(dst,at+8,CABLE_TAG)
    }
    return at+12
}
cable_bytes :: proc() -> int {
    if restoring_bytes>0 { return restoring_bytes }
    return cable_records(nil)
}
restoring_bytes:int

load_cables :: proc(b:[]byte) -> bool {
    end:=len(b)-12
    if end<0 || word(b,end+8)!=CABLE_TAG && word(b,end+8)!=OLD_TAG { return load_score(b) }
    count,size:=int(word(b,end)),int(word(b,end+4))
    if size<0 || size>end-HEADER-40 || count<0 || count>size/20 { return false }
    pos:=end-size
    if !load_score(b[:pos]) { return false }
    links:=take(Cable_Record,count)
    if len(links)!=count { return false }
    for &l in links {
        if pos>end-8 { return false }
        l.src,l.dst=word(b,pos),word(b,pos+4)
        pos+=8
        for name in ([4]^string{&l.from,&l.to,&l.jack,&l.send}) {
            if name==&l.send && word(b,end+8)==OLD_TAG {l.send="out"; break}
            if pos>end-4 { return false }
            n:=int(word(b,pos))
            pos+=4
            if n<=0 || n>end-pos { return false }
            data:=take(u8,n)
            if len(data)!=n { return false }
            copy(data,b[pos:pos+n])
            name^=string(data)
            pos+=(n+3)&~3
        }
    }
    if pos!=end { return false }
    restoring_bytes=size+12
    restored_links=links
    rack_loaded=true
    return true
}
