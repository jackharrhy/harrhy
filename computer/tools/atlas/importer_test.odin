package main

import "core:testing"

@(test)
survey_limits :: proc(t:^testing.T) {
    testing.expect(t,valid_name("mun-csg"))
    for key in ([]string{"", "../map", "a/b", "a\\b", "12345678901234567890123456789012"}) {
        testing.expect(t,!valid_name(key))
    }
    testing.expect(t,valid_area(47.56,-52.71,320))
    testing.expect(t,!valid_area(89,-45,320))
    testing.expect(t,!valid_area(47,-52,81))
    testing.expect(t,utm_code(47.56,-52.71)==32622)
    testing.expect(t,utm_code(-34,151)==32756)
    testing.expect(t,utm_code(0,180)==32660)
    testing.expect(t,valid_release("2026-12-16.0"))
    testing.expect(t,!valid_release("2026-12-16.0/../"))
}

@(test)
bilinear_grid :: proc(t:^testing.T) {
    x:=[2]f64{255.25,256.5}
    y:=[2]f64{31.5,31.0}
    g:=Grid{x=x[:],y=y[:]}
    testing.expect(t,window(&g))
    defer delete(g.data)
    testing.expect(t,g.w==3 && g.h==2)
    copy(g.data,[]f32{0,4,8,20,24,28})
    values:=resample(g)
    defer delete(values)
    testing.expect(t,values[0]==11 && values[1]==6)
    g.data[0]=-32768
    testing.expect(t,resample(g)==nil)
}
