// SFNT views borrow the font. A lookup reuses the pen for a complete glyph.
// All offsets are big-endian and relative to the slice that owns the table.
package outline

Face :: struct {
	em, ascender, descender, gap: f32,
	count, hmetrics, loca_width: int,
	glyf, loca, metrics, cmap, kern: []byte,
	points: [dynamic]Point,
	curves: [dynamic]Curve,
}

Glyph :: struct {
	commands: []Curve,
	advance, bearing: f32,
}

@(private)
word :: proc(d: []byte, i: int) -> int {
	if i < 0 || i > len(d)-2 { return 0 }
	return int(d[i])<<8 | int(d[i+1])
}

@(private)
signed :: proc(d: []byte, i: int) -> int {
	return int(i16(word(d,i)))
}

@(private)
long :: proc(d: []byte, i: int) -> int {
	return word(d,i)<<16 | word(d,i+2)
}

@(private)
region :: proc(d: []byte, at, size: int) -> []byte {
	if at < 0 || size < 0 || at > len(d)-size { return nil }
	return d[at:at+size]
}

@(private)
table :: proc(src: []byte, off: int, name: string) -> []byte {
	for i in 0..<word(src,off+4) {
		r := region(src, off+12+i*16, 16)
		if len(r) == 0 { break }
		if string(r[:4]) == name { return region(src, long(r,8), long(r,12)) }
	}
	return nil
}

@(private)
unicode_map :: proc(cmap: []byte) -> []byte {
	best := 0
	result: []byte
	for i in 0..<word(cmap,2) {
		record := region(cmap,4+i*8,8)
		if len(record) == 0 { return nil }
		platform, enc := word(record,0), word(record,2)
		if platform != 0 && !(platform == 3 && (enc == 1 || enc == 10)) { continue }
		p := long(record,4)
		format := word(cmap,p)
		n := word(cmap,p+2)
		switch format {
		case 0, 4, 6:
		case 12, 13: n = long(cmap,p+4)
		case: continue
		}
		part := region(cmap,p,n)
		if len(part) >= 6 && format+1 > best { best, result = format+1, part }
	}
	return result
}

open :: proc(src: []byte) -> (f: Face, err: string) {
	off := 0
	if len(src) >= 16 && string(src[:4]) == "ttcf" { off = long(src,12) }
	if off < 0 || off > len(src)-12 { return {}, "invalid SFNT directory" }
	head, hhea := table(src,off,"head"), table(src,off,"hhea")
	os2 := table(src,off,"OS/2")
	f.em = f32(word(head,18))
	f.count = word(table(src,off,"maxp"),4)
	f.hmetrics = word(hhea,34)
	f.loca_width = 2+2*word(head,50)
	f.glyf, f.loca = table(src,off,"glyf"), table(src,off,"loca")
	f.metrics = table(src,off,"hmtx")
	f.cmap = unicode_map(table(src,off,"cmap"))
	f.kern = table(src,off,"kern")
	if len(head)<54 || f.em<16 || f.em>16384 || f.count == 0 || len(f.cmap) == 0 ||
	   f.loca_width>4 || len(f.loca)<(f.count+1)*f.loca_width || len(f.glyf)==0 ||
	   f.hmetrics<1 || f.hmetrics>f.count || len(f.metrics)<(f.count+f.hmetrics)*2 {
		return {}, "missing or invalid TrueType tables"
	}
	f.ascender, f.descender, f.gap = f32(signed(hhea,4)), f32(signed(hhea,6)), f32(signed(hhea,8))
	if len(os2) >= 78 {
		typo := word(os2,0)>=4 && word(os2,62)&128 != 0
		fallback := f.ascender == 0 || f.descender == 0
		if typo || f.ascender == 0 { f.ascender = f32(signed(os2,68)) }
		if typo || f.descender == 0 { f.descender = f32(signed(os2,70)) }
		if typo || fallback { f.gap = f32(signed(os2,72)) }
		if !typo && f.ascender == 0 { f.ascender = f32(word(os2,74)) }
		if !typo && f.descender == 0 { f.descender = -f32(word(os2,76)) }
	}
	return
}

close :: proc(f: ^Face) {
	delete(f.points)
	delete(f.curves)
	f^ = {}
}

index :: proc(f: ^Face, cp: u32) -> int {
	if cp > 0x10ffff { return 0 }
	c := int(cp)
	d := f.cmap
	id := 0
	switch word(d,0) {
	case 0:
		if c < 256 && 6+c < len(d) { id = int(d[6+c]) }
	case 6:
		i := c-word(d,6)
		if i >= 0 && i < word(d,8) { id = word(d,10+2*i) }
	case 4:
		n := word(d,6)/2
		if c>0xffff || 16+8*n>len(d) { return 0 }
		lo, hi := 0,n
		for lo < hi {
			mid := (lo+hi)/2
			if word(d,14+2*mid) < c { lo = mid+1 } else { hi = mid }
		}
		if lo == n { return 0 }
		p := 16+2*(n+lo)
		start := word(d,p)
		if c < start { return 0 }
		at := p+4*n
		offset := word(d,at)
		id = c
		if offset != 0 {
			id = word(d,at+offset+2*(c-start))
			if id == 0 { return 0 }
		}
		id = (id+signed(d,p+2*n)) & 0xffff
	case 12,13:
		lo, hi := 0, min(long(d,12),(len(d)-16)/12)
		for lo < hi {
			mid := (lo+hi)/2
			p := 16+12*mid
			if c < long(d,p) { hi = mid; continue }
			if c > long(d,p+4) { lo = mid+1; continue }
			id = long(d,p+8)
			if word(d,0) == 12 { id += c-long(d,p) }
			break
		}
	}
	return id if id >= 0 && id < f.count else 0
}

kerning :: proc(f: ^Face, left, right: int) -> f64 {
	d := f.kern
	if word(d,0) != 0 { return 0 }
	key, at := left<<16|right, 4
	total := 0
	for _ in 0..<word(d,2) {
		sub := region(d,at,word(d,at+2))
		if len(sub)<6 { break }
		at += len(sub)
		if word(sub,4)&0xff05 != 1 { continue }
		lo, hi := 0,min(word(sub,6),(len(sub)-14)/6)
		for lo < hi {
			mid := (lo+hi)/2
			p := 14+6*mid
			found := long(sub,p)
			if key<found { hi=mid } else if key>found { lo=mid+1 } else { total+=signed(sub,p+4); break }
		}
	}
	return f64(total)
}
