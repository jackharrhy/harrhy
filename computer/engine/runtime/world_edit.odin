package simulation

// A seat proposes a tool action. The simulation resolves the target using
// the acting player's pose, never the display's viewport or cursor.
world_edit :: proc(key, id: u32) -> bool {
    if !in_document() || busy() { return false }
    switch key {
    case 22: doc.saving=true; return true
    case 29,28: return doc_undo(key==28)
    }
    arrow:=key&255
    if arrow<79 || arrow>82 || key>1023 { return false }
    v:=editor()
    old:=studio
    defer studio=old
    studio.eye,studio.yaw,studio.tilt=v.eye,v.heading,session.pitch
    studio.x,studio.y=v.width*0.5,v.height*0.5
    target:=id
    if target==0 { target=pick_item(&v,false).id }
    if target==0 { return false }
    studio.grid=0.125
    studio.tool="resize" if key&512!=0 else "move"
    nudge(target,arrow,key&256!=0)
    return doc.pending!=.Idle
}
