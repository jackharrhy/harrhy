package site
import "core:math"

ground_at :: proc(g:Raster,p:Point)->f32 {
    x:=clamp(p.x/g.cell+f64(g.w-1)*.5,0,f64(g.w-1))
    y:=clamp(-p.y/g.cell+f64(g.h-1)*.5,0,f64(g.h-1))
    i,j:=min(int(x),g.w-2),min(int(y),g.h-2)
    a,b:=f32(x-f64(i)),f32(y-f64(j))
    k:=j*g.w+i
    return (g.data[k]*(1-a)+g.data[k+1]*a)*(1-b)+(g.data[k+g.w]*(1-a)+g.data[k+g.w+1]*a)*b
}
terrain :: proc(g:Raster)->(m:Mesh){
    for y in 0..<g.h {
        for x in 0..<g.w {
            i:=vertex(&m,Point{f64(x)-f64(g.w-1)/2,f64(g.h-1)/2-f64(y)}*g.cell,g.data[y*g.w+x])
            if x>0 && y>0 {face(&m,.Grass,i-u32(g.w)-1,i-1,i,i-u32(g.w))}
        }
    }
    return
}
unit :: proc(v:Point)->Point {return v/max(1e-9,length(v))}
normal :: proc(v:Point)->Point {return {v.y,-v.x}}
Road :: struct {walk,major,one:bool, lanes:int, width:f64}
road_info :: proc(f:Feature)->(r:Road){
    r.one=f.tags["oneway"]=="yes" || f.tags["oneway"]=="1"
    r.lanes=max(1,int(number(f.tags["lanes"],r.one?1:2)))
    switch f.kind {
    case "primary","secondary","tertiary":r.major=true;r.width=3.4*f64(r.lanes)+1.15
    case "service":r.width=f.tags["service"]=="driveway"?3.45:5
    case "footway","steps","pedestrian","path","cycleway":r.walk=true;r.width=f.kind=="cycleway"?2.5:1.75
    case:r.width=6
    }
    if w:=number(f.tags["width"]);w>0 {r.width=f64(w)}
    return
}
ribbon :: proc(m:^Mesh,g:Raster,r:[]Point,w,offset:f64,dz:f32,mat:Surface,dashed:=false){
    across:=max(1,int(math.ceil(w/1.35)))
    start:=u32(len(m.v))
    dist:f64
    for b,i in r[1:] {
        a:=r[i]
        d:=length(b-a)
        if d<.00001 {continue}
        u:=unit(b-a)
        n1,n2:=normal(u),normal(u)
        if i>0 {n1=normal(unit(u+unit(a-r[i-1])))}
        if i+2<len(r) {n2=normal(unit(u+unit(r[i+2]-b)))}
        steps:=int(math.ceil(d/1.25))
        for step in 0..=steps {
            if step==0 && u32(len(m.v))>start {continue}
            t:=f64(step)/f64(steps)
            join:=unit(n1*(1-t)+n2*t)
            for k in 0..=across {
                pt:=a+(b-a)*t+join*(offset+w*(f64(k)/f64(across)-.5))
                limit:=f64(g.w-1)*g.cell*.5
                pt={clamp(pt.x,-limit,limit),clamp(pt.y,-limit,limit)}
                j:=vertex(m,pt,ground_at(g,pt)+dz)
                if k==0 || j-start<=u32(across) || (dashed && int(dist+t*d)%9>=3) {continue}
                face(m,mat,j-u32(across)-2,j-u32(across)-1,j,j-1)
            }
        }
        dist+=d
    }
}
// Split when an OSM way leaves and re-enters the crop. Joining the cut
// ends would draw a fictitious segment across the tile boundary.
road :: proc(f:Feature,g:Raster,extent:f64)->(paving,paint:Mesh){
    r:=f.rings[0]
    info:=road_info(f)
    line:[dynamic]Point
    defer delete(line)
    for b,i in r[1:] {
        a:=r[i]
        lo,hi:=f64(0),f64(1)
        for k in 0..<2 {
            d:=b[k]-a[k]
            if d==0 {if abs(a[k])>extent {lo=2};continue}
            u,v:=(-extent-a[k])/d,(extent-a[k])/d
            lo,hi=max(lo,min(u,v)),min(hi,max(u,v))
        }
        if lo>=hi {continue}
        if lo>0 && len(line)>1 {
            section(&paving,&paint,info,f,g,line[:])
            resize(&line,0)
        }
        if len(line)==0 {append(&line,a+lo*(b-a))}
        append(&line,a+hi*(b-a))
        if hi<1 {
            section(&paving,&paint,info,f,g,line[:])
            resize(&line,0)
        }
    }
    if len(line)>1 {section(&paving,&paint,info,f,g,line[:])}
    return
}
section :: proc(paving,paint:^Mesh,info:Road,f:Feature,g:Raster,r:[]Point){
    ribbon(paving,g,r,info.width,0,info.walk?.115:.15,info.walk?.Walk:.Asphalt)
    if info.major && f.tags["markings"]!="no" {
        for side in ([2]f64{-1,1}) {ribbon(paint,g,r,.127,side*(info.width*.5-.33),.195,.White)}
        for i in 1..<info.lanes {
            mid:=!info.one && 2*i==info.lanes
            ribbon(paint,g,r,.155,(f64(i)/f64(info.lanes)-.5)*(info.width-1.15),.195,mid?.Yellow:.White,!mid)
        }
    }
    return
}
pavement :: proc(cap:[][3]Point,g:Raster,mat:Surface,level:f32=0)->(m:Mesh) {
    for t in cap {
        a,b,c:=t[0],t[1],t[2]
        steps:=mat==.Water?1:max(1,int(math.ceil(max(length(b-a),length(c-b),length(c-a))/4)))
        for i in 0..=steps {
            width:=steps+1-i
            for j in 0..<width {
                pt:=a+((b-a)*f64(i)+(c-a)*f64(j))/f64(steps)
                z:=mat==.Water?level:ground_at(g,pt)+.068
                k:=vertex(&m,pt,z)
                if j<width-1 {tri(&m,mat,k,k+u32(width),k+1)}
                if j<width-2 {tri(&m,mat,k+1,k+u32(width),k+u32(width)+1)}
            }
        }
    }
    return
}
