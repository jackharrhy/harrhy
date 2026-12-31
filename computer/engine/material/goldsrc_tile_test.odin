#+build !freestanding
package material

import "core:testing"

@(test)
rectangular_cutout :: proc(t: ^testing.T) {
	src := [8]byte{72,36,24,255, 0,0,255,0}
	out: [16]byte
	testing.expect(t,resize_tile(src[:],2,1,out[:],2,.Albedo))
	testing.expect(t,out == [16]byte{72,36,24,255, 0,0,255,0, 72,36,24,255, 0,0,255,0})
	small: [4]byte
	testing.expect(t,resize_tile(src[:],2,1,small[:],1,.Albedo))
	testing.expect(t,small == [4]byte{72,36,24,128})
	testing.expect(t,resize_tile(src[:],2,1,small[:],1,.Data))
	testing.expect(t,small == [4]byte{36,18,140,128})
}
