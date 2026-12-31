#+build !freestanding
package wear

import "core:testing"

@(test)
brush_dependencies :: proc(t: ^testing.T) {
    key := Key{7, 3}
    a := Seam{key=key, a={1,2,3}, delta={0,1,0}, inverse=1}
    b := a
    b.kind = .Foot
    other := Seam{key={7, 4}}
    old := []Seam{a, other, b}
    a.packed = 51
    testing.expect(t, same_sources(key, old, []Seam{a, b}))
    testing.expect(t, !same_sources(key, old, []Seam{b, a}))
    testing.expect(t, !same_sources(key, old, []Seam{a}))
    testing.expect(t, !same_sources(key, old, []Seam{a, b, b}))
    b.a.z += 0.25
    testing.expect(t, !same_sources(key, old, []Seam{a, b}))
}
