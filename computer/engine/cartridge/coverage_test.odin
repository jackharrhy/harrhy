#+build !freestanding
package cartridge

import "core:testing"

@(test)
base_coverage :: proc(t: ^testing.T) {
    rgba := []byte{0, 120, 5, 255, 255, 100, 101, 255}
    testing.expect(t, coverage(rgba) == .Opaque)
    rgba[3] = 0
    testing.expect(t, coverage(rgba) == .Cutout)
    rgba[7] = 254
    testing.expect(t, coverage(rgba) == .Blend)
}
