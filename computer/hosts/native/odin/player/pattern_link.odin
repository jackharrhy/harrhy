package player

import "core:os"
import "core:fmt"
import "core:strings"
import "core:slice"
import "../../../../sdk/odin/canvas"
import p "../../../../sdk/odin/pattern"
import cp "../../../../sdk/odin/checkpoint"

// Optional local attachment to one focused Pattern. Reuse the player's
// authenticated connection and the same byte edits as Stitch's panel.
// The caller supplies a new private directory per player session.
Pattern_Link :: struct {
    checked:bool,
    dir:string,
    state:[dynamic]byte,
}

pattern_snapshot :: proc(v:^Canvas_View)->[]byte {
    at:=size_of(canvas.View)+len(v.sockets)*size_of(canvas.Socket)
    if len(v.image)<at {return nil}
    rows:=slice.reinterpret([]canvas.Entry,v.image[at:])
    found:[]byte
    for row in rows {
        h:=row.change
        if h.kind!=canvas.ASSET || h.property!=0 || h.y<=72 || h.y>72+p.MAX_BYTES {continue}
        n:=canvas.asset_size(h,len(rows))
        if n<=72 {continue}
        bytes:=make([]byte,n,context.temp_allocator)
        for part in rows {
            c:=part.change
            if c.kind!=canvas.ASSET || c.node!=h.node || c.property==0 || c.property>u32le((n+7)/8) {continue}
            raw:=transmute([8]byte)([2]u32le{c.x,c.y})
            copy(bytes[8*int(c.property-1):],raw[:])
        }
        score:p.Score
        if !cp.valid(bytes) || !p.decode(&score,bytes[72:]) {continue}
        if found!=nil {return nil} // never guess between two scores
        identity:=transmute([12]byte)([3]u32le{h.board,h.node,row.tick})
        found=bytes[60:]
        copy(found,identity[:])
    }
    return found
}

pattern_offer :: proc(now,request:[]byte,app:^Player) {
    if len(now)<=12 || len(request)!=2*len(now)-12 ||
       string(request[:12])!=string(now[:12]) || app.propose==nil {return}
    before,after:=request[12:len(now)],request[len(now):]
    candidate:=make([]byte,len(before),context.temp_allocator)
    copy(candidate,now[12:])
    changes:=make([dynamic]canvas.Change,context.temp_allocator)
    id:=slice.reinterpret([]u32le,now[:12])
    for value,i in after {
        if before[i]==value || candidate[i]==value {continue}
        if candidate[i]!=before[i] {return}
        candidate[i]=value
        append(&changes,canvas.Change{id[0],canvas.ASSET_EDIT,id[1],u32le(i+72),id[2],u32le(value)})
    }
    score:p.Score
    if len(changes)==0 || !p.decode(&score,candidate) {return}
    // No compositor prediction ticket. Only the authority's new view confirms it.
    app.propose(app.link,0,0,slice.reinterpret([]byte,changes[:]))
}

pattern_tick :: proc(link:^Pattern_Link,v:^Canvas_View,app:^Player,dirty,focused:bool) {
    if !link.checked {
        link.checked=true
        link.dir=os.get_env("COMPUTER_PATTERN_LINK",context.allocator)
    }
    if link.dir=="" {return}
    if dirty || !focused {
        next:[]byte
        if focused {next=pattern_snapshot(v)}
        if string(next)!=string(link.state[:]) {
            path:=fmt.tprintf("%s/current",link.dir)
            file,err:=os.create_temp_file(link.dir,"state-*")
            if err!=nil {return}
            tmp:=strings.clone(os.name(file),context.temp_allocator)
            n,issue:=os.write(file,next)
            if os.close(file)!=nil || issue!=nil || n!=len(next) || os.rename(tmp,path)!=nil {
                os.remove(tmp)
                return
            }
            clear(&link.state)
            append(&link.state,..next)
        }
    }
    path:=fmt.tprintf("%s/edit",link.dir)
    if !os.exists(path) {return}
    data,err:=os.read_entire_file(path,context.temp_allocator)
    if err==nil && focused {pattern_offer(link.state[:],data,app)}
    os.remove(path)
}
