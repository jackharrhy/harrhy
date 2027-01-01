package sweep

import fe "computer:posix"
import "computer:draw"
import "computer:panel"
import "computer:audio"
import v "computer:vector"
import le "core:encoding/endian"
import "core:math"

p:panel.Panel
@(export)
fe_cart_init :: proc "c"(h:fe.Host) -> fe.Error {
    context=fe.guest_context()
    err:=panel.init(&p,h,{pattern={0=4,4=2,7=8,12=1,16=4,21=2},knobs={50,50,0}})
    if p.controls.knobs.z==0 {p.controls.knobs={50,50,1}}
    p.controls.enabled=false // restoring a patch never starts playback
    if err!=nil {return err}
    return load(h)
}

@(export)
fe_cart_destroy :: proc "c"() {}

@(export)
fe_cart_parameter :: proc "c"(schema,index:u32) -> u32 {
    context=fe.guest_context()
    if schema==panel.FIELD_SCHEMA {return panel.parameter(&p,index)}
    if schema!=audio.PATCH_SCHEMA { return 0 }
    switch index {
    case 0: return audio.CHECKPOINT_ASSET | audio.instruction(p.controls,0)
    case 1: return audio.instruction(p.controls,1)
    case 2: return revision
    case 3: return resume_phase
    case 4: return authored
    }
    return 0
}

@(export)
fe_cart_checkpoint :: proc "c"(out:[^]u8,cap:u32) -> i32 {
    context=fe.guest_context()
    return save(out,cap)
}

@(export)
fe_cart_tick :: proc "c"(h:fe.Host,rx:[^]u8,n:u32,tx:[^]u8,cap:u32) -> i32 {
    return draw.tick(h,rx,n,tx,cap,frame)
}

frame :: proc "contextless"(h:fe.Host,rx:[^]u8,n,dt:u32,r:draw.Ring) -> fe.Error {
    context=fe.guest_context()
    return panel.frame(&p,h,rx,n,r,press,paint,refresh,gesture,apply_asset)
}

refresh :: proc(h:fe.Host) {
    bytes:[4]u8
    if data,err:=fe.read_file(h,"/mnt/pin/monitor",bytes[:]); err==nil && len(data)==4 {
        p.phase,_=le.get_u32(data,.Little)
        p.dirty=true
    }
}


center :: proc() -> Point { return {p.size.x*0.5,(p.size.y-26)*0.5} }
radius :: proc() -> f32 { return max(1,min(p.size.x-12,p.size.y-68)*0.49) }
knobs :: proc() -> [2]panel.Dial {
    return {{{28,27},16,"RATE"},{{p.size.x-28,27},16,"TAIL"}}
}

paint :: proc(b:v.Canvas) {
    c,r:=center(),radius()
    dot:=v.unit_disc(b)
    well:=v.surface_well(&p.theme)
    major:=v.grid_major(&p.theme)
    minor:=v.grid_minor(&p.theme)
    v.disc(b,dot,c,r,well)
    for i in 0..<4 {
        d:=v.polar_point(i,4)
        a:=c+d*(r*0.95)
        z:=c+d*r
        v.segment(b,a.x,a.y,z.x,z.y,1,major)
        v.segment(b,c.x,c.y,a.x,a.y,1,minor)
    }
    for i in 0..<5 {
        v.circle(b,c,r*(0.175+0.21*f32(i)),1,minor)
    }
    phase:=f32(p.phase)/audio.SWEEP_PERIOD
    for k in 0..<80 {
        angle:=(phase-f32(k)/640)*2*math.PI
        z:=c+Point{math.sin(angle),-math.cos(angle)}*(r*0.98)
        v.segment(b,c.x,c.y,z.x,z.y,1.6,v.color_mix(well,p.style.accent,f32(79-k)/79.0*0.45))
    }
    beam:=c+v.polar_point(int(p.phase),audio.SWEEP_PERIOD)*r
    v.segment(b,c.x,c.y,beam.x,beam.y,1.5,p.style.accent)
    halo:=v.color_mix(well,p.theme.signal_ok,0.55)
    for z,i in notes {
        if v.space(b)<256 {break}
        q:=c+z*r
        delta:=phase-math.atan2(z.x,-z.y)/(2*math.PI)
        age:=delta-math.floor(delta)
        hit:=p.controls.enabled && age<0.09
        if hit {v.disc(b,dot,q,11-50*age,halo)}
        v.disc(b,dot,q,7 if i==selected else 5,p.theme.ink_primary if hit else p.theme.signal_ok)
    }
    for d,j in knobs() {
        v.knob(b,d.center,d.radius,f32(p.controls.knobs[j])*0.01,p.style.accent,p.style.track)
        panel.label(&p,b,d.center+Point{0,29},d.name)
    }
    for label,i in ([3]string{"STOP" if p.controls.enabled else "PLAY","SCATTER","UNDO" if len(notes)==0 && undo_count>0 else "CLEAR"}) {
        x:=p.size.x*(f32(i)*0.36)
        w:=p.size.x*(0.28 if i==2 else 0.36)
        v.rect(b,x+4,p.size.y-33,w-8,27,p.style.accent if i==0 else p.style.track)
        panel.label(&p,b,{x+w*0.5,p.size.y-20},label,p.style.paper if i==0 else p.style.text)
    }
}
