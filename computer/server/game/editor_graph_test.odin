package game

import "core:strings"
import "core:testing"
import "../../sdk/odin/canvas"

@(test)
inspect_occurrence :: proc(t:^testing.T) {
    g:Editor_Graph
    defer release_graph(&g)
    g.catalog[1]={"pattern","clock:sync;events:A,events:B,events:C,audio:Samples"}
    g.catalog[2]={"sum","audio:a,audio:b"}
    g.panes[11],g.panes[12],g.panes[13]=1,1,2
    g.defaults=[][4]u32{{13,11,51,20},{13,12,51,4}}
    a:=project_routes(&g,1,11,true)
    testing.expect(t,strings.contains(a,"#11.Samples → sum #13.b"))
    testing.expect(t,!strings.contains(a,"#12"))
    testing.expect(t,project_routes(&g,1,11,true)=="")
    cut:=canvas.connection(1,11,51,13,20)
    cut.kind=canvas.UNWIRE
    append(&g.pending,cut)
    testing.expect(t,strings.contains(project_routes(&g,1,11,true),"Samples disconnected"))
    append(&g.pending,canvas.connection(1,12,51,13,20))
    testing.expect(t,strings.contains(project_routes(&g,1,11,true),"Samples disconnected"))
    append(&g.pending,canvas.connection(1,11,51,13,20))
    testing.expect(t,project_routes(&g,1,11,true)==a)
}
