package stitch

import "computer:pins"

// Save document ports and names. A stale cart or changed schema cannot
// inherit a connection merely by reusing a former display handle.
AUDIO_TAG :: 0x334b4352
OLD_TAG :: 0x324b4352
Audio_Link :: struct { src,dst:u32, from,to,jack,send:string }
restored_links:[]Audio_Link

link_record :: proc(src,dst,index:u32,output:u32=0) -> Audio_Link {
    kind,name:=pins.port(pin_layout(dst),index)
    send:=pin_name(kind)
    if kind==pins.AUDIO {_,send=pins.port(pins.outputs(pin_layout(src)),output)}
    return {src,dst,port_app(src),port_app(dst),name,send}
}

reconnect_audio :: proc() {
    if len(restored_links)==0 || catalog_count<catalog_expected { return }
    for link in restored_links {
        for p in ([2]u32{link.src,link.dst}) {
            if p>=u32(len(wins)) || !wins[p].used { continue }
            if wins[p].state==STITCH_PORT_DORMANT { wake_dormant_window(p) }
            if wins[p].state==STITCH_PORT_BOOTING { return }
        }
    }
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
        connect_pins(l.src,l.dst,source,pins.input(pin_layout(l.dst),j))
    }
    restored_links=nil
}

audio_records :: proc(dst:[]byte) -> int {
    at,count:=0,0
    for w in wires[:wire_count] {
        if !pins.audio_output(w.from_pin) && w.from_pin!=pins.IMAGE && w.from_pin!=pins.BENTO { continue }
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
        put(dst,at+8,AUDIO_TAG)
    }
    return at+12
}
rack_bytes :: proc() -> int {
    if restoring_bytes>0 { return restoring_bytes }
    return audio_records(nil)
}
restoring_bytes:int

load_rack :: proc(b:[]byte) -> bool {
    end:=len(b)-12
    if end<0 || word(b,end+8)!=AUDIO_TAG && word(b,end+8)!=OLD_TAG { return load_score(b) }
    count,size:=int(word(b,end)),int(word(b,end+4))
    if size<0 || size>end-HEADER-40 || count<0 || count>size/20 { return false }
    pos:=end-size
    if !load_score(b[:pos]) { return false }
    links:=take(Audio_Link,count)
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
