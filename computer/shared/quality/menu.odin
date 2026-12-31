package quality

// One viewer owns this state. Neither input nor the selected scale belongs
// to a shared document, a cartridge, or the room's input journal.
Menu :: struct {
    mode: Quality,
    visible, expanded, pressed: bool,
    hover: int,
    revision: u32,
}

WIDTH :: 232
HEADER :: 44
ROW :: 36
HEIGHT :: HEADER+4*ROW+6
Panel :: [WIDTH*HEIGHT]u32
names := [Quality]string{.Auto="Auto", .Low="Low", .Medium="Medium", .High="High"}
details := [Quality]string{.Auto="Adaptive", .Low="67%", .Medium="83%", .High="100%"}

height :: proc(m: ^Menu) -> u32 { return HEIGHT if m.expanded else HEADER }

// The pointer and the dropdown use the same transform in logical units.
// Reserve the expanded height even when closed so the header stays put.
bounds :: proc(view: [2]u32) -> [4]u32 {
    pad:=min(16,min(view.x,view.y)/12)
    width:=max(1,min(WIDTH,view.x-2*pad,(view.y-2*pad)*WIDTH/HEIGHT))
    return {pad,pad,width,max(1,width*HEIGHT/WIDTH)}
}

hide :: proc(m: ^Menu) {
    m.visible,m.expanded,m.pressed=false,false,false
    m.hover=-1
}

reveal :: proc(m: ^Menu) {
    if m.visible { return }
    m.visible=true
    m.hover=-1
    m.revision+=1
}

@(private)
select :: proc(m: ^Menu, row: int) {
    if row==0 {
        m.expanded=!m.expanded
        m.hover=int(m.mode)+1 if m.expanded else 0
    } else {
        m.mode=Quality(row-1)
        m.expanded=false
        m.hover=-1
    }
    m.revision+=1
}

key :: proc(m: ^Menu, code,state: u32) -> bool {
    if code==41 && state==1 {
        if !m.visible { reveal(m); return false } // let World release capture
        if m.expanded { select(m,0) } else { hide(m) }
        return true
    }
    if !m.visible || state==0 { return false }
    switch code {
    case 40,44:
        if state==1 { select(m,max(0,m.hover) if m.expanded else 0) }
    case 81,82:
        if !m.expanded { select(m,0) }
        else {
            m.hover=1+(max(1,m.hover)-1+(1 if code==81 else 3))%4
            m.revision+=1
        }
    case: return false
    }
    return true
}

pointer :: proc(m: ^Menu, view: [2]u32, pos: [2]f32, kind,buttons: u32) -> bool {
    if !m.visible || kind==4 { return false }
    b:=bounds(view)
    local:=(pos-[2]f32{f32(b.x),f32(b.y)})*f32(WIDTH)/f32(b.z)
    inside:=local.x>=0 && local.x<WIDTH && local.y>=0 && local.y<f32(height(m))
    row:=-1
    if inside && local.y<HEADER+4*ROW {
        row=0 if local.y<HEADER else 1+(int(local.y)-HEADER)/ROW
    }
    if kind==0 && row!=m.hover { m.hover=row; m.revision+=1 }
    if kind==1 {
        if !inside { hide(m); return false }
        m.pressed=true
        if buttons&1!=0 && row>=0 { select(m,row) }
    }
    if kind==2 && m.pressed { m.pressed=false; return true }
    return inside || m.pressed
}
