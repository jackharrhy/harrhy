package site
import "core:math"
import arch "../building"
import "core:strconv"

Vec :: [3]f32
Face :: struct {
    index:[4]u32, // triangles repeat their last index
    finish:u32,
    bays:f32,
}
Mesh :: struct {
    v:[dynamic]Vec,
    f:[dynamic]Face,
    storey,datum:f32,
}
Surface :: enum u32 {
    Grass, Asphalt, Walk, Parking, Water, White, Yellow,
    Brick, Buff, Glass, Metal, Block, Trim, Link,
    Grey, Green, Brown, Slate, Oxide, Felt, Plaza,
    Bark, Fir, Spruce, Birch, Maple, Alder,
}
vertex :: proc(m:^Mesh,p:Point,h:f32)->u32 {
    ix:=u32(len(m.v))
    append(&m.v,Vec{f32(p.x),f32(p.y),h})
    return ix
}
face :: proc(m:^Mesh,c:Surface,a,b,d,e:u32,bays:f32=0){
    append(&m.f,Face{{a,b,d,e},u32(c),bays})
}
tri :: proc(m:^Mesh,c:Surface,a,b,d:u32){face(m,c,a,b,d,d)}
number :: proc(v:string,fallback:f32=0)->f32 {
    f,ok:=strconv.parse_f32(v)
    return ok && !math.is_nan(f) && !math.is_inf(f) ? f : fallback
}
length :: proc(p:Point)->f64 {return math.sqrt(p.x*p.x+p.y*p.y)}
sign_area :: proc(r:[]Point)->f64 {
    sum:f64
    for q,i in r[1:] {sum+=cross(r[i],q)}
    return sum/2
}
area :: proc(f:Feature)->f64 {
    total:f64
    for r,i in f.rings {total+=abs(sign_area(r))*(i==0?1:-1)}
    return total
}
seed :: proc(id:string)->u32 {
    x:=u32(2166136261)
    for b in transmute([]u8)id {x=(x~u32(b))*16777619}
    return x
}
Envelope :: struct {
    plan: arch.Plan,
    finish: [arch.Role]Surface,
    suspended: bool,
}

envelope :: proc(f:Feature,cap:[][3]Point,origin:f32)->(e:Envelope){
    if f.samples==0 || len(cap)==0 || area(f)<1 {return}
    part:=f.kind=="part"
    ground:=f.ground-origin
    base:=f.base-origin-0.6
    level:=number(f.tags["building:levels"])
    low,high:=number(f.tags["min_height"]),number(f.tags["height"])
    top:=(part?f.median:f.roof)-origin
    if f.relief==0 || !part && (f.samples<6 || f.relief<2.6) {top=ground+(high>0?high:level>0?level*3.4:5.5)}
    canopy:=f.tags["building:part"]=="roof"
    if low>0 {base=ground+low; if high>low {base=max(base,top-(high-low))}}
    else if canopy {base=top-0.47}
    else if f.bridge {base=max(base,top-3.8)}
    top=max(top,base+.28)
    if level<=0 {level=max(1,math.round((top-ground)/3.75))}
    if low>0 || f.bridge {level=1}

    key:=seed(f.id)
    walls:=[3]Surface{.Brick,.Buff,.Block};wall:=walls[key%3]
    switch f.tags["building:material"] {
    case "brick":wall=.Brick
    case "glass":wall=.Glass
    case "metal":wall=.Metal
    case "cement_block":wall=.Block
    case:if low>0 || f.bridge {wall=.Link}
    }
    if (canopy || top-base<2.2) && f.tags["building:material"]=="" {wall=.Trim}
    roofs:=[4]Surface{.Slate,.Felt,.Grey,.Felt};finish:=roofs[(key>>4)%4]
    switch f.tags["roof:colour"] {
    case "green":finish=.Green
    case "grey":finish=.Grey
    case "brown":finish=.Brown
    case:if top-ground<1.5 {finish=.Plaza} else if part {finish=.Oxide}
    }
    axis:Point
    mid,span:f64
    drop:f32
    if f.tags["roof:shape"]=="skillion" {
        angle:=f64(number(f.tags["roof:direction"]))*math.PI/180
        axis={math.sin(angle),math.cos(angle)}
        lo,hi:=max(f64),-max(f64)
        for p in f.rings[0] {
            u:=p.x*axis.x+p.y*axis.y
            lo,hi=min(lo,u),max(hi,u)
        }
        mid,span=(hi+lo)/2,max(.01,hi-lo)
        drop=clamp(2*(f.roof-f.median),0,min((top-base)*.4,2))
    }
    e.suspended=canopy || low>0 || f.bridge
    // Set a level entrance just above the low side. Keep skywalks clear.
    grade:=base+(e.suspended?.24:.76)
    height:=top-grade
    levels:=int(clamp(math.round(level),1,max(1,math.floor((height-drop*.5)/2.6))))
    e.plan={
        rings=f.rings,triangles=cap,base=f64(base),grade=f64(grade),top=f64(top),
        thickness=.30,slab=.24,levels=levels,anchor=axis*mid,slope=axis*(-f64(drop)/max(.01,span)),
        canopy=canopy || height<2.1,
    }
    e.finish={.Wall=wall,.Floor=.Grey,.Foundation=.Grey,.Roof=finish}
    return
}

brush_mesh :: proc(b:arch.Brush, e:^Envelope)->(m:Mesh) {
    n:=u32(len(b.vertices)/2)
    mat:=e.finish[b.role]
    m.storey=f32((e.plan.top-e.plan.grade)/f64(e.plan.levels))
    m.datum=f32(e.plan.top)
    for v in b.vertices {vertex(&m,{v.x,v.y},f32(v.z))}
    for i in u32(0)..<n {
        j:=(i+1)%n
        face(&m,mat,i,j,j+n,i+n)
    }
    for i in u32(1)..<n-1 {
        tri(&m,mat,n,n+i,n+i+1)
        tri(&m,mat,0,i+1,i)
    }
    return
}

// Lower terrain at grounded footprints and their triangle edges. Leave the original survey
// unmodified so reimport and other tools always start with the measured DTM.
excavate :: proc(g:Raster, p:^arch.Plan) {
    a,b:=bounds(p.rings[0])
    // A terrain triangle can straddle the wall even if its highest
    // vertex is outside the ring. Include that one-cell neighbourhood.
    margin:=max(0.0,g.cell*math.sqrt(2.0)-p.thickness)
    a-=margin
    b+=margin
    x,y:=f64(g.w-1)/2,f64(g.h-1)/2
    for j:=max(0,int(y-b.y/g.cell)); j<=min(g.h-1,int(y-a.y/g.cell)); j+=1 {
        for i:=max(0,int(x+a.x/g.cell)); i<=min(g.w-1,int(x+b.x/g.cell)); i+=1 {
            pt:=(Point{f64(i)-x,y-f64(j)})*g.cell
            lower:=contains(p.rings,pt)
            if !lower {
                for ring in p.rings {
                    for q,k in ring[1:] {
                        if length(closest(pt,ring[k],q)-pt)<=margin {lower=true;break}
                    }
                    if lower {break}
                }
            }
            if lower {
                k:=j*g.w+i
                g.data[k]=min(g.data[k],f32(p.grade)-.12)
            }
        }
    }
}
