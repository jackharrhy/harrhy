package main

import "core:fmt"
import p "../../../shared/project"
import res "../../../shared/resource"
import records "../../../shared/documents"
import "../../../sdk/odin/canvas"

// Compare the room's assignment register with a fresh compilation. The
// register holds accepted edits, never a serialized editor or Lua state.
assignments :: proc(plan:^p.Plan,board:u32)->records.Links {
    links:=records.Links{edges=make([]canvas.Change,plan.e+1,context.temp_allocator)}
    for edge in plan.edges[:plan.e] {
        a,b:=plan.nodes[edge.from],plan.nodes[edge.to]
        pin,sink,ok:=p.route(a,b,edge,flags[a.app])
        assert(ok && records.assign(&links,canvas.connection(board,a.id,pin,b.id,sink)))
    }
    return links
}

// An intentionally small fixture with a single editable input. Route grants
// are capabilities on a validated assignment, never a way to execute a cart.
view_check :: proc(original,edited:^p.Plan,change:canvas.Change) {
    ns:res.Namespace
    defer res.destroy(&ns)
    board:=u32(change.board)
    room:=assignments(original,board)
    new_routes:=assignments(edited,board)
    previous:canvas.Change
    for row in room.edges[:room.count] {
        if canvas.same_field(row,change) {previous=row}
    }
    assert(canvas.valid(previous) && previous!=change)
    assert(records.assign(&room,change) && room.count==new_routes.count)
    for row,i in room.edges[:room.count] {assert(row==new_routes.edges[i])}
    assert(records.acyclic(&room))
    rights:=res.Rights{.Read,.Observe,.Write,.Delegate}
    old:=transmute([size_of(canvas.Change)]byte)previous
    packet:=transmute([size_of(canvas.Change)]byte)change
    for name in ([2]string{"first","second"}) {
        token,status:=res.publish(&ns,0,name,rights,{kind=.Bytes})
        assert(status==.Ok && res.update(&ns,token,old[:])==.Ok)
    }
    owner,x:=res.open(&ns,0,"first",rights)
    second,y:=res.open(&ns,0,"second",{.Read})
    assert(x==.Ok && y==.Ok)
    editor:=res.Rights{.Read,.Write,.Observe}
    handle,issued:=res.bind(&ns,owner,1,"project/monitor",editor)
    _,also:=res.bind(&ns,owner,2,"project/monitor",editor)
    assert(issued==.Ok && also==.Ok)
    a,first:=res.open(&ns,1,"project/monitor",editor)
    b,next:=res.open(&ns,2,"project/monitor",editor)
    assert(first==.Ok && next==.Ok)
    info,state:=res.stat(&ns,a)
    assert(state==.Ok && info.revision!=0)
    assert(res.write(&ns,a,packet[:],info.revision)==.Ok)
    assert(res.write(&ns,b,old[:],info.revision)==.Conflict)
    _,bound:=res.bind(&ns,owner,3,"project/monitor",{.Read})
    late,opened:=res.open(&ns,3,"project/monitor",{.Read})
    assert(bound==.Ok && opened==.Ok)
    assert(res.revoke(&ns,handle))
    assert(res.write(&ns,a,old[:])==.Stale)
    assert(res.write(&ns,late,old[:])==.Denied)
    for file,i in ([3]res.File{b,late,second}) {
        data:[size_of(canvas.Change)]byte
        n,status:=res.read(&ns,file,data[:])
        assert(status==.Ok && n==len(data) && canvas.batch(data[:]))
        assert(canvas.record(data[:])==(previous if i==2 else change))
    }
    fmt.println("Room assignments match the recompiled graph. Scoped edit, conflict, late join, revocation and copy isolation passed")
}
