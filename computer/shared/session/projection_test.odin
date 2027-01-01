#+build !freestanding
package stitch_session

import le "core:encoding/endian"
import "core:strings"
import "core:testing"
import res "../resource"

@(test)
graph_file_lifetime :: proc(t:^testing.T) {
    g:Graph
    defer destroy_graph(&g)
    slots:=[]Slot{{name="viewer",state=LIVE,epoch=1,offer=res.LOCAL}}
    testing.expect(t,publish_graph(&g,slots))
    snapshot:=strings.clone(string(g.index[:]))
    defer delete(snapshot)
    testing.expect(t,strings.contains(snapshot,"/proc/0/status\tviewer\tBytes\tRing\n"))
    slots[0].name="renamed"
    graph_request(&g,slots,nil,false)
    testing.expect_value(t,string(g.index[:]),snapshot)
    testing.expect(t,publish_graph(&g,slots))
    testing.expect(t,strings.contains(string(g.index[:]),"/proc/0/status\trenamed\tBytes\tRing\n"))
    testing.expect_value(t,le.unchecked_get_u32le(g.wire_file[12:]),u32(len(g.index)))
}

@(test)
graph_file_oom :: proc(t:^testing.T) {
    g:Graph
    defer destroy_graph(&g)
    res.publish(&g.ns,0,"env/one",{.Read},{})
    res.publish(&g.ns,0,"env/two",{.Read},{})
    tiny:[8]byte
    g.wire_file=strings.builder_from_bytes(tiny[:]).buf
    testing.expect(t,!publish_graph(&g,nil))
    testing.expect(t,len(g.wire_file)==0 && len(g.index)==0)
    g.wire_file={}
    partial:[32]byte
    g.index=strings.builder_from_bytes(partial[:]).buf
    testing.expect(t,!publish_graph(&g,nil))
    testing.expect(t,len(g.wire_file)==0 && len(g.index)==0)
    g.index={}
    testing.expect(t,publish_graph(&g,nil))
    testing.expect_value(t,string(g.index[:]),"/env/one\tsession\tBytes\tNone\n/env/two\tsession\tBytes\tNone\n")
}
