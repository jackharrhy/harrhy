package mapedit

import "engine:mapdata"
import kv "computer:kv3"

Route :: struct { source, tap, level, master: u32 }

Connection :: struct {
    from, to, inlet: u32,
    span: ^kv.Item,
}

@(private)
connections :: proc(root:^kv.Value,mem:^[]byte,overflow:^bool) -> ([]Connection,bool) {
    rows,it,ok:=array(root,"wires",mem,overflow,Connection)
    if !ok { return nil,false }
    n:=0
    for ; it!=nil; it=it.next {
        v:=it.value
        mode:=kv.text(kv.get(v,"mode"))
        if mode!="patch" && mode!="bus" { continue }
        if mode=="patch" {
            p,err:=mapdata.read_patch(v,field)
            if err!="" { return nil,false }
            rows[n]={u32(p.from_brush),u32(p.to_brush),u32(p.inlet),it}
        } else {
            rows[n]={kv.unsigned(kv.get(v,"from_brush")),kv.unsigned(kv.get(v,"to_brush")),1,it}
        }
        n+=1
    }
    return rows[:n],true
}

Patch_Save :: struct {
    out: kv.Buffer,
    cursor, last: u32,
    field: ^kv.Field,
}

patch_begin :: proc(doc:^Source) -> Patch_Save {
    return {out=kv.buffer(doc.draft),field=kv.field(doc.root,"wires")}
}

// Append positions in source order, then replace only changed studio wires.
position :: proc(doc:^Source, save:^Patch_Save, b:^Brush, bay,delta:Vec, rack:bool) -> bool {
    it:=b.item
    f:=save.field
    at:=it.end-1
    tail:=at
    key:="rack_offsets" if rack else "pos"
    pose:=kv.field(it.value,key)
    if pose!=nil {
        at,tail=pose.begin,pose.end
    } else if !rack { return false }
    if at<save.cursor || tail>doc.size || (f!=nil && tail>f.begin) { return false }
    out:=&save.out
    kv.append(out,string(doc.source[save.cursor:at]))
    if rack {
        if pose==nil { kv.append(out," rack_offsets = ") }
        kv.append(out,"[")
        put_point(out,bay)
        kv.append(out," ")
        put_point(out,delta)
        kv.append(out,"]")
    } else { put_point(out,b.pos+delta) }
    save.cursor=tail
    return !bool(out.overflow)
}

disconnect :: proc(doc:^Source,save:^Patch_Save,c:Connection) -> bool {
    start:=c.span.begin
    if start<save.cursor || c.span.end>doc.size { return false }
    for start>save.cursor && doc.source[start-1]<=' ' { start-=1 }
    kv.append(&save.out,string(doc.source[save.cursor:start]))
    save.cursor=c.span.end
    return !bool(save.out.overflow)
}

patch_list :: proc(doc:^Source,save:^Patch_Save) -> bool {
    f:=save.field
    data:=doc.source[:doc.size]
    last:=doc.size
    if f!=nil {
        if f.end>doc.size || f.end==0 || data[f.end-1]!=']' { return false }
        last=f.end-1
    } else {
        for last>0 && data[last-1]<=' ' { last-=1 }
        if last==0 || data[last-1]!='}' { return false }
        last-=1
    }
    if last<save.cursor { return false }
    trim:=last
    for trim>save.cursor && data[trim-1]<=' ' { trim-=1 }
    kv.append(&save.out,string(data[save.cursor:trim]))
    if f==nil { kv.append(&save.out,"\n    wires = [") }
    save.last=last
    return !bool(save.out.overflow)
}

patch_end :: proc(doc:^Source,save:^Patch_Save) -> (u32,bool) {
    if save.last!=0 {
        kv.append(&save.out,"\n    ")
        if save.field==nil { kv.append(&save.out,"]\n") }
        save.cursor=save.last
    }
    if save.cursor==0 { return 0,true }
    kv.append(&save.out,string(doc.source[save.cursor:doc.size]))
    return save.out.used,!bool(save.out.overflow)
}

write_patch :: proc(save:^Patch_Save,dst:u32,r: Route,inlet: int,mixer:bool) {
    storage:[48]byte
    id:=kv.buffer(storage[:])
    kv.append(&id,"patch_")
    kv.integer(&id,dst)
    kv.append(&id,"_")
    kv.integer(&id,u32(inlet))
    p:=mapdata.Patch{id=kv.written(&id),from_brush=i64(r.source),to_brush=i64(dst),
                      inlet=i64(inlet),tap=i64(r.tap),level=i64(r.level),master=i64(r.master)}
    out:=&save.out
    kv.append(out,"\n        { mode = \"patch\"")
    for field in mapdata.Patch_Field {
        if (field==.level || field==.master) && (inlet==0 || !mixer) { continue }
        key,value:=mapdata.patch_field(p,field)
        kv.append(out," ")
        kv.append(out,key)
        kv.append(out," = ")
        write_atom(out,value)
    }
    kv.append(out," }")
}
