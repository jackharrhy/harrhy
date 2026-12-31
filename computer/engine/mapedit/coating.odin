package mapedit

import kv "computer:kv3"

Profile :: struct {
    width, length, height, band, segments: f32,
    barrel: bool,
    names: [3]string,
}

Stroke :: struct {
    part: u32,
    normal: Vec,
    radius, mode, hardness, opacity, falloff: f32,
    points: []Vec,
}

Layer :: struct {
    material, rows: string,
    part, normal, offset, slot: u32,
    source: ^kv.Item,
}

@(private)
array :: proc(obj:^kv.Value,key:string,mem:^[]byte,overflow:^bool,$T:typeid) -> ([]T,^kv.Item,bool) {
    a:=kv.get(obj,key)
    if a==nil { return nil,nil,true }
    if a.kind!=.Array { return nil,nil,false }
    items:=take(mem,int(a.count),T)
    if len(items)!=int(a.count) { overflow^=true; return nil,nil,false }
    return items,a.items,true
}

@(private)
coating :: proc(b:^Brush,mem:^[]byte,overflow:^bool,slot_id:^u32)->bool {
    obj:=b.item.value
    choices,c,valid_choices:=array(obj,"finishes",mem,overflow,string)
    if !valid_choices { return false }
    for &name in choices {
        name=kv.text(c.value)
        c=c.next
    }
    b.finishes=choices
    if params:=kv.get(obj,"params"); len(choices)>0 && params!=nil {
        profiles:=take(mem,1,Profile)
        if len(profiles)==0 { overflow^=true; return false }
        b.profile=&profiles[0]
        b.profile^={
            width=f32(kv.number(kv.get(params,"width"))),
            length=f32(kv.number(kv.get(params,"length"))),
            height=f32(kv.number(kv.get(params,"height"))),
            band=f32(kv.number(kv.get(params,"band"))),
            segments=f32(kv.number(kv.get(params,"segments"))),
            barrel=kv.text(kv.get(obj,"finish_profile"))=="barrel",
            names={kv.text(kv.get(params,"wall")),kv.text(kv.get(params,"floor")),kv.text(kv.get(params,"ceiling"))},
        }
    }
    layers,it,ok:=array(obj,"finish_graphs",mem,overflow,Layer)
    if !ok { return false }
    for &l in layers {
        v:=it.value
        rows:=kv.text(kv.get(v,"rows"))
        if len(rows)<104 || len(rows)%52!=0 { return false }
        slot_id^+=1
        l={material=kv.text(kv.get(v,"material")),rows=rows,part=kv.unsigned(kv.get(v,"part")),
           normal=kv.unsigned(kv.get(v,"normal")),offset=kv.unsigned(kv.get(v,"offset")),
           source=it,slot=slot_id^}
        it=it.next
    }
    b.layers=layers
    strokes,p,valid:=array(obj,"finish_strokes",mem,overflow,Stroke)
    if !valid { return false }
    for &s in strokes {
        v:=p.value
        points,item,good:=array(v,"points",mem,overflow,Vec)
        if !good || len(points)==0 { return false }
        for &pt in points {
            pt,ok=kv.try_point(item.value)
            if !ok { return false }
            item=item.next
        }
        s={part=kv.unsigned(kv.get(v,"part")),normal=kv.point(kv.get(v,"normal")),
           points=points,radius=f32(kv.number(kv.get(v,"radius"))),
           mode=f32(kv.unsigned(kv.get(v,"mode"))),
           hardness=clamp(f32(kv.number(kv.get(v,"hardness"))),0,1),
           opacity=clamp(f32(kv.number(kv.get(v,"opacity"),1)),0,1),
           falloff=f32(kv.unsigned(kv.get(v,"falloff")))}
        p=p.next
    }
    b.strokes=strokes
    return true
}
