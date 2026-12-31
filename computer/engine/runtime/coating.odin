// A stroke is one ordinary world edit. Never journal camera-space coordinates,
// atlas offsets or references into the current compiled room.
package simulation

import "engine:mapedit"

import layout "engine:layout"

import "core:math/linalg"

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

coat_origin :: proc(b: ^mapedit.Brush) -> Vec {
    if b.kind=="box" && b.box { return (b.lo+b.hi)*0.5 }
    return b.pos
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
    it := mapedit.find(doc.index,c.brush)
    if it==nil { coat_cancel(true); return }
    rot := it.rot
    n := rotate_brush(linalg.normalize(linalg.cross(c.u,c.v)),rot,true)
    point := rotate_brush(p-coat_origin(it),rot,true)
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
    if !stage(mapedit.paint(&doc.text,b.id,{
        part=b.part,normal=b.normal,radius=b.radius,hardness=b.profile.core,
        opacity=b.profile.opacity,falloff=f32(b.profile.curve),mode=f32(coat_mode(b)),points=b.samples[:b.used],
    })) {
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
