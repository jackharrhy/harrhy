#+build !freestanding
package quality

import "core:testing"

@(test)
scene_size_and_recovery :: proc(t: ^testing.T) {
    r: Resolution
    size:=[2]u32{1920,1080}
    testing.expect(t,scene_extent(&r,.High,size)==size)
    testing.expect(t,scene_extent(&r,.Medium,size)=={1600,900})
    testing.expect(t,scene_extent(&r,.Low,size)=={1280,720})
    testing.expect(t,scene_extent(&r,.Auto,size)==size)
    for _ in 0..<24 { observe_scene(&r,32) }
    testing.expect(t,scene_extent(&r,.Auto,size)=={1280,720})
    for _ in 0..<17 { observe_scene(&r,7) }
    testing.expect(t,r.step==8)
    observe_scene(&r,7)
    testing.expect(t,r.step==9)
    for _ in 0..<24 { observe_scene(&r,12) }
    testing.expect(t,r.step==9)
    for _ in 0..<54 { observe_scene(&r,6) }
    testing.expect(t,scene_extent(&r,.Auto,size)==size)
    for _ in 0..<6 { observe_scene(&r,18) }
    testing.expect(t,r.step==11)
    testing.expect(t,scene_extent(&r,.Auto,{901,701})=={901,701})
    testing.expect(t,scene_extent(&r,.Low,{1,1})=={1,1})
}

@(test)
auto_starts_at_native_and_ignores_a_single_hitch :: proc(t: ^testing.T) {
    r: Resolution
    size:=[2]u32{1920,1080}
    testing.expect(t,scene_extent(&r,.Auto,size)==size)
    observe_scene(&r,250)
    for _ in 0..<5 { observe_scene(&r,8) }
    testing.expect(t,r.step==12 && r.changes==0)
    for _ in 0..<24 { observe_scene(&r,20) }
    testing.expect(t,r.step==8 && r.changes==4)
    for _ in 0..<120 { observe_scene(&r,20) }
    testing.expect(t,r.step==8 && r.changes==4)
    for _ in 0..<17 { observe_scene(&r,5) }
    testing.expect(t,scene_extent(&r,.Auto,{1024,768})=={1024,768})
    testing.expect(t,r.fast_windows==0 && r.count==0 && r.total==0)
}

@(test)
viewer_controls :: proc(t: ^testing.T) {
    m: Menu
    v:=[2]u32{1280,720}
    testing.expect(t,m.mode==.Auto && !m.visible)
    testing.expect(t,!key(&m,41,1) && m.visible)
    testing.expect(t,pointer(&m,v,{122,38},1,1) && m.expanded)
    testing.expect(t,pointer(&m,v,{122,38},2,0))
    testing.expect(t,pointer(&m,v,{122,115},1,1) && m.mode==.Low)
    // The selected row is now outside the collapsed header.
    testing.expect(t,pointer(&m,v,{122,115},2,0))
    testing.expect(t,key(&m,40,1) && key(&m,82,1) && key(&m,40,1))
    testing.expect(t,m.mode==.Auto && !m.expanded)
    testing.expect(t,!pointer(&m,v,{400,300},1,1) && !m.visible)
    testing.expect(t,!pointer(&m,v,{122,38},1,1))
}
