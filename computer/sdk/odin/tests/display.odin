package tests

import "core:testing"
import d "computer:display"

@(test)
display_list_counts_required_storage :: proc(t: ^testing.T) {
    commands: [4]d.Command
    list := d.List{storage=commands[:3]}
    d.text(&list,0,0,"A B",0xffffff)
    d.line(&list,{1,2},{-3,5},0xffffff)
    d.box(&list,1,1,3,4,0xff0000)
    testing.expect(t,list.count == 4 && commands[3] == {})
    testing.expect(t,commands[1].origin == {16,0} && commands[1].rows == ('B'-32)*16)
    testing.expect(t,commands[2].extent == {-4,3})
}

@(test)
display_meter_stacks_from_bottom :: proc(t: ^testing.T) {
    commands: [3]d.Command
    list := d.List{storage=commands[:]}
    d.meter(&list,{10,20,16,14},3,0.7,0.5,1,2,3)
    testing.expect(t,commands[0].origin == {10,30} && commands[0].ink == 1)
    testing.expect(t,commands[1].origin == {10,25} && commands[1].ink == 2)
    testing.expect(t,commands[2].origin == {10,20} && commands[2].ink == 3)
}
