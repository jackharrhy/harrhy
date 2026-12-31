package site

import "core:testing"

@(test)
sample_holes_and_slopes :: proc(t:^testing.T) {
    outer := [4]Point{{-2,-2},{2,-2},{2,2},{-2,2}}
    hole := [4]Point{{1,1},{2,1},{2,2},{1,2}}
    rings := [2][]Point{outer[:],hole[:]}
    f:=Feature{rings=rings[:]}
    ground:=[16]f32{1,2,3,4,1,2,3,4,1,2,3,4,1,2,3,4}
    surface:=[16]f32{10,10,10,120,10,10,10,10,10,10,10,10,10,10,10,-999}
    a:=Raster{4,4,1,{},ground[:],-999}
    b:=Raster{4,4,1,{},surface[:],-999}
    estimate(&f,a,b)
    testing.expect(t,f.samples==14 && f.roof==10 && f.base==1)
    testing.expect(t,f.relief==8)
    testing.expect(t,!contains(f.rings,{1.5,1.5}))
}

@(test)
outside_tile :: proc(t:^testing.T) {
    outer:=[4]Point{{-7,1},{-8,1},{-8,3},{-7,3}}
    rings:=[1][]Point{outer[:]}
    f:=Feature{rings=rings[:]}
    data:=[1]f32{0}
    a:=Raster{1,1,1,{},data[:],-999}
    estimate(&f,a,a)
    testing.expect(t,f.samples==0)
}

@(test)
choose_innermost_shell :: proc(t: ^testing.T) {
    outer := [4]Point{{-3,-3},{3,-3},{3,3},{-3,3}}
    inner := [4]Point{{-2,-2},{2,-2},{2,2},{-2,2}}
    a := [1][]Point{outer[:]}
    b := [1][]Point{inner[:]}
    rows := [4]Feature{
        {kind="building",id="A",samples=36,rings=a[:]},
        {kind="building",id="B",samples=16,rings=b[:]},
        {kind="part",samples=4,interior={1,1}},
        {kind="part",samples=1,interior={3.5,3.5}},
    }
    assign_parents(rows[:])
    testing.expect(t,rows[2].parent=="B" && rows[3].parent=="")
}
