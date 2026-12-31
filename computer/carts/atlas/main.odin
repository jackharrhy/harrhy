package atlas

import "core:math"
import "core:strconv"
import "computer:draw"
import fe "computer:posix"
import v "computer:vector"

foreign import bridge "footbag.o"
@(default_calling_convention="c")
foreign bridge {
    atlas_request :: proc(view:^View) ---
    atlas_stop :: proc() ---
    atlas_read :: proc(dst:rawptr,size:u32,view:^View)->i32 ---
    atlas_saved :: proc(dir:i32,name:rawptr,location:^[3]f64)->i32 ---
    atlas_action :: proc(kind:i32,name:rawptr,location:^[3]f64)->i32 ---
}

viewport: [2]f32
features: u32
fonts: v.Fonts
face_data: [192*1024]byte
theme: v.Theme
dirty: bool
hide_names, hide_buildings: bool
width,height: int
work: [524288]u64
encoded: [4194304]byte
packet: [524288]u32
length: int

// Keep layout in points. Slug projects the scene into the actual pane.
resize :: proc(w,h:u32) {
    if w==0 || h==0 {return}
    viewport={f32(w),f32(h)}
    scale:=max(640/viewport.y, 800/viewport.x)
    x,y:=int(math.round(viewport.x*scale)),int(math.round(viewport.y*scale))
    if width==x && height==y {return}
    width,height,dirty=x,y,true
    cam.drag=.None
}

@(export)
fe_cart_init :: proc "c" (h:fe.Host)->fe.Error {
    context=fe.guest_context()
    caps:=fe.display_caps(h) or_return
    width,height,length=0,0,0
    hide_names,hide_buildings=false,false
    features=caps.feature_bits
    resize(caps.display_width,caps.display_height)
    base,requested={},{}
    busy,offline,cooldown,retry,status=false,false,0,0,""
    saved(0)
    v.load_theme(&theme,h,false)
    fonts={}
    if !v.load_face(&fonts,h,.UI,face_data[:]) { return .Invalid }
    return .None
}

@(export)
fe_cart_destroy :: proc "c" () {atlas_stop()}

survey: [32]byte
survey_n: int
busy,offline: bool
status: string
size_m, retry, cooldown: f64
cam: Camera
requested,base: View

saved :: proc(dir:i32) {
    loc: [3]f64
    survey_n=int(atlas_saved(dir,&survey,&loc))
    if survey_n==0 {loc={47.56055,-52.7112,320}}
    size_m=loc.z
    cam={pos=project(loc.x,loc.y),zoom=19}
    for cam.zoom>2 && size_m/metres(cam)>f64(min(width-280,height-36)-76) {cam.zoom-=1}
    cam.goal=cam.zoom
    dirty=true
}

event :: proc(e:^fe.Event,rx:[^]u8) {
    if e.tag==.Viewport {resize(e.u[0],e.u[1])}
    if e.tag!=.Pointer || min(viewport.x,viewport.y)<=0 {return}
    p:=fe.pointer(e)
    w,h:=f64(width-280),f64(height-36)
    x,y:=f64(p.x)*f64(width)/f64(viewport.x),f64(p.y)*f64(height)/f64(viewport.y)
    pos:=Point{x-w/2,y-h/2}
    span:=size_m/metres(cam)
    if p.kind==4 {cam.drag=.None; cam.velocity={}; return}
    if cam.drag!=.None {
        if p.kind==0 || p.kind==2 {move(&cam,pos,p.kind==2,&size_m);dirty=true}
        return
    }
    if p.wheel_y!=0 && x<w && y<h {
        zoom_by(&cam,clamp(-f64(p.wheel_y)/56,-2,2),pos)
        return
    }
    if p.kind!=1 {return}
    dirty=true
    status=""
    if x<w {
        if y>=h {return}
        if x>=20 && x<60 && y>=20 && y<100 {zoom_by(&cam,1 if y<60 else -1,{});return}
        if y>=20 && y<54 && x>=w-220 && x<w-20 {
            if x<w-106 {hide_buildings=!hide_buildings}
            else {hide_names=!hide_names}
            return
        }
        press(&cam,pos,span)
        return
    }
    if x<w+20 || x>w+260 {return}
    delta:=i32(-1) if x<w+60 else i32(1) if x>=w+220 else i32(0)
    if y>=128 && y<=172 && delta!=0 {
        size_m=max(16,4*math.round(size_m*(1.25 if delta>0 else 0.8)/4))
    }
    if y>=303 && y<=349 && !busy {
        if span>min(w,h)-24 {zoom_by(&cam,-1,{});return}
        loc:=[3]f64{latitude(cam.pos.y),longitude(cam.pos.x),size_m}
        busy=atlas_action(1,&survey,&loc)>0
        if !busy {status="Importer unavailable"}
    }
    if y>=448 && y<=492 && delta!=0 {saved(delta)}
    if survey_n==0 {return}
    if y>=506 && y<=550 && atlas_action(2,&survey,nil)<0 {status="Could not open World"}
    if y>=564 && y<=604 && atlas_action(3,&survey,nil)<0 {status="Could not reveal file"}
}

update :: proc(dt:f64) {
    if advance(&cam,dt) {dirty=true}
    if busy {
        done:=atlas_action(0,nil,nil)
        if done!=0 {
            busy=false
            if done>0 {saved(0);status="Saved map and Blender GLB"}
            else {status="Import failed"}
            dirty=true
        }
    }
    w,h:=f64(width-280),f64(height-36)
    cooldown-=dt
    retry-=dt
    if cooldown<=0 && (!covers(requested,cam,w,h) || (offline && retry<=0)) {
        requested=coverage(cam,w,h)
        atlas_request(&requested)
        cooldown=0.08
        retry=4
    }
    bytes:=atlas_read(&packet,size_of(packet),&base)
    if bytes>0 {length=int(bytes)/4; dirty=true; offline=false}
    if bytes<0 && !offline {offline=true;dirty=true}
}

@(export)
fe_cart_tick :: proc "c" (h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32)->i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]byte,n,dt:u32,r:draw.Ring)->fe.Error {
    context=fe.guest_context()
    fe.each_event(rx[:n],event) or_return
    update(clamp(f64(dt)/300,0.001,0.05))
    if !dirty || width==0 {return .None}
    src:=Reader{data=packet[:length]}
    // Reserve the unit rectangle and only the curves this view uses.
    // Streets and text take the remaining arena as Slug instances.
    curves,shapes:=u32(4),u32(1)
    if length>0 {
        curves+=u32(count(&src))
        shapes+=u32(count(&src))
    }
    b:=v.begin(work[:],u32(width),u32(height),.Graphite,{curves,shapes,0,4})
    if b==nil {return .No_Memory}
    panel(b,&src)
    if src.bad {return .Invalid}
    v.submit(r,b,encoded[:],.Graphite,features,&fonts) or_return
    dirty=false
    return .None
}

text :: proc(b:v.Canvas,x,y,px:f32,s:string,ink:u32) {
    v.run(b,&fonts,.UI,px,x,y,s,ink)
}

center :: proc(b:v.Canvas,x,y,px:f32,s:string,ink:u32) {
    text(b,x-v.measure(&fonts,.UI,px,s)/2,y,px,s,ink)
}

stepper :: proc(b:v.Canvas,x,y:f32,s:string) {
    v.rect(b,x,y,240,44,theme.bg_control)
    v.border(b,x,y,240,44,1,theme.border_idle)
    v.rect(b,x+40,y,1,44,theme.border_idle)
    v.rect(b,x+199,y,1,44,theme.border_idle)
    center(b,x+20,y+29,22,"<",theme.ink_secondary)
    center(b,x+220,y+29,22,">",theme.ink_secondary)
    v.clip(b,x+43,y,x+197,y+44)
    center(b,x+120,y+28,16,s,theme.ink_primary)
    v.unclip(b)
}

panel :: proc(b:v.Canvas,p:^Reader) {
    zoom,span:=f32(cam.zoom),f32(size_m/metres(cam))
    unit:=100*metres(cam)
    step:=math.pow(f64(10),math.floor(math.log10(unit)))
    m:=step*(5 if unit>=5*step else 2 if unit>=2*step else 1)
    bar:=f32(m/metres(cam))
    buffers:[4][32]byte
    size:=distance(&buffers[0],size_m)
    scale:=distance(&buffers[1],m)
    lat:=strconv.write_float(buffers[2][:],latitude(cam.pos.y),'f',6,64,{})
    lon:=strconv.write_float(buffers[3][:],longitude(cam.pos.x),'f',6,64,{})
    name:=string(survey[:survey_n])
    message:=status
    if message=="" && offline {message="Map tiles unavailable"}
    if message=="" && length==0 {message="Loading map..."}
    w,h:=f32(width-280),f32(height-36)
    cx,cy:=w/2,h/2
    pal:=&theme
    ink,sub,accent:=pal.ink_primary,pal.ink_secondary,pal.signal_accent
    v.rect(b,0,0,w,h,0xff24211f)
    v.clip(b,0,0,w,h)
    if length>0 {map_layers(b,p,cx,cy,zoom,span)}
    left,top:=cx-span/2,cy-span/2
    shade:=u32(0x60101010)
    if top>0 {v.rect(b,0,0,w,top,shade)
    v.rect(b,0,h-top,w,top,shade)}
    if left>0 {v.rect(b,0,top,left,span,shade)
    v.rect(b,w-left,top,left,span,shade)}
    v.border(b,left,top,span,span,1.5,accent)
    for i in 0..=1 {
        for j in 0..=1 {
            x,y:=left+f32(i)*span,top+f32(j)*span
            v.rect(b,x-6,y-6,13,13,pal.bg_win)
            v.rect(b,x-4,y-4,9,9,accent)
        }
    }
    v.rect(b,cx-10,cy-1,21,2,accent)
    v.rect(b,cx-1,cy-10,2,21,accent)
    v.unclip(b)
    v.rect(b,20,20,40,80,pal.bg_surface)
    v.border(b,20,20,40,80,1,pal.border_idle)
    v.rect(b,20,60,40,1,pal.border_idle)
    center(b,40,47,22,"+",ink)
    center(b,40,86,22,"-",ink)
    v.rect(b,w-220,20,200,34,pal.bg_surface)
    v.border(b,w-220,20,200,34,1,pal.border_idle)
    v.rect(b,w-106,20,1,34,pal.border_idle)
    v.rect(b,w-208,34,6,6,pal.ink_muted if hide_buildings else accent)
    v.rect(b,w-94,34,6,6,pal.ink_muted if hide_names else accent)
    text(b,w-194,42,13,"Buildings",sub if hide_buildings else ink)
    text(b,w-80,42,13,"Labels",sub if hide_names else ink)
    v.rect(b,20,h-20,bar,2,ink)
    for x in ([2]f32{20,19+bar}) {v.rect(b,x,h-26,1,7,ink)}
    text(b,20,h-32,13,scale,ink)
    v.rect(b,0,h,w,36,pal.bg_bar)
    text(b,16,h+23,12,"Drag to pan     Scroll to zoom",sub)
    credits:="OpenFreeMap   © OpenMapTiles   © OpenStreetMap"
    text(b,w-16-v.measure(&fonts,.UI,12,credits),h+23,12,credits,sub)
    x:=w+20
    v.rect(b,w,0,280,h+36,pal.bg_surface)
    v.rect(b,w,0,1,h+36,pal.border_idle)
    text(b,x,47,26,"Survey",ink)
    text(b,x+188,45,12,"WORLD",accent)
    v.rect(b,x,73,240,1,pal.border_subtle)
    text(b,x,110,12,"AREA WIDTH",sub)
    stepper(b,x,128,size)
    text(b,x,211,14,"Latitude",sub)
    text(b,x,240,14,"Longitude",sub)
    text(b,x+129,211,15,lat,ink)
    text(b,x+129,240,15,lon,ink)
    text(b,x,277,13,"Drag a corner to resize the area.",sub)
    fits:=span<=min(w,h)-24
    action:="Importing..." if busy else "Create World map" if fits else "Zoom out to fit"
    v.rect(b,x,303,240,46,accent if fits && !busy else pal.bg_control)
    center(b,x+120,332,16,action,pal.ink_on_accent if fits && !busy else sub)
    v.text(b,&fonts,.UI,13,x,374,240,message,pal.signal_warn,true)
    v.rect(b,x,395,240,1,pal.border_subtle)
    text(b,x,429,12,"SAVED SURVEYS",sub)
    if name!="" {
        stepper(b,x,448,name)
        v.rect(b,x,506,240,44,pal.bg_control_hover)
        center(b,x+120,534,15,"Open in World editor",ink)
        center(b,x+120,586,14,"Show Blender file",sub)
    } else {text(b,x,475,15,"No saved surveys",ink)}
}

distance :: proc(buf:^[32]byte,n:f64)->string {
    km:=n>=1000 && math.floor(n/1000)==n/1000
    num:=strconv.write_float(buf[:],n/1000 if km else n,'f',0,64,{})
    suffix:=" km" if km else " m"
    count:=copy(buf[len(num):],transmute([]byte)suffix)
    return string(buf[:len(num)+count])
}
