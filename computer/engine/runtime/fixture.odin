package simulation

import layout "engine:layout"

import "engine:mapedit"
import "engine:mapdata"

Lamp_Edit :: layout.Lamp_Edit

lamp_controls := [?]string{"Energy","Range","Red","Green","Blue","Move X","Move Y","Move Z"}

// Select the visible housing, including non-solid tubes. A wall blocks the ray.
pick_fixture :: proc(limit: f32) -> bool {
    nearest := limit
    light, mount: u32
    eye, ray := player_eye(), player_gaze()
    for &f in doc.index.fixtures {
        b := mapedit.find(doc.index,f.id)
        if b==nil { continue }
        if b.parent!=0 {
            b=mapedit.find(doc.index,b.parent)
            if b==nil || !b.pickable { continue }
        }
        if !b.box { continue }
        lo,hi,rot:=b.lo,b.hi,b.rot
        mid:=(lo+hi)*0.5
        origin:=mid+rotate_brush(eye-mid,rot,true)
        t:=trace_bounds(lo-origin,hi-origin,rotate_brush(ray,rot,true),nearest)
        if t<=0.015 || t>=nearest { continue }
        nearest,light,mount=t,f.id,b.id
    }
    if light==0 { return false }
    picker={id=light,revision=doc.history.revision,hover=0,opened=view_clock,count=len(lamp_controls),lamp={mount=mount}}
    studio.refresh=true
    return true
}

apply_lamp :: proc() {
    if busy() || picker.revision!=doc.history.revision { return }
    steps:=picker.lamp.steps
    if steps[5]!=0 || steps[6]!=0 || steps[7]!=0 {
        delta:=Vec{f32(steps[5]),f32(steps[6]),f32(steps[7])}*0.125
        _=transform_item(picker.lamp.mount,delta,.Move)
        return
    }
    for &f in doc.index.fixtures {
        if f.id!=picker.id { continue }
        l:=f.spec
        field:mapdata.Light_Field
        if steps[0]!=0 {
            field=.energy
            l.energy=max(0,l.energy+f64(steps[0])*0.25)
        } else if steps[1]!=0 {
            field=.range
            l.range=max(0.5,l.range+f64(steps[1])*0.5)
        } else {
            if steps[2]==0 && steps[3]==0 && steps[4]==0 { return }
            field=.color
            for i in 0..<3 {
                if steps[i+2]!=0 { l.color[i]=clamp(l.color[i]+f64(steps[i+2])*0.05,0,1) }
            }
        }
        _=stage(mapedit.lamp(&doc.text,f.id,l,field))
        return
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
