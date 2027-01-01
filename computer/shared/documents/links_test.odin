#+build !freestanding
package document_index

import "core:testing"
import "../../sdk/odin/canvas"

@(test)
replace_observed_route :: proc(t:^testing.T) {
    buf:[4]canvas.Change
    g:=Links{edges=buf[:]}
    old:=canvas.connection(1,11,3,99,4)
    next:=canvas.connection(1,22,3,99,4)
    competing:=canvas.connection(1,33,3,99,4)
    empty:=old
    empty.kind=canvas.UNWIRE
    testing.expect(t,!assign(&g,empty) && g.count==0)
    testing.expect(t,assign(&g,old))
    old.kind=canvas.UNWIRE
    testing.expect(t,assign(&g,old) && !assign(&g,old) && assign(&g,next))
    testing.expect(t,!assign(&g,old))
    testing.expect(t,!assign(&g,competing))
    testing.expect(t,g.count==1 && g.edges[0]==next)
}
