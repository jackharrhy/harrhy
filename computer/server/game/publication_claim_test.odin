package game

import "core:testing"
import "../../sdk/odin/canvas"

@(test)
only_winning_import_reaches_observers :: proc(t:^testing.T) {
    room:Authority
    defer delete(room.fields)
    defer delete(room.publications)
    claim:=canvas.Change{board=1,kind=canvas.REQUIRE_EMPTY,node=11}
    header:=canvas.Change{1,canvas.ASSET,11,0,42,8}
    value:=[8]byte{1,2,3,4,5,6,7,8}
    Gesture :: struct {author,size:u32le,rows:[3]canvas.Change}
    a:=Gesture{1,3*size_of(canvas.Change),{claim,header,canvas.asset_row(header,0,value[:])}}
    b:=a
    b.author=2
    b.rows[2].x=0
    input:=[2]Gesture{a,b}
    room.fields[7]=(cast([^]byte)&input)[:size_of(input)]
    // The authority accepted A and rejected B during one ordered tick.
    record_publications(&room,{action=STUDIO_ACTION,tick=7,subject=2},[]byte{1,0},{})
    if !testing.expect(t,len(room.publications)==1) {return}
    result:=room.publications[0]
    actual:[8]byte
    testing.expect(t,result.tick==7 && canvas.record(result.rows)==header)
    testing.expect(t,canvas.read_asset(result.rows,actual[:]) && actual==value)
}
