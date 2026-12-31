package stitch

import le "core:encoding/endian"
import fe "computer:posix"
import "computer:checkpoint"
import "computer:pins"

// Save positions and project-local links. A restored pane must receive a new lease.
LAYOUT_MAGIC :: 0x53544c31
// One lease per node followed by name/source pairs. No runtime key survives a boot.
graph_size :: proc() -> int { return project_size()+field_bytes()+score_bytes()+cable_bytes() }
project_size :: proc() -> int {
    n:=4
    for node in project.nodes[:project.n] {
        n+=8
        layout:=schema(node.app)
        for _,i in node.labels {
            _,name:=pins.port(layout,u32(i))
            n+=8+((len(name)+3)&~3)
        }
    }
    return n
}
HEADER :: 56+16*5
layout :: proc(n:int) -> (order,geom,graph:int, fields:[5]checkpoint.Field) {
    order=40+4*n
    geom=order+4*n
    graph=geom+32*n
    fields={
        {1,.U32,5,0}, {2,.F32,5,20}, {3,.U32,u32(2*n),40}, {4,.F32,u32(8*n),u32(geom)},
        {5,.U32,u32(graph_size()/4),u32(graph)},
    }
    return
}

word :: proc(b: []u8, off: int) -> u32 {
    n, _ := le.get_u32(b[off:],.Little)
    return n
}
scalar :: proc(b: []u8, off: int) -> f32 { return transmute(f32)word(b,off) }
put :: proc(b: []u8, off: int, n: u32) { le.put_u32(b[off:],.Little,n) }

fe_cart_checkpoint :: proc (out: [^]u8, cap: u32) -> i32 {
    if !inited || out==nil { return i32(fe.Error.Invalid) }
    order,geom,graph,fields:=layout(len(wins))
    need:=graph+graph_size()
    if need>len(layout_data) && !extend(&layout_data,max(need,len(layout_data)*2)) { return i32(fe.Error.Overflow) }
    b:=layout_data[:graph+graph_size()]
    for &x in b { x=0 }
    put(b[:],0,LAYOUT_MAGIC)
    put(b[:],4,view)
    put(b[:],8,u32(solo_active))
    put(b[:],12,u32(audio_muted))
    put(b[:],16,focused_port < u32(len(wins)) ? focused_port : 0)
    camera := [5]f32{split_x,split_y,cam_x,cam_y,cam_zoom}
    for x, i in camera {
        put(b[:],20+4*i,transmute(u32)x)
    }
    for &w, i in wins {
        put(b[:],40+4*i,tile_order[i])
        put(b[:],order+4*i,z_order[i])
        dims := [8]f32{w.fx,w.fy,w.fw,w.fh,w.cx,w.cy,w.cw,w.ch}
        for x, j in dims { put(b[:],geom+32*i+4*j,transmute(u32)x) }
    }
    if project.active {
        put(b,graph,u32(project.n))
        pos:=graph+4
        for port,i in project.ports[:project.n] {
            node:=project.nodes[i]
            put(b,pos,(port+1)*2+u32(project.groups[i].folded))
            put(b,pos+4,u32(len(node.labels)))
            row:=b[pos+8:]
            pos+=8+4*len(node.labels)
            layout:=schema(node.app)
            for _,k in node.labels {
                _,name:=pins.port(layout,u32(k))
                put(b,pos,u32(len(name)))
                copy(b[pos+4:],name)
                pos+=4+((len(name)+3)&~3)
            }
            if project.opening {
                for e in pending_edges[:pending_count] {
                    if e.to==i && e.socket<len(node.labels) { put(row,4*e.socket,u32(e.from+1)) }
                }
                continue
            }
            for w in wires[:wire_count] {
                if w.to_port!=port { continue }
                k,ok:=pins.sampler(w.from_pin,w.to_pin)
                if !ok || k>=u32(len(node.labels)) { continue }
                // A baked output is an independent pane. Indices after the
                // project nodes address saved ports, never live handles.
                if port_app(w.from_port)=="coating" {
                    put(row,4*int(k),u32(project.n)+w.from_port+1)
                    continue
                }
                for src,j in project.ports[:project.n] {
                    if w.from_port==src { put(row,4*int(k),u32(j+1)) }
                }
            }
        }
    }
    tail:=len(b)-cable_bytes()
    save_fields(b[graph+project_size():tail-score_bytes()])
    save_score(b[tail-score_bytes():tail])
    cable_records(b[tail:])
    return checkpoint.save(out,cap,fields[:],b[:])
}

restore_layout :: proc(h: fe.Host) -> bool {
    size,err:=fe.file_size(h,"/mnt/resume/state.fgs1")
    if err!=nil || size<HEADER+48 || size>u32(max(i32)) || !extend(&layout_data,int(size)) { return false }
    data,read_err:=fe.read_file(h,"/mnt/resume/state.fgs1",layout_data[:size])
    if read_err!=nil || len(data)!=int(size) || !checkpoint.valid(data) ||
       !load_cables(data) { return false }
    defer doc.on_disk=0
    base:=HEADER+40+graph_size()
    n:=(int(size)-base)/40
    if n<project.n || n<=0 || int(size)!=base+n*40 || !reserve_windows(n) { return false }
    order,geom,graph,fields:=layout(n)
    // Recreate the schema in scratch, independent of the restored bytes.
    if !extend(&wire_data,int(size)) { return false }
    if checkpoint.begin_array(raw_data(wire_data),u32(len(wire_data)),size-HEADER,1,fields[:])!=i32(size) { return false }
    for i in 0..<HEADER { if data[i]!=wire_data[i] { return false } }
    b:=data[HEADER:]
    if word(b[:],0) != LAYOUT_MAGIC || word(b[:],4) > VIEW_CANVAS { return false }
    sx, sy := scalar(b[:],20), scalar(b[:],24)
    x, y, zoom := scalar(b[:],28), scalar(b[:],32), scalar(b[:],36)
    if !(sx >= 0.15 && sx <= 0.85 && sy >= 0.15 && sy <= 0.85 &&
         abs(x) <= 50000 && abs(y) <= 50000 && zoom >= MIN_CANVAS_ZOOM && zoom <= MAX_CANVAS_ZOOM) { return false }
    for &v in order_check { v=0 }
    for i in 0..<n {
        a,z:=word(b,40+i*4),word(b,order+i*4)
        if a>=u32(n) || z>=u32(n) || order_check[a]&1!=0 || order_check[z]&2!=0 { return false }
        order_check[a]|=1
        order_check[z]|=2
    }
    for i in 0..<n { tile_order[i],z_order[i]=word(b,40+i*4),word(b,order+i*4) }
    view, solo_active, audio_muted = word(b[:],4), word(b[:],8) != 0, word(b[:],12) != 0
    focused_port = word(b[:],16)
    if focused_port >= u32(len(wins)) { focused_port = 0 }
    split_x, split_y, cam_x, cam_y, cam_zoom = sx, sy, x, y, zoom
    for &g, i in restored_geom[:n] {
        row := b[geom+i*32:]
        g.fx, g.fy, g.fw, g.fh = scalar(row,0), scalar(row,4), scalar(row,8), scalar(row,12)
        g.cx, g.cy, g.cw, g.ch = scalar(row,16), scalar(row,20), scalar(row,24), scalar(row,28)
        g.valid = g.fx >= -4000 && g.fx <= 8000 && g.fy >= 0 && g.fy <= 8000 &&
                  g.fw >= WIN_MIN_W && g.fw <= pane_edge() && g.fh >= WIN_MIN_H && g.fh <= pane_edge() &&
                  abs(g.cx) <= 50000 && abs(g.cy) <= 50000 &&
                  g.cw >= WIN_MIN_W && g.cw <= pane_edge() && g.ch >= WIN_MIN_H && g.ch <= pane_edge()
    }
    if project.n>0 && word(b[:],graph)>0 {
        restore_project(b[graph:graph+project_size()])
    }
    return true
}

restore_project :: proc(rows:[]byte) {
    used:=order_check
    for &v in used { v=0 }
    pending_count=0
    if word(rows,0)!=u32(project.n) { return }
    pos:=4
    for &port,i in project.ports[:project.n] {
        if pos>len(rows)-8 { return }
        id:=word(rows,pos)
        n:=len(project.nodes[i].labels)
        if word(rows,pos+4)!=u32(n) || id<2 || id/2>u32(len(wins)) || used[id/2-1]!=0 { return }
        port=id/2-1
        used[port]=1
        project.groups[i].folded=id&1!=0 && project.groups[i].foldable
        pos+=8
        if n>(len(rows)-pos)/4 { return }
        drivers:=rows[pos:][:n*4]
        pos+=n*4
        for j in 0..<n {
            if pos>len(rows)-4 { return }
            length:=word(rows,pos)
            pos+=4
            if length>u32(len(rows)-pos) { return }
            k,ok:=pins.lookup(schema(project.nodes[i].app),string(rows[pos:][:length]))
            pos+=(int(length)+3)&~3
            from:=int(word(drivers,4*j))
            if !ok || from==0 { continue }
            if from<1 || from>project.n+len(wins) || from==i+1 || pending_count>=len(pending_edges) { return }
            pending_edges[pending_count]={from-1,i,int(k),0}
            pending_count+=1
        }
    }
    if pos!=len(rows) { return }
    project.active,project.opening=true,true
}
