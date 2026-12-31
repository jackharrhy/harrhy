package building

import "core:testing"
import "core:math"

@(test)
two_storeys :: proc(t:^testing.T) {
    r:=[5]Point{{0,0},{0,4},{8,4},{8,0},{0,0}}
    rings:=[1][]Point{r[:]}
    cap:=[2][3]Point{{r[0],r[3],r[2]},{r[0],r[2],r[1]}}
    p:=Plan{rings=rings[:],triangles=cap[:],base= -1,grade=0,top=8,levels=2,thickness=.3,slab=.2,slope={.1,0}}
    bs:=generate(&p)
    defer destroy(bs)
    testing.expect(t,len(bs)==11)
    for b in bs {
        v:=b.vertices
        testing.expect(t,len(v)==8)
        for q,i in v[:4] {testing.expect(t,q.z<v[i+4].z)}
        if b.role==.Roof {
            for q in v[4:] {testing.expect(t,abs(q.z-(8+q.x*.1))<1e-7)}
        }
    }
    for level in 0..<2 {
        for i in 0..<4 {
            a,b:=bs[3+i*2+level].vertices,bs[3+(i+1)%4*2+level].vertices
            testing.expect(t,a[1]==b[0] && a[2]==b[3])
        }
    }
}

@(test)
open_courtyard :: proc(t:^testing.T) {
    a:=[5]Point{{0,0},{8,0},{8,8},{0,8},{0,0}}
    b:=[5]Point{{2,2},{6,2},{6,6},{2,6},{2,2}}
    rings:=[2][]Point{a[:],b[:]}
    cap:[8][3]Point
    for i in 0..<4 {
        cap[2*i]={a[i],a[i+1],b[i]}
        cap[2*i+1]={b[i],b[i+1],a[i+1]}
    }
    p:=Plan{rings=rings[:],triangles=cap[:],base= -1,grade=0,top=4,levels=1,thickness=.3,slab=.2}
    bs:=generate(&p)
    defer destroy(bs)
    total:f64
    for q in bs {
        n:=len(q.vertices)/2
        min_distance:=max(f64)
        for i in 0..<n {
            v,w:=q.vertices[i],q.vertices[(i+1)%n]
            min_distance=min(min_distance,max(math.abs(v.x-4),math.abs(v.y-4)))
            if q.role==.Roof {total+=cross({v.x,v.y},{w.x,w.y})/2}
        }
        testing.expect(t,min_distance>=2)
    }
    testing.expect(t,total==48)
}
