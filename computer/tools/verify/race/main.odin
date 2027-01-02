package main
import game "direct:cart"

import "core:fmt"
import rt "engine:runtime"
import "computer:canvas"

edit :: proc(c:canvas.Change) {
    assert(canvas.valid(c) && rt.declared_edit(c,nil))
    bytes:=transmute([size_of(c)]byte)c
    assert(rt.install_fields(1,bytes[:]))
    game.race_step()
}

main :: proc() {
    assert(game.race_init())
    game.race_step()
    start:=game.cars
    for _ in 0..<100 {game.race_step()}
    live,activated:=0,0
    for &d,i in game.motors {
        if game.cars[i].pos!=start[i].pos {live+=1}
        activated+=int(d.wakes)
    }
    fmt.println("moving",live,"wakes",activated,"after 101 ticks")
    assert(live==game.FLEET && activated==game.FLEET)
    car:=&game.cars[419]
    start_at:=car.pos
    rt.work_seat=1
    rt.workspace.visible=14
    assert(game.race_inspect(start_at+rt.Vec{0,1,0},{0,-1,0},14))
    assert(game.selected==419 && rt.workspace.count==1)
    field:=rt.workspace.fields[0].change
    assert(u32(field.y)>>2&1023==420)
    field.y|=1
    edit(field)
    assert(game.motors[419].speed==0 && game.motors[420].speed>0)
    for _ in 0..<100 {game.race_step()}
    assert(car.pos==start_at)
    field.y|=3
    edit(field)
    assert(car.pos!=start_at)
    assert(game.race_inspect(game.cars[420].pos+rt.Vec{0,1,0},{0,-1,0},14))
    field.y-=2
    edit(field)
    assert(game.motors[420].mode==.Race && game.motors[419].mode==.Attack)
    fmt.println("420 stopped and resumed. 421 ignored the stale edit.")
    for i in 0..<game.LANES {
        r:=game.lane_radius(i)
        last,_,_:=game.locate(r,0)
        for j in 1..=2000 {
            p,dir,_:=game.locate(r,game.lap_length(r)*f32(j)/2000)
            assert(rt.length(p-last)<0.011 && abs(rt.length(dir)-1)<0.0005)
            last=p
        }
    }
}
