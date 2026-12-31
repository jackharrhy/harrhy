package session

import "base:runtime"
import q "../../../shared/quality"

// A viewer owns its own instance. No graphics decisions are serialized.
menu: q.Menu
resolution: q.Resolution
extent: [2]u32
panel: q.Panel
painted: u32
rect: [6]u32

@(export)
quality_size :: proc "c" (w,h:u32) -> uintptr {
    context=runtime.default_context()
    extent=q.scene_extent(&resolution,menu.mode,{w,h})
    return uintptr(&extent)
}

@(export)
quality_auto :: proc "c" () -> bool {return menu.mode==.Auto}

@(export)
quality_sample :: proc "c" (w,h:u32,ms:f64) {
    context=runtime.default_context()
    if menu.mode==.Auto && resolution.output=={w,h} { q.observe_scene(&resolution,ms) }
}

@(export)
quality_key :: proc "c" (code,state:u32) -> bool {
    context=runtime.default_context()
    return q.key(&menu,code,state)
}

@(export)
quality_pointer :: proc "c" (w,h:u32,x,y:f32,kind,buttons:u32) -> bool {
    context=runtime.default_context()
    return q.pointer(&menu,{w,h},{x,y},kind,buttons)
}

@(export)
quality_release :: proc "c" () {
    context=runtime.default_context()
    q.reveal(&menu)
}

@(export)
quality_hide :: proc "c" () {
    context=runtime.default_context()
    q.hide(&menu)
}

@(export)
quality_layout :: proc "c" (w,h:u32) -> uintptr {
    context=runtime.default_context()
    if !menu.visible { return 0 }
    b:=q.bounds({w,h})
    rect={b.x,b.y,b.z,q.WIDTH,q.height(&menu),menu.revision}
    return uintptr(&rect)
}

@(export)
quality_pixels :: proc "c" () -> uintptr {
    context=runtime.default_context()
    if painted!=menu.revision {
        q.paint(&menu,&panel)
        painted=menu.revision
    }
    return uintptr(&panel)
}
