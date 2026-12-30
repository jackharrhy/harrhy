package simulation

import layout "engine:layout"

import kv "computer:kv3"

Lamp_Edit :: layout.Lamp_Edit

lamp_controls := [?]string{"Energy","Range","Red","Green","Blue","Move X","Move Y","Move Z"}

// Select the visible housing, including non-solid tubes. A wall blocks the ray.
pick_fixture :: proc(limit: f32) -> bool {
    nearest := limit
    light, mount: u32
    eye, ray := player_eye(), player_gaze()
    for it:=doc.list.items; it!=nil; it=it.next {
        if kind_of(it.value)!="light" { continue }
        obj := it.value
        parent := kv.unsigned(kv.get(obj,"move_with"))
        if parent!=0 {
            obj=item_value(parent)
            if obj==nil || kv.get(obj,"pick_half")==nil { continue }
        }
        lo,hi: Vec
        if !object_box(obj,&lo,&hi) { continue }
        rot:=rotation_of(obj)
        mid:=(lo+hi)*0.5
        origin:=mid+rotate_brush(eye-mid,rot,true)
        t:=trace_bounds(lo-origin,hi-origin,rotate_brush(ray,rot,true),nearest)
        if t<=0.015 || t>=nearest { continue }
        nearest,light,mount=t,item_id(it.value),item_id(obj)
    }
    if light==0 { return false }
    picker={id=light,revision=doc.history.revision,hover=0,opened=view_clock,count=len(lamp_controls),lamp={mount=mount}}
    studio.refresh=true
    return true
}

lamp_values :: proc() -> (v:[8]f32) {
    obj:=item_value(picker.id)
    if obj==nil { return }
    v[0]=f32(kv.number(kv.get(obj,"energy"),1))
    v[1]=f32(kv.number(kv.get(obj,"range"),8))
    for i in 0..<3 {
        v[i+2]=1
        if c:=kv.get(obj,"color"); c!=nil { v[i+2]=f32(c.vec[i]) }
        v[i+5]=kv.point(kv.get(item_value(picker.lamp.mount),"pos"))[i]
    }
    increment:=[8]f32{0.25,0.5,0.05,0.05,0.05,0.125,0.125,0.125}
    for step,i in picker.lamp.steps {
        v[i]+=f32(step)*increment[i]
        if i<2 { v[i]=max(v[i],0.0 if i==0 else 0.5) }
        else if i<5 { v[i]=clamp(v[i],0,1) }
    }
    return
}

apply_lamp :: proc() {
    if busy() || picker.revision!=doc.history.revision { return }
    v:=lamp_values()
    // A gesture edits one property group. All three channels or axes commit together.
    s:=picker.lamp.steps
    if s[5]!=0 || s[6]!=0 || s[7]!=0 {
        delta:=Vec{f32(s[5]),f32(s[6]),f32(s[7])}*0.125
        _=transform_item(picker.lamp.mount,delta,.Move)
        return
    }
    label:Label
    if s[0]!=0 || s[1]!=0 {
        i:=0 if s[0]!=0 else 1
        decimal(&label,v[i])
        _=modify_field(picker.id,"energy" if i==0 else "range",text(&label),false)
    } else if s[2]!=0 || s[3]!=0 || s[4]!=0 {
        put(&label,"color(")
        for i in 2..<5 { decimal(&label,v[i]);put(&label,",") }
        put(&label,"1)")
        _=modify_field(picker.id,"color",text(&label),false)
    }
}

adjust_lamp :: proc(delta:f32) {
    i:=max(0,picker.hover)
    for &s,j in picker.lamp.steps {
        if i==i32(j) || (i>=5 && j>=5) || (i>=2 && i<5 && j>=2 && j<5) { continue }
        s=0
    }
    picker.lamp.steps[i]+=1 if delta>0 else -1
}
