package stitch

import "computer:pins"
import "programs:materials"

Field :: materials.Field
Document :: materials.Document
remember :: proc() { materials.remember(&doc) }
recall :: proc(redo:bool) {
    if materials.recall(&doc,redo) { wire_start=0; revise() }
}
depends :: proc(src,dst:int) -> bool { return materials.depends(&doc,src,dst) }

doc:Document
FIELD_BYTES :: 28
FOOTER :: 0x31474144

reserve_fields :: proc(n:int) -> bool {
    if n>int(caps.max_texture_edge) { return false }
    if n<=len(doc.nodes) { return true }
    cap:=max(n,len(doc.nodes)*2,8)
    if !extend(&doc.sending,cap) || !extend(&doc.marks,cap) || !extend(&doc.queue,cap) || !extend(&doc.undo,cap) ||
       !extend(&doc.redo,cap) || !extend(&doc.nodes,cap) { return false }
    return true
}

init_fields :: proc() {
    doc={}
    if reserve_fields(2) {
        doc.n=2
        doc.nodes[1].row={u32(pins.Op.Surface),0,0,0,pins.ops[.Surface].initial}
    }
}

preview_port :: proc() -> u32 {
    if !project.active || shared.board!=0 {
        for &w in wins { if w.used && port_app(w.port)=="finish" { return w.port } }
        return NO_WINDOW
    }
    if project.preview<0 || project.preview>=project.n { return NO_WINDOW }
    p:=project.ports[project.preview]
    if p>=u32(len(wins)) || !wins[p].used || port_app(p)!=project.nodes[project.preview].app { return NO_WINDOW }
    return p
}

editing :: proc() -> bool {
    return view==VIEW_CANVAS && !solo_active && (shared.board==0 || shared.material.view) && preview_port()!=NO_WINDOW
}

revise :: proc() {
    if shared.board!=0 { shared.material.edited=true }
    doc.changed=true
    dirty=true
}

compatible :: proc(src,dst,j:int) -> bool {
    if src<2 || src>=doc.n || dst<=0 || dst>=doc.n || j<0 || j>=len(pins.ops[.Surface].inputs) { return false }
    return ports_match(src,dst,j) && !depends(src,dst)
}

connect_field :: proc(src,dst,j:int) {
    if !compatible(src,dst,j) {
        show_pick("","Choose a matching input outside this branch.")
        return
    }
    remember()
    if !link_members(src,dst,j) { return }
    exhibit_notice_len=0
    revise()
}

remove_field :: proc(i:int) {
    if i<2 || i>=doc.n { return }
    if doc.nodes[i].member!=0 { show_pick("","Make unique before deleting a linked member."); return }
    remember()
    doc.inspect,wire_start=0,0
    doc.n-=1
    for k:=i; k<doc.n; k+=1 { doc.nodes[k]=doc.nodes[k+1] }
    for &node in doc.nodes[1:doc.n] {
        for j in 1..<4 {
            a:=node.row[j]
            if a==u32(i) { node.row[j]=0 }
            else if a>u32(i) { node.row[j]-=1 }
        }
    }
    doc.selected=0
    revise()
}

apply_graph :: proc() {
    if doc.target==0 || doc.bound=={} { show_pick("","Drop the finish on a surface first."); return }
    if doc.apply_n!=0 || !extend(&doc.apply_rows,len(doc.nodes)) { return }
    for f,i in doc.nodes[:doc.n] { doc.apply_rows[i]=f.row }
    doc.apply_rows[0]={pins.FIELD_TAG,u32(doc.n),1,doc.target,0}
    doc.apply_at,doc.apply_n=0,doc.n
}

// A saved binding follows the project wire across new pane leases.
publish_target :: proc(p:u32) {
    if doc.target==0 || doc.face[0]==0 { return }
    for wire in wires[:wire_count] {
        if wire.from_port!=p || wire.from_pin!=pins.MATERIAL ||
           wire.to_pin!=pins.key(pins.MATERIAL,doc.target-1) { continue }
        dest:=&wins[wire.to_port]
        lease:=[2]u32{dest.handle,dest.epoch}
        if dest.paused || dest.state!=STITCH_PORT_LIVE || route_count>=len(routes) { return }
        if lease==doc.bound {
            for doc.apply_at<doc.apply_n && route_count<len(routes) {
                packet:=pins.packet(doc.apply_rows[doc.apply_at],u32(doc.apply_at))
                queue_route(dest.handle,dest.epoch,STITCH_ROUTE_EV_TEXT,data=string(packet[:]))
                doc.apply_at+=1
            }
            if doc.apply_at==doc.apply_n { doc.apply_n,doc.apply_at=0,0 }
            return
        }
        doc.apply_at,doc.apply_n=0,0
        a:=doc.face
        if !doc.single_face { a={doc.face[0],doc.surface,0,0} }
        msg:=pins.packet({doc.target,a[0],a[1],a[2],a[3]},pins.FACE_SCHEMA)
        queue_route(dest.handle,dest.epoch,STITCH_ROUTE_EV_TEXT,data=string(msg[:]))
        doc.bound=lease
        return
    }
    doc.bound={}
    doc.apply_at,doc.apply_n=0,0
}

publish_fields :: proc() {
    p:=preview_port()
    if p==NO_WINDOW || doc.n<2 || project.opening { return }
    w:=&wins[p]
    if w.state!=STITCH_PORT_LIVE || w.paused || w.handle==0 { return }
    lease:=[2]u32{w.handle,w.epoch}
    if w.epoch==0 { return }
    publish_target(p)
    if lease!=doc.lease {
        doc.lease,doc.next,doc.published,doc.changed=lease,0,0,true
    }
    // Finish an in-flight revision even if a slider has moved in the meantime.
    // Later changes coalesce in the editor document.
    if doc.next==doc.published && doc.changed {
        doc.nodes[0].row={pins.FIELD_TAG,u32(doc.n),1,u32(doc.inspect),doc.controls}
        same:=doc.n==doc.published
        if same {
            for f,i in doc.nodes[:doc.n] {
                a,b:=f.row,doc.sending[i]
                a[4],b[4]=0,0
                if a!=b { same=false; break }
            }
        }
        if same {
            for f,i in doc.nodes[:doc.n] {
                if f.row[4]==doc.sending[i][4] { continue }
                if route_count>=len(routes) { return }
                packet:=pins.packet(f.row,pins.PARAMETER|u32(i))
                queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_TEXT,data=string(packet[:]))
                doc.sending[i]=f.row
            }
            doc.changed=false
            return
        }
        for f,i in doc.nodes[:doc.n] { doc.sending[i]=f.row }
        doc.next,doc.published,doc.changed=0,doc.n,false
    }
    for doc.next<doc.published && route_count<len(routes) {
        row:=pins.packet(doc.sending[doc.next],u32(doc.next))
        queue_route(w.handle,w.epoch,STITCH_ROUTE_EV_TEXT,data=string(row[:]))
        doc.next+=1
    }
}

GRAPH_V2 :: 0x32474144
aligned :: proc(n:int)->int { return (n+3)&~3 }

field_bytes :: proc() -> int {
    if doc.on_disk>0 { return doc.on_disk }
    n:=44
    for f in doc.nodes[:doc.n] { n+=52+aligned(len(f.path))+aligned(len(f.label)) }
    return n
}

save_fields :: proc(data:[]byte) {
    at:=0
    for f in doc.nodes[:doc.n] {
        for v,k in f.row { put(data,at+4*k,v) }
        for v,k in ([4]f32{f.x,f.y,f.low,f.high}) { put(data,at+20+4*k,transmute(u32)v) }
        put(data,at+36,f.member)
        put(data,at+40,f.instance)
        at+=44
        for name in ([2]string{f.path,f.label}) {
            put(data,at,u32(len(name)))
            copy(data[at+4:],name)
            at+=4+aligned(len(name))
        }
    }
    // Row zero is the graph header. Its unused canvas x coordinate
    // keeps grouped nodes aligned with the preview across a reload.
    put(data,20,transmute(u32)project.origin)
    for x,i in doc.face { put(data,at+4*i,x) }
    put(data,at+16,doc.target)
    put(data,at+20,doc.surface)
    put(data,at+24,u32(doc.single_face))
    at+=28
    put(data,at,doc.controls)
    put(data,at+4,u32(len(data)))
    put(data,at+8,u32(doc.n))
    put(data,at+12,GRAPH_V2)
}

load_fields :: proc(data:[]byte) -> bool {
    n:=int(word(data,len(data)-8))
    tag:=word(data,len(data)-4)
    if tag!=FOOTER && tag!=GRAPH_V2 { return false }
    if n<2 || n>(len(data)-8)/FIELD_BYTES || !reserve_fields(n) { return false }
    size,footer:=8+n*FIELD_BYTES,8
    if tag==GRAPH_V2 { size,footer=int(word(data,len(data)-12)),44 }
    if size<footer || size>len(data) { return false }
    at,stop:=len(data)-size,len(data)-footer
    rows:=take(pins.Row,n)
    if rows==nil { return false }
    for &f,i in doc.redo[:n] {
        if stop-at<FIELD_BYTES { return false }
        f={}
        for &v,k in f.row { v=word(data,at+4*k) }
        rows[i]=f.row
        f.x,f.y=scalar(data,at+20),scalar(data,at+24)
        if !(abs(f.x)<=50000 && abs(f.y)<=50000) { return false }
        at+=FIELD_BYTES
        if tag!=FOOTER {
            if stop-at<8 { return false }
            f.low,f.high=scalar(data,at),scalar(data,at+4)
            if !(abs(f.low)<=max(f32) && abs(f.high)<=max(f32)) { return false }
            at+=8
            if stop-at<8 { return false }
            f.member,f.instance=word(data,at),word(data,at+4)
            at+=8
            for dst in ([2]^string{&f.path,&f.label}) {
                if stop-at<4 { return false }
                count:=int(word(data,at))
                at+=4
                if count<0 || count>stop-at { return false }
                if count>0 {
                    buf:=take(byte,count)
                    if buf==nil { return false }
                    copy(buf,data[at:at+count])
                    dst^=string(buf)
                }
                at+=aligned(count)
            }
        }
    }
    if at!=stop || (rows[1][0]!=u32(pins.Op.Surface) && rows[1][0]!=u32(pins.Op.Output)) { return false }
    for i in 1..<n {
        if !pins.valid_row(rows,i) { return false }
    }
    if tag==GRAPH_V2 {
        for &x,i in doc.face { x=word(data,stop+4*i) }
        doc.target=word(data,stop+16)
        doc.surface=word(data,stop+20)
        doc.single_face=word(data,stop+24)!=0
    }
    if tag!=FOOTER { doc.controls=word(data,len(data)-16) }
    project.origin=doc.redo[0].x
    doc.on_disk=size
    doc.nodes,doc.redo=doc.redo,doc.nodes
    doc.n=n
    for i in 1..<n {
        for j in 1..<4 {
            src:=int(rows[i][j])
            if src!=0 && depends(src,i) {
                doc.nodes,doc.redo=doc.redo,doc.nodes
                doc.n=2
                return false
            }
        }
    }
    return true
}
