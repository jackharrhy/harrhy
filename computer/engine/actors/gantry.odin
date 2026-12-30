package actors

import "core:math"
import "../../core/kv3"
import "../archive"
import "../props"
import "../source"

// Mount geometry in machine-local metres, independent of the cutting envelope.
Gantry_Fit :: struct {
    deck, recess, opening: Point,
    underside, face: f64,
    clamp_y, radius: f64,
}

@(private)
measure_mount :: proc(f: ^Gantry_Fit,d: kv3.Document,mount,drawing: int,center,size,rotation: Point,scale: f64,channel: u32) -> string {
    if source.flag(d,"worktop",false,mount) {
        if f.deck.y!=0 || channel!=0 || rotation!={} || center.x!=0 || center.z!=0 {
            return "expected one fixed centred worktop"
        }
        f.deck=size*scale
        f.underside,f.face=center.y-f.deck.y/2,center.y+f.deck.y/2
    }
    if pocket := kv3.text(d,mount,"display_pocket"); pocket!="" {
        if !source.flag(d,"worktop",false,mount) { return "display requires worktop" }
        items := kv3.get(d,drawing,"features")
        if items<0 { return "missing display pocket" }
        for j:=items+1;j<d[items].next;j=d[j].next {
            if kv3.text(d,j,"label")!=pocket { continue }
            xy,wh := kv3.get(d,j,"pos_mm"),kv3.get(d,j,"size_mm")
            if f.opening.x!=0 || kv3.text(d,j,"op")!="pocket" || xy<0 || wh<0 ||
               d[xy].kind!=.Vec2 || d[wh].kind!=.Vec2 { return "invalid display pocket" }
            pos,extent := d[xy].value.vector.xy*scale,d[wh].value.vector.xy*scale
            depth := source.number(d,"depth_mm",0,j)*scale
            if depth<=0 || depth>=f.deck.y || abs(pos.x)+extent.x/2>f.deck.x/2 ||
               abs(pos.y)+extent.y/2>f.deck.z/2 { return "display pocket outside stock" }
            f.opening={extent.x,depth,extent.y}
            f.recess={pos.x,f.face,pos.y}
        }
        if f.opening.x==0 { return "unresolved display pocket" }
    }
    name := kv3.text(d,mount,"spindle_bore")
    if name=="" { return "" }
    if channel!=archive.TOOL || rotation!={} { return "spindle clamp must follow vertical tool" }
    features := kv3.get(d,drawing,"features")
    if features<0 { return "missing spindle features" }
    for j:=features+1; j<d[features].next; j=d[j].next {
        if kv3.text(d,j,"label")!=name { continue }
        pos := kv3.get(d,j,"pos_mm")
        r := source.number(d,"r_mm",0,j)
        if f.radius!=0 || kv3.text(d,j,"op")!="bore" || r<=0 || pos<0 || d[pos].kind!=.Vec2 ||
           source.number(d,"depth_mm",0,j)<size.y { return "expected one through bore for spindle" }
        offset := center.xz+d[pos].value.vector.xy*scale
        if abs(offset.x)>1e-6 || abs(offset.y)>1e-6 { return "spindle bore misses tool axis" }
        f.radius,f.clamp_y=r*scale,center.y
    }
    if f.radius==0 { return "missing spindle bore" }
    return ""
}

// Turn a radial profile about the tool axis. A single owner follows the quill.
@(private)
spindle :: proc(c: Cabinet,tip,r,clamp_y,tool: f64,steel,iron: Point) {
    dst := props.batch(c.builder,c.slot|(archive.TOOL<<16),c.metal)
    h := clamp_y-tip
    profile := [?][2]f64{{0,0},{tool,0},{tool,r},{0.4*r,r},{0.58*r,1.35*r},
        {0.58*r,1.75*r},{0.72*r,1.75*r},{0.72*r,2.2*r},{r,2.45*r},
        {r,h+1.3*r},{0.95*r,h+1.4*r},{0.95*r,h+1.85*r},{0.83*r,h+2*r},{0,h+2*r}}
    origin := place(c,{0,tip,0})
    axis := source.rotate(props.Y,c.rotation)
    prev := source.rotate(props.X,c.rotation)
    for i in 1..=24 {
        angle := math.PI*f64(i)/12
        next := source.rotate({math.cos(angle),0,-math.sin(angle)},c.rotation)
        radial := props.unit(prev+next)
        for j in 1..<len(profile) {
            a,b := profile[j-1],profile[j]
            n := props.unit(radial*(b.y-a.y)-axis*(b.x-a.x))
            lo,hi := origin+axis*a.y,origin+axis*b.y
            tint := iron if (j>=4 && j<=6) || (j>=10 && j<=12) else steel
            props.quad(dst,{lo+prev*a.x,lo+next*a.x,hi+next*b.x,hi+prev*b.x},n,tint)
        }
        prev=next
    }
}

// Keep every visible component on the display channel so removing the
// support takes the cassette out of view, including its perimeter trim.
@(private)
inset_readout :: proc(c: Cabinet,out: ^Actor,f: Gantry_Fit,w,h: f64) -> string {
    opening := f.opening
    clearance := (opening.z-h)/2
    side := opening.x-w-clearance
    if clearance<0.01 || side<0.04 { return "readout exceeds worktop pocket" }
    at := f.recess
    owner := c.slot|(archive.DISPLAY<<16)
    dark := Point{0.044,0.054,0.058}
    props.block(c.builder,owner,place(c,at-Point{0,opening.y/2,0}),
        {opening.x-0.012,opening.y,opening.z-0.012},dark,c.rotation)
    // Slight rake lifts the far edge toward a standing operator.
    panel := c
    panel.rotation.x=-76
    panel.origin=place(c,at+Point{0,opening.z*0.125+0.003,0})
    // A folded wedge supports the sloped face down to the pocket.
    floor := place(c,at-Point{0,0.006,0})
    rear := place(panel,{0,opening.z*0.48,-0.006})
    back := Point{rear.x,floor.y,rear.z}
    front := place(panel,{0,-opening.z*0.48,-0.006})
    half := source.rotate(props.X,c.rotation)*(opening.x*0.48)
    shell := props.batch(c.builder,owner)
    props.quad(shell,{back+half,back-half,rear-half,rear+half},-out.axis,dark)
    for sign in ([2]f64{-1,1}) {
        edge := half*sign
        normal := props.unit(edge)
        a,b := back+edge,front+edge
        if sign<0 { a,b=b,a }
        props.quad(shell,{a,rear+edge,b,a},normal,dark)
    }
    mid := Point{(clearance-side)/2,0,0}
    props.block(c.builder,owner,panel.origin,{opening.x,opening.z,0.016},dark,panel.rotation)
    rim(panel,owner,mid+Point{0,0,0.009},{w,h},0.006,0.004,{0.28,0.30,0.31})
    button(panel,c.slot|(archive.POWER_KEY<<16),{(opening.x-side)/2,0,0.008},0.013,0.004,{0.92,0.38,0.07})
    corners: [4]Point
    for uv,i in ([4][2]f64{{-0.5,-0.5},{0.5,-0.5},{0.5,0.5},{-0.5,0.5}}) {
        corners[i]=place(panel,mid+Point{uv.x*w,uv.y*h,0.009})
    }
    normal := source.rotate(props.Z,panel.rotation)
    props.quad(props.batch(c.builder,owner,props.BOARD_CRT),corners,normal,props.WHITE)
    out.terminal=place(c,at-Point{0,opening.y,0})
    ext := Point{abs(out.axis.z)*opening.x+abs(out.axis.x)*opening.z,0.11,
                 abs(out.axis.x)*opening.x+abs(out.axis.z)*opening.z}*0.5
    out.lo,out.hi=panel.origin-ext,panel.origin+ext
    return ""
}
