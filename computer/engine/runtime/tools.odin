// A tool builds one candidate in borrowed storage. The document writer
// validates it before recording a history entry or changing the selection.
package simulation

import "engine:mapedit"

terrain_tool :: proc() -> bool { return matches_name(studio.tool, "t_", true) }

studio_tool :: proc(name: string) {
    studio.count, studio.mode, studio.tool = 0, .None, name
    switch name {
    case "place":
        if studio.shape == "spawn_player" { notice("Click floor to add start. R turns, Shift+R turns 45 degrees.") }
    case "draw": notice("Click footprint, Enter extrudes, +/- height")
    case "clip": notice("Click two points, F mode, Enter cuts")
    case "vertex": notice("Drag point. I insert, Del remove")
    case: notice(terrain_tool() ? "Drag to sculpt. +/- radius" : "")
    }
}

shape_mode :: proc(name: string) {
    obj := mapedit.find(doc.index,doc.selected)
    valid := obj != nil && obj.box
    a,b:Vec
    if valid { a,b=obj.lo,obj.hi }
    if name == "draw" {
        studio.plane = valid ? b.y : 0
    } else {
        if !valid { notice("Select a brush first."); return }
        studio.plane = a.y
    }
    studio_tool(name)
    if name == "vertex" && len(obj.points)==0 { shape_request(6, a, b) }
}

place_item :: proc(shape:string,pos:Vec) -> b32 {
    if busy() { return false }
    v:=editor()
    dir:=studio_forward()
    dir.y=0
    return b32(stage(mapedit.place(&doc.text,{
        shape=shape,mat=studio.mat,first_room=string(v.first_room),device=device_preset(shape),
        pos=pos,size=studio.size,direction=normal(dir),rotation=studio.rotation,
    })))
}

rotate_item :: proc(degrees:f32) -> b32 {
    angle:=degrees*PI/180
    return b32(!busy() && stage(mapedit.rotate(&doc.text,degrees,sine(angle),sine(angle+HALF_PI))))
}

shape_commit :: proc() {
    switch studio.tool {
    case "clip":
        if studio.count < 2 { notice("Pick two points for a cut."); return }
        shape_request(3+studio.clip, studio.points[0], studio.points[1])
    case "draw":
        if studio.count < 3 { notice("Pick at least three points."); return }
        if !busy() { stage(mapedit.extrude(&doc.text,studio.points[:studio.count],studio.rise,studio.mat)) }
    }
    studio_tool("move")
}

point_edit :: proc(op: int) {
    v := editor()
    obj := mapedit.find(doc.index,doc.selected)
    if busy() || obj==nil || len(obj.points)==0 { return }
    if op!=0 && !obj.path && obj.kind!="convex" {
        notice("Indexed mesh. Drag vertices instead.")
        return
    }
    if op<0 && len(obj.points)<=(obj.path ? 2 : 4) { return }
    picked:=op!=0 ? point_pick(&v) : studio.vertex
    if stage(mapedit.point(&doc.text,picked,op,studio.drag,studio.axis*(studio.grid*2))) {
        studio.vertex=0
    }
}

tool_point :: proc(v: ^Editor_State) {
    p: Vec
    if terrain_tool() {
        g, hit := terrain_point(v)
        if g == nil || mapedit.find(doc.index,g.id) == nil {
            if studio.count == 0 { notice("Aim at terrain.") }
            return
        }
        doc.selected, p = g.id, hit
        if studio.count > 0 {
            if studio.tool == "t_flatten" { p.y = studio.points[0].y }
            if length(studio.points[studio.count-1]-p) < studio.radius*0.2 { return }
        }
    } else {
        p = on_plane(v)
        if studio.tool == "clip" && studio.count == 2 { studio.count = 0 }
    }
    if studio.count < len(studio.points) {
        studio.points[studio.count] = p
        studio.count += 1
    }
    studio.refresh = true
}

sculpt_commit :: proc() {
    if !busy() && stage(mapedit.sculpt(&doc.text,studio.points[:studio.count],studio.radius,studio.tool)) {
        studio.count=0
    }
}

paint_face :: proc(side:string,color:bool) {
    if !busy() { stage(mapedit.paint_face(&doc.text,side,color,studio.color,studio.mat)) }
}

paint_vertex :: proc(pick:Pick) {
    p,_,ok:=paint_target(pick)
    if ok && !busy() { stage(mapedit.paint_vertex(&doc.text,pick.id,p,paint_radii[studio.falloff],studio.color)) }
}
