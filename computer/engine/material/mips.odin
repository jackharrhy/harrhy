package material

import "core:math"

// The base rows keep their wrap and header layout. In each tail, the
// half-resolution image sits left of the smaller levels stacked vertically.
// Every level has its own wrap gutter so filtering never crosses a finish.
mip_rows :: proc(side: int) -> int {
	if side < 16 || side&(side-1) != 0 { return 0 }
	rows := side/2
	for n := side; n > 1; n /= 2 { rows += 2 }
	return rows
}

@(private)
linear_table :: proc() -> [256]f64 {
	table: [256]f64
	for &v,i in table {
		c := f64(i)/255
		v = c/12.92 if c <= 0.04045 else math.pow((c+0.055)/1.055,2.4)
	}
	return table
}

@(private)
to_srgb :: proc(v: f64) -> byte {
	c := v*12.92 if v <= 0.0031308 else 1.055*math.pow(v,1.0/2.4)-0.055
	return byte(clamp(c*255+0.5,0,255))
}

build_mips :: proc(sheet: []byte, side, count: int) -> bool {
	if side <= 0 || count <= 0 { return false }
	rows := mip_rows(side)
	stride := side*4
	base := 5+count*(side+2)
	if len(sheet) != stride*(base+count*rows) { return false }
	if rows == 0 { return true }
	linear := linear_table()
	for layer in 0..<count {
		from := (6+layer*(side+2))*stride
		top := base+layer*rows
		for n := side/2; n > 0; n /= 2 {
			left := 1 if n == side/2 else side/2+3
			to := (top+1)*stride+4*left
			for y in 0..<n {
				for x in 0..<n {
					src := from+2*y*stride+8*x
					dst := to+y*stride+4*x
					for c in 0..<3 {
						k := src+c
						a,b := sheet[k],sheet[k+4]
						d,e := sheet[k+stride],sheet[k+stride+4]
						if layer == count-1 {
							aa,ab := f64(sheet[src+3])/255,f64(sheet[src+7])/255
							ad,ae := f64(sheet[src+stride+3])/255,f64(sheet[src+stride+7])/255
							wsum := aa+ab+ad+ae
							if wsum > 1e-6 {
								sheet[dst+c] = to_srgb((linear[a]*aa+linear[b]*ab+linear[d]*ad+linear[e]*ae)/wsum)
							} else {
								sheet[dst+c] = to_srgb((linear[a]+linear[b]+linear[d]+linear[e])*0.25)
							}
						} else {
							sheet[dst+c] = byte((int(a)+int(b)+int(d)+int(e)+2)/4)
						}
					}
					aa,ab := int(sheet[src+3]),int(sheet[src+7])
					ad,ae := int(sheet[src+stride+3]),int(sheet[src+stride+7])
					sheet[dst+3] = byte((aa+ab+ad+ae+2)/4)
				}
				i := to+y*stride
				copy(sheet[i-4:i],sheet[i+4*(n-1):][:4])
				copy(sheet[i+4*n:][:4],sheet[i:i+4])
			}
			start := to-4
			width := 4*(n+2)
			copy(sheet[start-stride:][:width],sheet[start+(n-1)*stride:][:width])
			copy(sheet[start+n*stride:][:width],sheet[start:][:width])
			from = to
			if n != side/2 { top += n+2 }
		}
	}
	return true
}

// Extract a tightly packed level from a wrapped sheet for the editor.
copy_level :: proc(sheet: []byte, side,count,layer,w: int, dst: []byte) -> bool {
	if layer<0 || layer>=count || w<=0 || w>side || len(dst)!=4*w*w { return false }
	rows := mip_rows(side)
	if len(sheet)!=4*side*(5+count*(side+2+rows)) { return false }
	x,y := 0,6+layer*(side+2)
	if w!=side {
		if rows==0 || w&(w-1)!=0 { return false }
		x,y = 1,6+count*(side+2)+layer*rows
		if w<side/2 {
			x=side/2+3
			for n:=side/4; n>w; n/=2 { y+=n+2 }
		}
	}
	for i in 0..<w { copy(dst[4*i*w:][:4*w],sheet[4*((y+i)*side+x):][:4*w]) }
	return true
}

// A resident tail has its own wrapping borders and the same finish columns.
// Copy every level from the cook so promotion never changes a filtered texel.
tail_sheet :: proc(src: []byte, side,count,w: int) -> []byte {
	if w>=side || mip_rows(w)==0 || count<1 || len(src)!=4*side*(5+count*(side+2+mip_rows(side))) { return nil }
	row:=4*w
	out:=make([]byte,row*(5+count*(w+2+mip_rows(w))))
	for y in 0..<5 { copy(out[y*row:][:row],src[4*side*y:][:row]) }
	temp:=make([]byte,row*w)
	defer delete(temp)
	for layer in 0..<count {
		top:=5+count*(w+2)+layer*mip_rows(w)
		for n:=w;n>0;n/=2 {
			pixels:=temp[:4*n*n]
			if !copy_level(src,side,count,layer,n,pixels) { delete(out); return nil }
			x,y:=0,5+layer*(w+2)
			if n<w {
				y=top
				if n<w/2 { x=w/2+2; top+=n+2 }
			}
			for j in 0..<n+2 {
				line:=pixels[4*n*((j+n-1)%n):][:4*n]
				dst:=out[(y+j)*row+4*x:]
				if n==w { copy(dst[:row],line); continue }
				copy(dst[:4],line[4*n-4:])
				copy(dst[4:][:4*n],line)
				copy(dst[4+4*n:][:4],line[:4])
			}
		}
	}
	return out
}
