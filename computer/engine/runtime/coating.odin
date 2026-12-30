// A stroke is one ordinary world edit. Never journal camera-space coordinates,
// atlas offsets or references into the current compiled room.
package simulation

import layout "engine:layout"

import "core:math/linalg"
import "engine:wear"
import kv "computer:kv3"

coat_tools := [?]string{"Wear","Repaint","Restore"}

Coat_Brush :: layout.Coat_Brush

brush_tool: Coat_Brush
coat_dirty: bool

coat_cancel :: proc(exit: bool) {
    if brush_tool.used>0 { coat_dirty = true }
    brush_tool.used,brush_tool.button = 0,0
    if exit {
        if brush_tool.view!=0 { coat_dirty=true }
        brush_tool.mode,brush_tool.view=0,0
    }
}

coat_origin :: proc(obj: ^kv.Value) -> Vec {
    lo,hi: Vec
    if kind_of(obj)=="box" && object_box(obj,&lo,&hi) { return (lo+hi)*0.5 }
    return kv.point(kv.get(obj,"pos"))
}

coat_hit :: proc() -> (Chart_View,Vec,bool) {
    c,p,ok := receiver_hit(player_eye(),player_gaze(),0.001,100)
    if !ok || c.brush==0 || (c.feed!=2 && layer_at(chart_face(c),c.surface)==0 && !matches_target(preview_faces[0],chart_face(c),c.surface)) { return {},{},false }
    return c,p,true
}

coat_sample :: proc() {
    b := &brush_tool
    if b.button==0 { return }
    if !in_document() || busy() || b.revision!=doc.history.revision {
        coat_cancel(false)
        return
    }
    c,p,ok := coat_hit()
    if !ok || c.brush!=b.id || c.part!=b.part {
        coat_release()
        return
    }
    it := find_item(c.brush)
    if it==nil { coat_cancel(true); return }
    rot := rotation_of(it.value)
    n := rotate_brush(linalg.normalize(linalg.cross(c.u,c.v)),rot,true)
    point := rotate_brush(p-coat_origin(it.value),rot,true)
    if b.used==0 {
        b.normal=n
    } else {
        d := point-b.samples[b.used-1]
        if dot(n,b.normal)<0.9999 || abs(dot(d,b.normal))>0.005 {
            coat_release()
            return
        }
        if dot(d,d)<b.radius*b.radius*0.0025 { return }
    }
    if b.used==len(b.samples) {
        count := max(16,2*b.used)
        if u64(count)*size_of(Vec)>u64(max(u32)) { coat_cancel(false); return }
        data := cast([^]Vec)room_memory(u32(count)*size_of(Vec))
        if data==nil { coat_cancel(false); notice("No room for stroke."); return }
        copy(data[:count],b.samples)
        b.samples=data[:count]
    }
    b.samples[b.used]=point
    b.used+=1
    coat_dirty=true
}

coat_mode :: proc(b: ^Coat_Brush) -> u32 {
    if b.button==2 && b.mode<=2 { return 3-b.mode }
    return b.mode
}

coat_release :: proc() {
    b := &brush_tool
    defer coat_cancel(false)
    if b.used==0 || busy() || !in_document() || b.revision!=doc.history.revision { return }
    it := find_item(b.id)
    if it==nil { return }
    out := kv.buffer(scratch())
    if f:=kv.field(it.value,"finish_strokes"); f!=nil {
        if f.end<=f.begin || source()[f.end-1]!=']' { notice("Invalid stroke list."); return }
        kv.append(&out,string(source()[f.begin:f.end-1]))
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
    kv.coordinate(&out,f64(b.profile.core))
    kv.append(&out," opacity = ")
    kv.coordinate(&out,f64(b.profile.opacity))
    kv.append(&out," falloff = ")
    kv.integer(&out,b.profile.curve)
    kv.append(&out," mode = ")
    kv.integer(&out,coat_mode(b))
    kv.append(&out," points = [")
    for p in b.samples[:b.used] {
        kv.append(&out," ")
        put_point(&out,p)
    }
    kv.append(&out," ] } ]")
    if out.overflow || !update_object(it,[]Change{{"finish_strokes",kv.written(&out)}}) {
        notice("Could not save stroke. Kept previous map.")
    }
}

coat_pointer :: proc(e: ^Input_Event) -> bool {
    b := &brush_tool
    if b.mode==0 { return false }
    switch e.u[1] {
    case 1:
        button := e.u[0]&3
        if b.button!=0 || (button!=1 && button!=2) || busy() { return true }
        c,_,ok := coat_hit()
        if !ok { notice("Aim at a painted finish."); return true }
        b.id,b.part,b.revision,b.button=c.brush,c.part,doc.history.revision,button
        coat_sample()
    case 2:
        if b.button!=0 && e.u[0]&b.button==0 { coat_sample(); coat_release() }
    case 3:
        if b.button==0 && e.f[5]!=0 {
            b.radius=clamp(b.radius*(1.2 if e.f[5]>0 else 1/1.2),0.05,4)
        }
    case 4: coat_cancel(true); return false
    case: return false
    }
    return true
}

brush_dials := [?]string{"View","Radius","Hardness","Opacity","Falloff","Tool"}
brush_curves := [?]string{"Smooth","Linear","Bell"}
brush_views := [?]string{"Shaded","Paint","Coverage","Brush X","Brush Y","Brush Z","Base","Contact","Edge"}

adjust_brush :: proc(delta:f32) {
    b:=&brush_tool
    step:=1 if delta>0 else -1
    cycle:=proc(i:u32,amount,count:int) -> u32 { return u32((int(i)+amount+count)%count) }
    switch finish_selected() {
    case 0:
        b.view=cycle(b.view,step,len(brush_views))
        coat_dirty=true
    case 1: b.radius=clamp(b.radius*(1.2 if step>0 else 1/1.2),0.05,4)
    case 2: b.profile.core=clamp(b.profile.core+0.05*f32(step),0,1)
    case 3: b.profile.opacity=clamp(b.profile.opacity+0.05*f32(step),0.05,1)
    case 4: b.profile.curve=1+cycle(b.profile.curve-1,step,len(brush_curves))
    case 5: b.mode=1+cycle(b.mode-1,step,len(coat_tools))
    }
}
