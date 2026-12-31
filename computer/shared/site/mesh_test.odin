package site

import "core:testing"
import "core:math"
import arch "../building"

@(test)
walkway_clearance_and_orientation :: proc(t:^testing.T) {
    // Clockwise exterior, counter-clockwise triangle caps.
    r:=[5]Point{{0,0},{0,4},{4,4},{4,0},{0,0}}
    rings:=[1][]Point{r[:]}
    cap:=[2][3]Point{{r[0],r[3],r[2]},{r[0],r[2],r[1]}}
    f:=Feature{kind="part",rings=rings[:],median=71,ground=60,base=58,samples=16}
    f.tags=make(map[string]string)
    defer delete(f.tags)
    f.tags["min_height"]="6";f.tags["height"]="11"
    e:=envelope(f,cap[:],60)
    blocks:=arch.generate(&e.plan)
    defer arch.destroy(blocks)
    testing.expect(t,len(blocks)==6 && e.suspended)
    for b in blocks {
        m:=brush_mesh(b,&e)
        defer delete(m.f)
        defer delete(m.v)
        testing.expect(t,len(m.v)==8 && len(m.f)==8)
        for v in m.v {testing.expect(t,v.z>=6 && v.z<=11)}
    }

}

@(test)
infill_support_and_duplicates :: proc(t:^testing.T){
    a:=[5]Point{{-2,-2},{2,-2},{2,2},{-2,2},{-2,-2}}
    b:=[5]Point{{1,-3},{3,-3},{3,3},{1,3},{1,-3}}
    ar:=[1][]Point{a[:]}
    br:=[1][]Point{b[:]}
    f:=Feature{kind="infill",rings=ar[:],samples=20,elevated=14}
    rows:=[1]Feature{{kind="building",rings=br[:]}}
    testing.expect(t,supported(f) && overlaps(f,rows[:]))
    f.elevated=13
    for &pt in b {pt.x+=10}
    testing.expect(t,!supported(f) && !overlaps(f,rows[:]))
}
@(test)
road_leaves_and_returns :: proc(t:^testing.T){
    line:=[4]Point{{0,0},{50,0},{50,7},{0,7}}
    r:=[1][]Point{line[:]}
    data:=[4]f32{0,1,1,2}
    g:=Raster{2,2,1,{},data[:],-999}
    testing.expect(t,ground_at(g,{0,0})==1)
    a,b:=road(Feature{kind="primary",rings=r[:]},g,10)
    defer delete(a.v)
    defer delete(a.f)
    defer delete(b.v)
    defer delete(b.f)
    testing.expect(t,len(a.f)>0 && len(b.f)>0)
    for v in a.v {testing.expect(t,v.x<=10 && !math.is_nan(v.z) && !math.is_inf(v.z))}
    for f in a.f {testing.expect(t,abs(a.v[f.index[0]].y-a.v[f.index[1]].y)<2)}
}

@(test)
excavation_covers_straddling_triangles :: proc(t:^testing.T) {
    outer:=[5]Point{{-4.6,-4.6},{4.6,-4.6},{4.6,4.6},{-4.6,4.6},{-4.6,-4.6}}
    court:=[5]Point{{-2,-2},{-2,2},{2,2},{2,-2},{-2,-2}}
    rings:=[2][]Point{outer[:],court[:]}
    h:[15*15]f32
    p:=arch.Plan{rings=rings[:],grade= -3,thickness=.3}
    excavate({w=15,h=15,cell=1,data=h[:]},&p)
    testing.expect(t,h[7*15+7]==0)
    testing.expect(t,h[7*15+10]< -3)
    testing.expect(t,h[7*15+12]< -3)
    testing.expect(t,h[7*15+14]==0)
}
