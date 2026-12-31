package site
import "core:math"

closest :: proc(p,a,b:Point)->Point {
    d:=b-a
    u:=clamp(((p.x-a.x)*d.x+(p.y-a.y)*d.y)/max(1e-10,d.x*d.x+d.y*d.y),0,1)
    return a+u*d
}
crossing :: proc(g:Raster,p:Point,roads:[]Feature,zebra:bool)->(m:Mesh){
    best:=2.0
    w:f64
    dir:Point
    for r in roads {
        pts:=r.rings[0]
        for b,i in pts[1:] {
            a:=pts[i]
            d:=length(closest(p,a,b)-p)
            if d>=best || a==b {continue}
            best,dir,w=d,unit(b-a),road_info(r).width-.33
        }
    }
    if w<=0 {return}
    n:=normal(dir)
    if zebra {
        for x:=-w*.5+.27; x<w*.5; x+=.88 {
            q:=p+n*x
            ends:=[2]Point{q-dir*1.52,q+dir*1.52}
            ribbon(&m,g,ends[:],.45,0,.216,.White)
        }
    } else {
        for x in ([2]f64{-1.42,1.42}) {
            q:=p+dir*x
            ends:=[2]Point{q-n*w*.5,q+n*w*.5}
            ribbon(&m,g,ends[:],.19,0,.216,.White)
        }
    }
    return
}

Block :: struct {lo,hi:Point, rings:[][]Point, width:f64}
block :: proc(f:Feature,width:f64=0)->Block {
    a,b:=bounds(f.rings[0])
    return {a-width,b+width,f.rings,width}
}
clear :: proc(p:Point,blocked:[]Block)->bool{
    for b in blocked {
        if p.x<b.lo.x || p.y<b.lo.y || p.x>b.hi.x || p.y>b.hi.y {continue}
        if b.width==0 {
            if contains(b.rings,p) {return false}
        } else {
            for q,i in b.rings[0][1:] {
                if length(closest(p,b.rings[0][i],q)-p)<=b.width {return false}
            }
        }
    }
    return true
}
rand :: proc(s:^u32)->f64 {
    s^=1664525*s^+1013904223
    return f64(s^)/4294967296
}
tree :: proc(p:Point,z:f32,h:f32,s:^u32,leaves:string)->(m:Mesh){
    species:=int(rand(s)*5)
    if leaves=="needleleaved" {species%=2}
    if leaves=="broadleaved" {species=2+species%3}
    col:=Surface(int(Surface.Fir)+species)
    size:=h>0?h:f32(5+rand(s)*6.75)
    width:=f64(size)*(.78+rand(s)*.37)
    // A tapered trunk and a faceted, asymmetric crown.
    for layer in 0..<2 {
        count:=layer==0?5:8
        res:=layer==0?2:4
        start:=u32(len(m.v))
        for j in 0..<res {
            elev:=[4]f32{.26,.51,.82,1}
            radius:=[4]f64{.068,.253,.213,.035}
            if species<2 {elev={.19,.28,.66,1};radius={.07,.21,.109,.003}}
            if layer==0 {elev={-.035,.6,0,0};radius={.025,.017,0,0}}
            for i in 0..<count {
                a:=2*math.PI*f64(i)/f64(count)
                d:=width*radius[j]*(.86+rand(s)*.28)
                k:=vertex(&m,p+Point{math.cos(a),math.sin(a)}*d,z+size*elev[j])
                if j>0 {
                    n:=u32(count)
                    next:=i+1==count?k+1-n:k+1
                    face(&m,layer==0?.Bark:col,k-n,next-n,next,k)
                }
            }
        }
        end:=u32(len(m.v)-count)
        for i in 1..<count-1 {
            j:=u32(i)
            tri(&m,layer==0?.Bark:col,end,end+j,end+j+1)
            tri(&m,layer==0?.Bark:col,start,start+j+1,start+j)
        }
    }
    return
}
