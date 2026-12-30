package bench

import "core:math"
import le "core:encoding/endian"
import cp "computer:checkpoint"
import "engine:scene"
import d "computer:display"
import "computer:draw"
import fe "computer:posix"
import "computer:vector"

PAPER :: 0xd9eee1
MUTED :: 0x83aaa0
ACCENT :: 0x62f5be
SECOND :: 0xffae65
GRID :: 0x223c3a
MAJOR :: 0x355654
BASE :: 0x0b1c1e
// The largest study is two 320-segment traces plus the graticule and legends.
commands: [2*320+384]d.Command
ticks, page, setting: u32
loaded, held: bool
viewport: d.Point
steps: [8][16]bool
PADS :: vector.Cell{104,78,634,247}

// Tick, page, setting, hold and one bit per pad. Never persist GPU commands.
fields := [?]cp.Field{{1,.U32,1,0}, {2,.Bytes,19,4}}
@(export)
fe_cart_checkpoint :: proc "c" (out: [^]byte, capacity: u32) -> i32 {
    payload: [23]byte
    le.put_u32(payload[:],.Little,ticks)
    payload[4], payload[5], payload[6] = u8(page), u8(setting), u8(held)
    for row,i in steps {
        for on,j in row {
            if on { payload[7+i*2+j/8] |= 1 << uint(j%8) }
        }
    }
    return cp.save(out,capacity,fields[:],payload[:])
}

@(export)
fe_cart_init :: proc "c" (h: fe.Host) -> fe.Error {
    context = fe.guest_context()
    caps := fe.host_caps(h) or_return
    viewport = {f32(caps.display_width),f32(caps.display_height)}
    for &row,i in steps {
        for &on,j in row { on = (j*(2*i+1)+i*5)%16 < 2+i%5 }
    }
    ticks,page,setting = 0,0,5
    loaded,held = false,false
    payload: [23]byte
    n := cp.load(h, &fields, &payload)
    if n < 0 || payload[4] > 3 || payload[5] > 10 || payload[6] > 1 { return .Invalid }
    if n > 0 {
        ticks, _ = le.get_u32(payload[:],.Little)
        page, setting, held = u32(payload[4]), u32(payload[5]), payload[6] != 0
        for &row,i in steps {
            for &on,j in row { on = payload[7+i*2+j/8] & (1 << uint(j%8)) != 0 }
        }
    }
    return .None
}

@(export)
fe_cart_destroy :: proc "c" () {}

control :: proc(e: ^fe.Event, rx: [^]u8) {
    if e.tag == .Viewport { viewport = {f32(e.u[0]),f32(e.u[1])} }
    if page == 2 && e.tag == .Pointer && viewport.x > 0 && viewport.y > 0 {
        p := fe.pointer(e)
        if p.kind != 1 || p.buttons&1 == 0 { return }
        for &row,i in steps {
            for &on,j in row {
                cell := vector.cell(PADS,16,8,j,i,6)
                if vector.contains(cell,int(p.x*768/viewport.x),int(p.y*384/viewport.y)) {
                    on = !on
                    return
                }
            }
        }
    }
    if e.tag != .Key || e.u[1] != 1 { return }
    switch e.u[0] {
    case 30,31,32,33: page = e.u[0]-30
    case 44: held = !held
    case 79: setting = min(10,setting+1)
    case 80: if setting > 0 { setting -= 1 }
    case 21: ticks = 0
    }
}

digits :: proc(list: ^d.List,x,y: f32, value,width: int, ink: u32, scale: f32 = 1) {
    buf: [10]u8
    n := value
    for i in 0..<width {
        buf[width-1-i] = u8(n%10)+48
        n /= 10
    }
    d.text(list,x,y,string(buf[:width]),ink,scale)
}

grid :: proc(list: ^d.List, cols: int) {
    for i in 0..=cols {
        d.box(list,24+32*f32(i),64,1,257,i%4 == 0 ? MAJOR : GRID)
    }
    for i in 0..=8 {
        d.box(list,24,64+32*f32(i),f32(cols*32)+1,1,i%4 == 0 ? MAJOR : GRID)
    }
}

scope :: proc(list: ^d.List,t,k: f32) {
    grid(list,22)
    for i in 0..<88 { d.box(list,24+8*f32(i),189,1,7,MUTED) }
    a,b: [321]d.Point
    for i in 0..<len(a) {
        x := f32(i)/320
        angle := 2*math.PI*(2+k*5)*x-t*2
        y := math.sin(angle)*0.78+0.21*math.sin(angle*3+t)
        a[i] = {24+704*x,157-78*y}
        b[i] = {24+704*x,246-48*math.sin(angle*2+t)*math.cos(angle*0.25)}
    }
    d.trace(list,b[:],SECOND,1.75)
    d.trace(list,a[:],ACCENT,2)
    d.text(list,24,342,"A   2.00 V",ACCENT)
    d.text(list,160,342,"B   1.00 V",SECOND)
    d.text(list,336,342,"TIME   5 MS/DIV",MUTED)
    d.text(list,608,342,"TRIG   A  +",PAPER)
}

mixer :: proc(list: ^d.List,t,k: f32) {
    for i in 0..<12 {
        x := 26+59*f32(i)
        level := 11+8*k+5*math.sin(t*3+f32(i)*2)+2*math.sin(t*11+f32(i))
        d.meter(list,{int(x),80,44,231},26,level/26,20.0/26,ACCENT,SECOND,GRID,3)
        digits(list,x+14,337,i+1,2,PAPER)
    }
}

pattern :: proc(list: ^d.List,t,k: f32) {
    labels := [?]string{"KICK","SNARE","CLOSED","OPEN","CLAP","TOM","BASS","LEAD"}
    step := int(t*(4+k*8))%16
    for name,i in labels {
        for on,j in steps[i] {
            cell := vector.cell(PADS,16,8,j,i,6)
            if j == 0 { d.text(list,24,f32(cell.y+4),name,MUTED) }
            c := j%4 == 0 ? u32(MAJOR) : u32(GRID)
            if on { c = ACCENT }
            if j == step { c = on ? PAPER : SECOND }
            d.box(list,f32(cell.x),f32(cell.y),f32(cell.w),f32(cell.h),c)
        }
    }
    for j in 0..<16 { digits(list,113+40*f32(j),344,j+1,2,j == step ? SECOND : MUTED) }
}

mill :: proc(list: ^d.List,t,k: f32) {
    grid(list,14)
    route := [?]d.Point{{62,288},{62,128},{92,98},{402,98},{432,128},{432,288},
                        {302,288},{302,214},{270,182},{224,182},{192,214},{192,288},{62,288}}
    d.trace(list,route[:],MUTED,2)
    travel := t*(0.6+k*2)
    index := int(travel)%(len(route)-1)
    p := route[index]+(route[index+1]-route[index])*(travel-math.floor(travel))
    d.trace(list,route[:index+1],ACCENT,3)
    d.line(list,route[index],p,ACCENT,3)
    d.box(list,24,p.y,448,1,SECOND)
    d.box(list,p.x,64,1,256,SECOND)
    d.box(list,p.x-4,p.y-4,9,9,PAPER)
    axes := [?]string{"X","Y","Z"}
    for name,i in axes {
        y := 88+58*f32(i)
        d.text(list,514,y,name,SECOND,2)
        digits(list,568,y,int(([3]f32{p.x-24,320-p.y,4})[i]),3,PAPER,2)
        d.text(list,644,y+10,"MM",MUTED)
    }
    d.text(list,514,270,"FEED   MM/MIN",MUTED)
    digits(list,514,294,int(600+k*2000),4,ACCENT,2)
    d.text(list,24,342,"G01    LINEAR INTERPOLATION",PAPER)
}

@(export)
fe_cart_frame :: proc "c" (h: fe.Host, rx: [^]u8, n,dt: u32, r: draw.Ring) -> fe.Error {
    context = fe.guest_context()
    scene.input(rx[:n],control) or_return
    list := d.List{storage=commands[:]}
    if !loaded { d.upload_font(r,2) or_return }
    d.box(&list,0,0,768,384,BASE)
    titles := [?]string{"DUAL TRACE","CHANNEL LEVELS","STEP MATRIX","TOOL PATH"}
    d.text(&list,24,15,titles[page],PAPER,2)
    d.box(&list,654,27,8,8,held ? SECOND : ACCENT)
    d.text(&list,676,23,held ? "HOLD" : "RUN",held ? SECOND : ACCENT)
    t,k := f32(ticks)/300,f32(setting)*0.1
    switch page {
    case 0: scope(&list,t,k)
    case 1: mixer(&list,t,k)
    case 2: pattern(&list,t,k)
    case 3: mill(&list,t,k)
    }
    d.submit(r,list,1,1,2,{768,384}) or_return
    if !held { ticks += dt }
    loaded = true
    return .None
}
