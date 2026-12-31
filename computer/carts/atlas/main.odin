package atlas
import fe "computer:posix"
import "computer:paint"
import "computer:vector"
import "engine:scene"

foreign import bridge "footbag.o"
@(default_calling_convention="c")
foreign bridge {
    atlas_event :: proc(kind,x,y,wheel:i32) ---
    atlas_read :: proc(dst:rawptr,size:u32)->i32 ---
}
viewport: [2]f32
presented: bool
@(export)
fe_cart_init :: proc "c" (h:fe.Host)->fe.Error {
    context=fe.guest_context()
    caps:=fe.host_caps(h) or_return
    presented=false
    viewport={f32(caps.display_width),f32(caps.display_height)}
    return .None
}
@(export)
fe_cart_destroy :: proc "c" () {}
event :: proc(e:^fe.Event,rx:[^]u8) {
    if e.tag==.Viewport {viewport={f32(e.u[0]),f32(e.u[1])}}
    if e.tag==.Pointer && min(viewport.x,viewport.y)>0 {
        p:=fe.pointer(e)
        if p.kind!=0 || p.wheel_y!=0 {
            atlas_event(i32(p.kind),i32(960*p.x/viewport.x),i32(576*p.y/viewport.y),int(p.wheel_y>0)!=0?1:p.wheel_y<0?-1:0)
        }
    }
}
@(export)
fe_cart_tick :: proc "c" (h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    context=fe.guest_context()
    if err:=scene.input(rx[:n],event);err!=.None {return i32(err)}
    pixels,bytes:=paint.begin(tx,cap,960,576)
    if bytes<=0 {return bytes}
    if atlas_read(raw_data(pixels),u32(len(pixels)*4))==0 {
        if presented {return 0}
        // Run can open the cart without the local survey process.
        mask: [480*64]u8
        s:=vector.Scanout{mask[:],480,64}
        vector.legend(s,40,0,"Atlas",1,.Regular)
        vector.legend(s,40,24,"Start the survey picker from computer/",2,.Regular)
        vector.legend(s,40,44,"node tools/atlas/atlas.ts stitch",1,.Regular)
        palette:=[3]paint.Pixel{{247,248,244,255},{17,105,92,255},{20,46,54,255}}
        for &pixel,i in pixels {
            row:=i/1920-112
            pixel=palette[mask[row*480+i%960/2]] if row>=0 && row<64 else palette[0]
        }
    }
    presented=true
    return bytes
}
