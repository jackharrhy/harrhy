#+build !freestanding
package material

import "core:testing"
import "core:slice"

@(test)
stream_colour_keeps_linear_detail :: proc(t: ^testing.T) {
    side :: 32
    sheet := make([]byte,4*side*(5+2*(side+2+mip_rows(side))))
    defer delete(sheet)
    for y in 0..<side {
        for x in 0..<side {
            p := 4*((6+y)*side+x)
            sheet[p],sheet[p+1],sheet[p+2],sheet[p+3] = 128,127,96,11
            q := p+4*side*(side+2)
            sheet[q],sheet[q+1],sheet[q+2],sheet[q+3] = 255,255,255,255
        }
    }
    testing.expect(t,build_mips(sheet,side,2))
    chain := bc1_chain(sheet,side,2)
    defer delete(chain)
    testing.expect_value(t,len(chain),8*(64+16+4+1+1+1))
    white := [8]byte{255,255,254,255,0,0,0,0}
    for b,i in chain { testing.expect_value(t,b,white[i%8]) }
    tail := tail_sheet(sheet,side,2,16)
    defer delete(tail)
    testing.expect(t,len(tail)>0)
    if len(tail)==0 { return }
    detail := [4]byte{128,127,96,11}
    testing.expect(t,slice.equal(tail[6*16*4:][:4],detail[:]))
    testing.expect(t,bc1_chain(sheet[:len(sheet)-1],side,2)==nil)
}
