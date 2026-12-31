package atlas

import "core:testing"

@(test)
cursor_lock :: proc(t:^testing.T) {
    for fps in ([3]f64{30,60,120}) {
        c:=Camera{pos=project(47.56,-52.71),zoom=16,goal=16}
        anchor:=Point{-246.5,104.25}
        before:=c.pos+anchor/pixels(c.zoom)
        zoom_by(&c,0.65,anchor)
        for _ in 0..<int(fps) {
            advance(&c,1/fps)
            d:=(c.pos+anchor/pixels(c.zoom)-before)*pixels(c.zoom)
            testing.expect(t,abs(d.x)<0.00001 && abs(d.y)<0.00001)
        }
        testing.expect(t,c.zoom==16.65)
    }
}
@(test)
drag_coast_and_resize :: proc(t:^testing.T) {
    c:=Camera{pos=project(47.56,-52.71),zoom=17,goal=17}
    size:=320.0
    before:=c.pos
    press(&c,{0,0},size/metres(c))
    move(&c,{60,10},false,&size)
    testing.expect(t,(before-c.pos)*pixels(c.zoom)==Point{60,10})
    move(&c,{60,10},true,&size)
    last:=c.pos
    advance(&c,1.0/60)
    testing.expect(t,c.pos.x<last.x)
    half:=size/metres(c)*0.5
    last=c.pos
    press(&c,{half,half},half*2)
    move(&c,{half*1.25,half},true,&size)
    advance(&c,1.0/60)
    testing.expect(t,c.pos==last && size==400)
}
@(test)
seams_and_padding :: proc(t:^testing.T) {
    c:=Camera{pos=project(47.56,179.999),zoom=16,goal=16}
    region:=coverage(c,824,604)
    c.pos.x+=80/pixels(c.zoom)
    testing.expect(t,covers(region,c,824,604) && longitude(c.pos.x)< -179)
    c.pos.x+=50/pixels(c.zoom)
    testing.expect(t,!covers(region,c,824,604))
}
