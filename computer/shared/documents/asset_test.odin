#+build !freestanding
package document_index

import "core:testing"
import "../../sdk/odin/canvas"

@(test)
concurrent_first_imports :: proc(t:^testing.T) {
    claim:=canvas.Change{board=1,kind=canvas.REQUIRE_EMPTY,node=11}
    header:=canvas.Change{1,canvas.ASSET,11,0,42,88}
    testing.expect(t,canvas.valid(claim) && asset_available(nil,nil,claim,header))
    slots:[16]u32
    first:=[1]canvas.Entry{{header,1,17}}
    reindex(slots[:],first[:])
    // The second uploader also saw an empty pane. Neither a different
    // asset length nor a different uploader changes the winning header.
    header.y=160
    testing.expect(t,!asset_available(slots[:],first[:],claim,header))
    header.node=12
    testing.expect(t,!asset_available(slots[:],first[:],claim,header))
    claim.node=12
    testing.expect(t,asset_available(slots[:],first[:],claim,header))
    header.property=1
    testing.expect(t,!asset_available(slots[:],first[:],claim,header))
}
