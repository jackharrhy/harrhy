package mapedit

import "computer:pins"
import kv "computer:kv3"

paint :: proc(doc:^Source,id:u32,b:Stroke) -> Candidate {
    it:=find_item(doc,id)
    if it==nil || len(b.points)==0 { return {} }
    out := kv.buffer(doc.work)
    if f:=kv.field(it.value,"finish_strokes"); f!=nil {
        if f.end<=f.begin || doc.source[:doc.size][f.end-1]!=']' { return {} }
        kv.append(&out,string(doc.source[:doc.size][f.begin:f.end-1]))
    } else {
        kv.append(&out,"[")
    }
    kv.append(&out,"\n        { part = ")
    kv.integer(&out,b.part)
    kv.append(&out," normal = ")
    put_point(&out,b.normal)
    kv.append(&out," radius = ")
    kv.coordinate(&out,f64(b.radius))
    kv.append(&out," hardness = ")
    kv.coordinate(&out,f64(b.hardness))
    kv.append(&out," opacity = ")
    kv.coordinate(&out,f64(b.opacity))
    kv.append(&out," falloff = ")
    kv.integer(&out,u32(b.falloff))
    kv.append(&out," mode = ")
    kv.integer(&out,u32(b.mode))
    kv.append(&out," points = [")
    for p in b.points {
        kv.append(&out," ")
        put_point(&out,p)
    }
    kv.append(&out," ] } ]")
    if out.overflow { return {} }
    return update_object(doc,it,[]Change{{"finish_strokes",kv.written(&out)}})
}

finish :: proc(doc:^Source,face:pins.Face,material:string,rows:[]pins.Row) -> Candidate {
    brush:=find(doc.index,face[0])
    if brush==nil || (face[2]==0 && material=="") { return {} }
    out:=kv.buffer(doc.work)
    kv.append(&out,"[ ")
    for &prev in brush.layers {
        if face[2]==0 {
            if prev.material==material { continue }
        } else if prev.part==face[1] && prev.normal==face[2] &&
                  abs(transmute(f32)prev.offset-transmute(f32)face[3])<0.001 { continue }
        kv.append(&out,string(doc.source[:doc.size][prev.source.begin:prev.source.end]))
        kv.append(&out," ")
    }
    if face[2]==0 {
        kv.append(&out,"{ scope = \"brush\" material = \"")
        kv.append(&out,material)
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
    if out.overflow { return {} }
    return update_object(doc,brush.item,[]Change{{"finish_graphs",kv.written(&out)}})
}
