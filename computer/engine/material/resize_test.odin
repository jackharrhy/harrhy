#+build !freestanding
package material

import "core:testing"

@(test)
tile_semantics :: proc(t: ^testing.T) {
	pixels := [?]byte{255,0,0,0, 0,0,255,255}
	out: [4]byte
	testing.expect(t,resize_tile(pixels[:],2,1,out[:],1,.Albedo))
	testing.expect_value(t,out,[4]byte{0,0,255,128})
	testing.expect(t,resize_tile(pixels[:],2,1,out[:],1,.Data))
	testing.expect_value(t,out,[4]byte{128,0,128,128})
	pixels[3]=255
	testing.expect(t,resize_tile(pixels[:],2,1,out[:],1,.Albedo))
	testing.expect_value(t,out,[4]byte{188,0,188,255})
}

@(test)
tile_odd_extent :: proc(t: ^testing.T) {
	pixels := [?]byte{0,0,0,0, 0,0,0,255, 0,0,0,255}
	out: [16]byte
	testing.expect(t,resize_tile(pixels[:],3,1,out[:],2,.Albedo))
	testing.expect_value(t,out[3],byte(85))
	testing.expect_value(t,out[7],byte(255))
	testing.expect(t,!resize_tile(pixels[:],4,1,out[:],2,.Albedo))
	testing.expect(t,!resize_tile(pixels[:],3,1,out[:],max(int),.Albedo))
}

@(test)
opaque_bc1_mips :: proc(t: ^testing.T) {
	side :: 16
	sheet:=make([]byte,4*side*(5+side+2+mip_rows(side)))
	defer delete(sheet)
	for &b in sheet { b=255 }
	testing.expect(t,build_mips(sheet,side,1))
	blocks:=bc1_chain(sheet,side)
	defer delete(blocks)
	// 16², 8², 4², 2² and 1². The last three each occupy one block.
	testing.expect_value(t,len(blocks),8*(16+4+1+1+1))
	white:=[8]byte{255,255,254,255,0,0,0,0}
	for b,i in blocks {
		testing.expect_value(t,b,white[i%8])
	}
	sheet[6*4*side+3]=0
	testing.expect(t,bc1_chain(sheet,side)==nil)
	testing.expect(t,bc1_chain(sheet[:len(sheet)-1],side)==nil)
}
