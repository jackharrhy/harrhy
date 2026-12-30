#+build !freestanding
package playback

import "core:testing"

@(test)
board_vectors :: proc(t: ^testing.T) {
	// G.711 sign, saturation and both zero codes.
	u := []byte{0,128,127,255,0xd5,0x55}
	a: [6]i16
	decode(a[:],u,2)
	testing.expect(t,a == [6]i16{-32124,32124,0,0,716,-716})

	// BRR signed nibbles, arithmetic right shift, partial final block,
	// predictor history across blocks and the reserved high shifts.
	d := []byte{0x10,0x78,0x1f,0,0,0,0,0,0x07, 0x24,0x12,0x3f,0,0,0,0,0,0, 0xf0,0x8f,0,0,0,0,0,0,0}
	b: [34]i16
	decode(b[:],d,1)
	testing.expect(t,b[0] == 7 && b[1] == -8 && b[2] == 1 && b[3] == -1)
	testing.expect(t,b[16] == 8 && b[17] == 11 && b[18] == 16 && b[19] == 13)
	testing.expect(t,b[32] == -2048 && b[33] == -2048)
}

@(test)
fixture_lifetime :: proc(t: ^testing.T) {
	p: Player
	asset := #load("fixture.fsng",[]byte)
	testing.expect(t,prepare(&p,asset) == "")
	defer destroy(&p)
	dst: [128]Stereo
	play(&p)
	render(&p,dst[:])
	testing.expect(t,abs(dst[24].x) > abs(dst[24].y))
	testing.expect(t,prepare(&p,asset) == "" && !p.playing && p.frame == 0)
	play(&p)
	testing.expect(t,seek(&p,0,0))
	render(&p,dst[:])
	testing.expect(t,p.frame == len(dst))
}
