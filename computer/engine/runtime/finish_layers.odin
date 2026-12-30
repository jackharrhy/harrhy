package simulation

import cfg "direct:cart/config"

import "computer:pins"
import "computer:draw"
import fe "computer:posix"
import kv "computer:kv3"

// Store the graph on its owning brush. A single replace participates in the
// same undo, source-preserving save and conflict checks as any brush edit.
layer_face :: proc(id:u32,obj:^kv.Value) -> pins.Face {
    if name:=kv.text(kv.get(obj,"material")); name!="" {
        for entry in cfg.finish_keys { if entry.name==name { return {id,entry.key,0,0} } }
        return {}
    }
    return {id,kv.unsigned(kv.get(obj,"part")),kv.unsigned(kv.get(obj,"normal")),kv.unsigned(kv.get(obj,"offset"))}
}

finish_faces :: proc(obj:^kv.Value) -> ^kv.Item {
    faces:=kv.get(obj,"finish_graphs")
    if faces==nil { return nil }
    return faces.items
}

layer_graph :: proc(obj:^kv.Value) -> string {
    s:=kv.text(kv.get(obj,"rows"))
    if len(s)<104 || len(s)%52!=0 { return "" }
    return s
}

// The header outside all aligned ranges carries typed programs. Inside each
// argument range a chart needs just its program index and stroke offset.
pack_layers :: proc(data:[]u32) -> u64 {
    at:=u64(4)
    count:=u32(0)
    if in_document() && doc.list!=nil {
        for it:=doc.list.items;it!=nil;it=it.next {
            for a:=finish_faces(it.value);a!=nil;a=a.next {
                s:=layer_graph(a.value)
                if s=="" { continue }
                count+=1
                for i:=0;i<len(s);i+=52 {
                    if len(data)>0 {
                        index,row,ok:=pins.unpacket(transmute([]byte)s[i:i+52])
                        if !ok || int(index)!=i/52 || (i==0 && int(row[1])!=len(s)/52) { return 0 }
                        copy(data[at:],row[:])
                    }
                    at+=pins.FIELD_WIDTH
                }
            }
        }
    }
    if len(data)>0 { data[0],data[1],data[2],data[3]=pins.FIELD_LIST,u32(at),count,~pins.FIELD_LIST }
    return at
}

layer_at :: proc(face:pins.Face,surface:u32) -> u32 {
    if !in_document() || doc.list==nil { return 0 }
    slot,whole:=u32(0),u32(0)
    for it:=doc.list.items;it!=nil;it=it.next {
        for a:=finish_faces(it.value);a!=nil;a=a.next {
            if layer_graph(a.value)=="" { continue }
            slot+=1
            if item_id(it.value)!=face[0] { continue }
            target:=layer_face(face[0],a.value)
            if !matches_target(target,face,surface) { continue }
            if target[2]!=0 { return slot }
            whole=slot
        }
    }
    return whole
}

face_present :: proc(face:pins.Face) -> bool {
    for &m in live_room.meshes {
        if !mapped(&m) { continue }
        src:=m.packet[m.n:m.n+m.image_bytes]
        for len(src)>0 {
            c,ok:=read_chart(&src)
            if !ok { return false }
            if c.brush==face[0] && matches_target(face,chart_face(c),surface_key(image_index(m.tex)+1,c.finish>>24)) { return true }
        }
    }
    return false
}

apply_finish :: proc(face:pins.Face, rows:[]pins.Row) -> bool {
    if !in_document() || busy() || !face_present(face) { return false }
    it:=find_item(face[0])
    if it==nil || len(rows)<2 || rows[0][0]!=pins.FIELD_TAG || int(rows[0][1])!=len(rows) ||
       rows[0][2]!=1 || (rows[1][0]!=u32(pins.Op.Output) && rows[1][0]!=u32(pins.Op.Surface)) { return false }
    work:=scratch()
    if len(rows)>len(work)/5 { return false }
    stack:=(cast([^]u32)raw_data(work))[:len(rows)]
    seen:=work[4*len(rows):5*len(rows)]
    for &s in seen { s=0 }
    for root in 1..<len(rows) {
        if !pins.valid_row(rows,root) { return false }
        stack[0]=u32(root)
        depth:=1
        for depth>0 {
            i:=stack[depth-1]
            if seen[i]>=3 { seen[i]=4; depth-=1; continue }
            src:=rows[i][1+seen[i]]
            seen[i]+=1
            if src>=u32(len(rows)) { return false }
            if src==0 || seen[src]==4 { continue }
            if seen[src]!=0 { return false }
            stack[depth]=src
            depth+=1
        }
    }
    out:=kv.buffer(work)
    kv.append(&out,"[ ")
    for prev:=finish_faces(it.value);prev!=nil;prev=prev.next {
        if same_face(face,layer_face(face[0],prev.value)) { continue }
        kv.append(&out,string(source()[prev.begin:prev.end]))
        kv.append(&out," ")
    }
    if face[2]==0 {
        kv.append(&out,"{ scope = \"brush\" material = \"")
        for key in cfg.finish_keys { if key.key==face[1] { kv.append(&out,key.name) } }
        kv.append(&out,"\"")
    } else {
        kv.append(&out,"{ part = ")
        kv.integer(&out,face[1])
        kv.append(&out," normal = ")
        kv.integer(&out,face[2])
        kv.append(&out," offset = ")
        kv.integer(&out,face[3])
    }
    kv.append(&out," rows = \"")
    for row,i in rows {
        clean:=row
        if i==0 { clean[3],clean[4]=0,0 }
        msg:=pins.packet(clean,u32(i))
        kv.append(&out,string(msg[:]))
    }
    kv.append(&out,"\" } ]")
    return !out.overflow && update_object(it,[]Change{{"finish_graphs",kv.written(&out)}})
}

apply_shared_finish :: proc(h:fe.Host,size:u32) -> bool {
    if !in_document() || busy() || size<56 || (size-16)%size_of(pins.Row)!=0 ||
       (size-16)/size_of(pins.Row)>u32(len(scratch())/52) { return false }
    saved:=arena.used
    defer arena.used=saved
    p:=cast([^]u8)room_memory(size)
    if p==nil || read_chunks(h,"mnt/net/finish",p[:size])!=i32(size) { return false }
    face:=(cast(^pins.Face)p)^
    rows:=(cast([^]pins.Row)p[16:])[:(size-16)/size_of(pins.Row)]
    return apply_finish(face,rows)
}

transfer_finish:struct {
    face:pins.Face,
    revision:u32,
    rows:[]pins.Row,
    at:int,
    queued:bool,
}

finish_input :: proc(index:u32,row:pins.Row) {
    t:=&transfer_finish
    if t.queued { return }
    if index==0 {
        t.at=0
        if !in_document() || busy() {
            notice("Apply needs an editable world document.")
            return
        }
        n:=row[1]
        if row[0]!=pins.FIELD_TAG || n<2 || n>u32(len(scratch())/52) || row[3]<1 || row[3]>len(preview_faces) { return }
        t.face,t.revision=preview_faces[row[3]-1],doc.history.revision
        if len(t.rows)<int(n) {
            ptr:=cast([^]pins.Row)room_memory(n*size_of(pins.Row))
            if ptr==nil { return }
            t.rows=ptr[:n]
        }
    }
    if int(index)!=t.at || int(index)>=len(t.rows) { t.at=0; return }
    t.rows[t.at]=row
    t.at+=1
    if t.at==int(t.rows[0][1]) {
        if replication.journal && t.revision==doc.history.revision && face_present(t.face) {
            t.queued=true
            return
        }
        if !replication.journal && t.revision==doc.history.revision && apply_finish(t.face,t.rows[:t.at]) {
            doc.saving=true
        } else { notice("Face or graph changed. Drop the finish again.") }
        t.at=0
    }
}

// Send only the explicit Apply gesture. The preview binding remains local.
// Never mutate this replica before the authority orders the edit.
send_finish :: proc(r:draw.Ring) -> bool {
    t:=&transfer_finish
    if !t.queued { return true }
    defer { t.queued=false; t.at=0 }
    data,_:=draw.tail(r)
    size:=size_of(t.face)+t.at*size_of(pins.Row)
    if size+12>len(data) { notice("Finish exceeds the event grant."); return true }
    p:=raw_data(data)
    put_word(p,0,0x31474646) // FFG1
    put_word(p,4,t.revision)
    put_word(p,8,u32(size))
    copy(data[12:],(cast([^]byte)&t.face)[:size_of(t.face)])
    copy(data[28:],(cast([^]byte)raw_data(t.rows))[:size-16])
    return draw.submit(r,.World_Event,data[:12+size])==.None
}
