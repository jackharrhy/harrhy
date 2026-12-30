package props

import "core:strings"
import "../source"
import "../mesh"

import "../archive"

FONT_TEXTURE :: archive.FONT_SURFACE
BOARD_CRT :: archive.BOARD_SURFACE
PORTAL_MESH :: 0x2000_0000

// The 8x16 ROM font is sampled just inside the edges of each glyph.
label :: proc(b: ^Builder, owner: u32, origin,rot: Point, size: [2]f64, text: string,
              ink: Point = {0.88,0.95,1}) {
	w,h := size.x,size.y
	if text == "" || w <= 0 || h <= 0 { return }
	plaque(batch(b,owner),origin,rot,w,h,{0.045,0.068,0.072})
	dst := batch(b,owner,FONT_TEXTURE)
	rows := f64(strings.count(text,"\n") + (0 if strings.has_suffix(text,"\n") else 1))
	lh := h*0.87/rows
	lines := text
	for row := 0; len(lines) > 0; row += 1 {
		t,more,rest := strings.partition(lines,"\n")
		lines = rest
		if more != "" { t = strings.trim_suffix(t,"\r") }
		if len(t) == 0 { continue }
		y := ((rows-1)*0.5-f64(row))*lh
		dx := min(0.46*lh,w*0.95/f64(len(t)))
		for i in 0..<len(t) {
			c := t[i]
			if c < 33 || c > 126 { continue }
			x := (f64(i)+0.5-f64(len(t))*0.5)*dx
			p := origin+source.rotate({x,y,0.005},rot)
			v := plaque(dst,p,rot,dx,dx*2,ink)
			j := int(c)-32
			for uv,k in ([4][2]f32{{0,1},{1,1},{1,0},{0,0}}) {
				mesh.put_float(v[k*36+24:],(f32(j%16*8)+0.45+uv.x*7.1)/128)
				mesh.put_float(v[k*36+28:],(f32(j/16*16)+0.45+uv.y*15.1)/128)
			}
		}
	}
}
