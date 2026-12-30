package stitch

import documents "shared:documents"
import "computer:canvas"
import "computer:pins"
import fe "computer:posix"

// The graph's runtime rows are dense local compiler inputs. Only stable
// identities cross the network. The output is the document's root.
HIT_MATERIALS :: 77
ROOT :: 1
OPERATOR :: MATERIAL_KEY+1
CONTROL :: MATERIAL_KEY+2
PLACE :: MATERIAL_KEY+3
RANGE :: MATERIAL_KEY+4
INSTANCE :: MATERIAL_KEY+5
INPUT :: MATERIAL_KEY+6 // three independent sources
NAMES :: MATERIAL_KEY+9
PATH_BYTES :: MATERIAL_KEY+0x100000
LABEL_BYTES :: MATERIAL_KEY+0x800000

Shared_Material :: struct {
    view,edited,incoming:bool,
    before:[]Field,
    n:int,
    index,by_id:[]u32,
}

open_materials :: proc() {
    if project.preview<0 || project.preview>=project.n { return }
    p:=preview_port()
    if p==NO_WINDOW {
        app:=find_catalog_by_id("finish")
        p=find_free_port()
        if app>=catalog_count || p>=u32(len(wins)) { show_pick("Finish"," unavailable"); return }
        spawn_window_at(p,app)
        w:=&wins[p]
        if !w.used { return }
        if shared.board==0 {
            project.origin=0
            for other in wins {if other.used && other.port!=p {project.origin=max(project.origin,other.cx+other.cw+160)}}
            if score.visible {for pos in score.pos {project.origin=max(project.origin,pos.x+550)}}
        }
        frame:=project.nodes[project.preview].box
        w.cx,w.cy,w.cw,w.ch=project.origin+frame.x,frame.y,frame.w,frame.h
        if shared.board!=0 {shared.material.edited=true}
    }
    shared.material.view=true
    focus_window(p)
    width,height:=f32(vp_w),f32(vp_h)-topbar_h()
    cam_zoom=clamp(min((width-72)/1060,(height-96)/640),0.30,1.5)
    cam_x=project.origin+(1060-width/cam_zoom)*0.5
    cam_y=(640-(height-96)/cam_zoom)*0.5-96/cam_zoom
    dirty=true
}

remember_graph :: proc() -> bool {
    m:=&shared.material
    if !extend(&m.before,len(doc.nodes)) { return false }
    m.n=copy(m.before,doc.nodes[:doc.n])
    m.edited=false
    return true
}

field_id :: proc(rows:[]Field,i:u32) -> u32 {
    return rows[i].id if i!=0 && i<u32(len(rows)) else 0
}

index_nodes :: proc(rows:[]Field) -> bool {
    m:=&shared.material
    n:=documents.capacity(len(rows))
    if n==0 || !extend(&m.by_id,n) { return false }
    for &v in m.by_id { v=0 }
    mask:=u32(len(m.by_id)-1)
    for f,i in rows[1:] {
        at:=documents.mix(f.id)&mask
        for m.by_id[at]!=0 { at=(at+1)&mask }
        m.by_id[at]=u32(i+1)
    }
    return true
}

find_node :: proc(rows:[]Field,id:u32) -> int {
    if id==0 { return 0 }
    indices:=shared.material.by_id
    mask:=u32(len(indices)-1)
    at:=documents.mix(id)&mask
    for indices[at]!=0 {
        i:=indices[at]
        if rows[i].id==id { return int(i) }
        at=(at+1)&mask
    }
    return 0
}

send_name :: proc(id,key:u32,name:string) -> bool {
    for j:=0;j<len(name);j+=8 {
        buf:[8]byte
        copy(buf[:],name[j:])
        v:=transmute([2]u32le)buf
        if !property(id,key+u32(j/8),u32(v.x),u32(v.y)) { return false }
    }
    return true
}

publish_material :: proc() -> fe.Error {
    m:=&shared.material
    now,old:=doc.nodes[:doc.n],m.before[:m.n]
    now[1].id=ROOT
    for &f in now[2:] {
        if f.id==0 {
            for {
                f.id=new_pane_id()
                if f.id!=ROOT && material_word(f.id,OPERATOR).property==0 { break }
            }
        }
    }
    if !index_nodes(now) { return .Overflow }
    if len(old)>1 {
        for f in old[2:] {
            if find_node(now,f.id)==0 && !property(f.id,OPERATOR,0) { return .Overflow }
        }
        if !index_nodes(old) { return .Overflow }
    }
    for f in now[1:] {
        id:=f.id
        i:=find_node(old,id) if len(old)>1 else 0
        prev:=old[i] if i!=0 else Field{}
        if (i==0 || prev.row[0]!=f.row[0]) && !property(id,OPERATOR,f.row[0]) { return .Overflow }
        if i==0 {
            if !property(id,CONTROL,f.row[4]) { return .Overflow }
        } else if prev.row[4]!=f.row[4] {
            if !preview_change(documents.property(shared.board,id,CONTROL,f.row[4]),
                               documents.property(shared.board,id,CONTROL,prev.row[4])) { return .Overflow }
        }
        for j in 0..<3 {
            src:=field_id(now,f.row[j+1])
            if (i==0 || src!=field_id(old,prev.row[j+1])) && !property(id,INPUT+u32(j),src) { return .Overflow }
        }
        if id==ROOT { continue }
        if (i==0 || f.x!=prev.x || f.y!=prev.y) && !property(id,PLACE,transmute(u32)f.x,transmute(u32)f.y) { return .Overflow }
        if (i==0 || f.low!=prev.low || f.high!=prev.high) && !property(id,RANGE,transmute(u32)f.low,transmute(u32)f.high) { return .Overflow }
        if (i==0 || f.instance!=prev.instance || f.member!=prev.member) && !property(id,INSTANCE,f.member,f.instance) { return .Overflow }
        if i==0 || prev.path!=f.path || prev.label!=f.label {
            if !property(id,NAMES,u32(len(f.path)),u32(len(f.label))) ||
               !send_name(id,PATH_BYTES,f.path) || !send_name(id,LABEL_BYTES,f.label) { return .Overflow }
        }
    }
    if !remember_graph() || !index_nodes(now) { return .Overflow }
    return .None
}

material_word :: proc(id,key:u32) -> canvas.Change {
    if len(shared.material.index)==0 { return {} }
    rows:=shared.rows[:shared.count]
    i,_:=documents.lookup(shared.material.index,rows,documents.property(shared.board,id,key,0))
    return rows[i].change if i<len(rows) else canvas.Change{}
}

read_name :: proc(id,key,n:u32,prev:string) -> string {
    if n==0 || n>u32(shared.count)*8 { return "" }
    // Check the chunks before allocating. Reuse unchanged strings across slider edits.
    same:=len(prev)==int(n)
    for j:=u32(0);j<n;j+=8 {
        c:=material_word(id,key+j/8)
        if c.property==0 { return "" }
        bytes:=transmute([8]byte)([2]u32le{c.x,c.y})
        if same && string(bytes[:min(n-j,8)])!=prev[j:min(n,j+8)] { same=false }
    }
    if same { return prev }
    buf:=take(byte,int(n))
    if buf==nil { return "" }
    for j:=u32(0);j<n;j+=8 {
        c:=material_word(id,key+j/8)
        bytes:=transmute([8]byte)([2]u32le{c.x,c.y})
        copy(buf[j:],bytes[:])
    }
    return string(buf)
}

// A parameter update leaves node IDs, links and the compiler layout intact.
receive_control :: proc(c:canvas.Change) -> bool {
    m:=&shared.material
    if c.kind!=canvas.PROPERTY || (c.property!=CONTROL && c.property!=PLACE) || m.incoming ||
       m.n<2 || m.n!=doc.n || len(m.by_id)==0 { return false }
    i:=find_node(doc.nodes[:doc.n],u32(c.node))
    if i==0 || m.before[i].id!=u32(c.node) { return false }
    if c.property==PLACE {
        p:=point(c)
        if !(abs(p.x)<=1e7 && abs(p.y)<=1e7) { return false }
        doc.nodes[i].x,doc.nodes[i].y=p.x,p.y
        m.before[i].x,m.before[i].y=p.x,p.y
        return true
    }
    value:=u32(c.x)
    if doc.nodes[i].row[0]==u32(pins.Op.Number) && !(abs(transmute(f32)value)<=max(f32)) { value=0 }
    if doc.nodes[i].row[4]!=value { doc.changed=true }
    doc.nodes[i].row[4],m.before[i].row[4]=value,value
    return true
}

receive_material :: proc() {
    m:=&shared.material
    size:=documents.capacity(shared.count)
    if size==0 || !extend(&m.index,size) { return }
    documents.reindex(m.index,shared.rows[:shared.count])
    root:=material_word(ROOT,OPERATOR).x
    if root!=u32le(pins.Op.Output) && root!=u32le(pins.Op.Surface) { return }
    n:=2
    for entry in shared.rows[:shared.count] {
        c:=entry.change
        if c.kind==canvas.PROPERTY && c.property==OPERATOR && c.node>ROOT && c.x>0 && c.x<=u32le(max(pins.Op)) { n+=1 }
    }
    if !reserve_fields(n) { full_notice(); return }
    old:=m.before[:m.n]
    if len(old)>1 && !index_nodes(old) { return }
    selected:=field_id(doc.nodes[:doc.n],u32(doc.selected))
    inspected:=field_id(doc.nodes[:doc.n],u32(doc.inspect))
    wiring:=field_id(doc.nodes[:doc.n],u32(wire_start))
    renaming:=field_id(doc.nodes[:doc.n],u32(naming.index))
    dragging:=field_id(doc.nodes[:doc.n],u32(drag.i))
    doc.nodes[1]=Field{id=ROOT,row={u32(root),0,0,0,u32(material_word(ROOT,CONTROL).x)}}
    doc.n=2
    for entry in shared.rows[:shared.count] {
        c:=entry.change
        if c.kind!=canvas.PROPERTY || c.property!=OPERATOR || c.node<=ROOT || c.x==0 || c.x>u32le(max(pins.Op)) { continue }
        id:=u32(c.node)
        prev:=Field{}
        if len(old)>1 { prev=old[find_node(old,id)] }
        p:=point(material_word(id,PLACE))
        range:=point(material_word(id,RANGE))
        names:=material_word(id,NAMES)
        link:=material_word(id,INSTANCE)
        v:=u32(material_word(id,CONTROL).x)
        if c.x==u32le(pins.Op.Number) && !(abs(transmute(f32)v)<=max(f32)) { v=0 }
        if !(abs(p.x)<=1e7 && abs(p.y)<=1e7) { p={} }
        if !(abs(range.x)<=max(f32) && abs(range.y)<=max(f32)) { range={} }
        doc.nodes[doc.n]=Field{id=id,row={u32(c.x),0,0,0,v},x=p.x,y=p.y,
            low=range.x,high=range.y,member=u32(link.x),instance=u32(link.y),marked=prev.marked,
            path=read_name(id,PATH_BYTES,u32(names.x),prev.path),label=read_name(id,LABEL_BYTES,u32(names.y),prev.label)}
        doc.n+=1
    }
    rows:=doc.nodes[:doc.n]
    if !index_nodes(rows) { return }
    // Resolve all inputs after node creation. Deterministic insertion order
    // also breaks a cycle formed by two individually legal concurrent links.
    for &f,i in rows[1:] {
        for j in 0..<3 {
            src:=find_node(rows,u32(material_word(f.id,INPUT+u32(j)).x))
            if src!=0 && compatible(src,i+1,j) { f.row[j+1]=u32(src) }
        }
    }
    doc.selected=find_node(rows,selected)
    if cap_kind==CAP_FIELD || cap_kind==CAP_LINK || cap_kind==CAP_SLIDER {
        drag.i=find_node(rows,dragging)
        if dragging!=0 && drag.i==0 { cap_kind=CAP_NONE }
    }
    doc.inspect,wire_start=find_node(rows,inspected),find_node(rows,wiring)
    if naming.active && renaming!=0 {
        naming.index=find_node(rows,renaming)
        if naming.index==0 { naming={} }
    }
    if doc.folder!="" {
        exists:=false
        for f in rows[2:] { if in_group(f.path,doc.folder) { exists=true; break } }
        if !exists { doc.folder,expanded="","" }
    }
    if !remember_graph() { return }
    m.incoming=false
    doc.changed,dirty=true,true
}
