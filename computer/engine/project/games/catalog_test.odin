package games

import "core:testing"
import "../../../core/kv3"

@(test)
room_catalog :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    game,_:=kv3.parse(`{ stitch_available = ["finish", "tracker_out", "finish"] }`)
    graph,_:=kv3.parse(`{
        projects = {
            nested = { nodes = [{project = "lens"} {app = "composite"}] }
            lens = { nodes = [{app = "room_camera"}] }
            unused = { nodes = [{app = "unknown"}] }
        }
        nodes = [{project = "nested"} {project = "lens"}
                 {app = "camera" optional = true} {app = "finish" optional = true}]
    }`)
    ids,why:=dependencies(game,graph)
    testing.expect(t,why=="")
    testing.expect_value(t,len(ids),4)
    expected:=[4]string{"finish","room_camera","tracker_out","composite"}
    for id,i in ids {
        testing.expect_value(t,id,expected[i])
    }
}

@(test)
reject_unknown_room_apps :: proc(t:^testing.T) {
    context.allocator=context.temp_allocator
    game,_:=kv3.parse(`{}`)
    for text in ([]string{`{nodes=[{app="stitch"}]}`,`{nodes=[{app="world"}]}`,`{nodes=[{project="missing"}]}`,`{nodes=[{app="rl_ball"}]}`}) {
        graph,_:=kv3.parse(text)
        _,why:=dependencies(game,graph)
        testing.expect(t,why!="")
    }
}
