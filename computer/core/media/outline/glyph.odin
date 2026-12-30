package outline

@(private)
Point :: struct {
	pos: [2]f32,
	flags: byte,
	last: bool,
}

@(private)
location :: proc(f: ^Face, id: int) -> int {
	if f.loca_width == 2 { return 2*word(f.loca,id*2) }
	return long(f.loca,id*4)
}

@(private)
simple :: proc(f: ^Face, data: []byte, n: int, budget: ^int) -> bool {
	ends := region(data,10,n*2)
	if len(ends) == 0 { return false }
	at := 12+2*n+word(data,10+2*n)
	count := word(ends,2*n-2)+1
	if at > len(data) || count > budget^ { return false }
	budget^ -= count
	base := len(f.points)
	resize(&f.points,base+count)
	points := f.points[base:]
	for i := 0; i < count; {
		if at >= len(data) { return false }
		flags := data[at]
		at += 1
		run := 1
		if flags&8 != 0 {
			if at >= len(data) { return false }
			run += int(data[at])
			at += 1
		}
		if i+run > count { return false }
		for j in i..<i+run { points[j] = Point{flags=flags} }
		i += run
	}
	prev := -1
	for i in 0..<n {
		end := word(ends,i*2)
		if end <= prev || end >= count { return false }
		points[end].last = true
		prev = end
	}
	for axis in 0..<2 {
		x := 0
		for &p in points {
			positive := p.flags&(16<<uint(axis)) != 0
			if p.flags&(2<<uint(axis)) != 0 {
				if at >= len(data) { return false }
				step := int(data[at])
				x += step if positive else -step
				at += 1
			} else if !positive {
				if at+2 > len(data) { return false }
				x += signed(data,at)
				at += 2
			}
			p.pos[axis] = f32(x)
		}
	}
	return true
}

// A composite can use a previous component's point as its anchor. Retain
// original points until all transforms and point attachments are resolved.
@(private)
decode :: proc(f: ^Face, id, depth: int, budget: ^int) -> bool {
	if id<0 || id>=f.count || depth>16 || budget^<=0 { return false }
	budget^ -= 1
	start, end := location(f,id), location(f,id+1)
	if start == end { return true }
	d := region(f.glyf,start,end-start)
	if len(d)<10 { return false }
	n := signed(d,0)
	if n == 0 { return true }
	if n > 0 { return simple(f,d,n,budget) }
	base, at := len(f.points), 10
	for {
		if at+4 > len(d) { return false }
		flags, child := word(d,at), word(d,at+2)
		at += 4
		x,y: int
		xy := flags&2 != 0
		if flags&1 != 0 {
			x,y = word(d,at), word(d,at+2)
			if xy { x,y = int(i16(x)),int(i16(y)) }
			at += 4
		} else {
			if at+2 > len(d) { return false }
			x,y = int(d[at]), int(d[at+1])
			if xy { x,y = int(i8(x)),int(i8(y)) }
			at += 2
		}
		a,b := [2]f32{1,0},[2]f32{0,1}
		switch {
		case flags&8 != 0:
			a.x = f32(signed(d,at))/16384
			b.y = a.x
			at += 2
		case flags&64 != 0:
			a.x,b.y = f32(signed(d,at))/16384, f32(signed(d,at+2))/16384
			at += 4
		case flags&128 != 0:
			a = {f32(signed(d,at))/16384, f32(signed(d,at+2))/16384}
			b = {f32(signed(d,at+4))/16384, f32(signed(d,at+6))/16384}
			at += 8
		}
		from := len(f.points)
		if at > len(d) || !decode(f,child,depth+1,budget) { return false }
		for &p in f.points[from:] { p.pos = a*p.pos.x+b*p.pos.y }
		delta := [2]f32{f32(x),f32(y)}
		if !xy {
			if base+x >= from || from+y >= len(f.points) { return false }
			delta = f.points[base+x].pos-f.points[from+y].pos
		} else if flags&0x800 != 0 {
			delta = a*delta.x+b*delta.y
		}
		for &p in f.points[from:] { p.pos += delta }
		if flags&32 == 0 { break }
	}
	return true
}

@(private)
contour :: proc(f: ^Face, points: []Point) {
	start := points[0].pos
	if points[0].flags&1 == 0 {
		if len(points)<2 { return }
		start = points[1].pos
		if points[1].flags&1 == 0 { start = (points[0].pos+start)*0.5 }
	}
	append(&f.curves, Curve{op=.Move, points={start,{},{}}})
	control: [2]f32
	pending := false
	// Rotate a leading control point to the end, then close on the start.
	first := 2 if (points[0].flags&1 == 0 && points[1].flags&1 != 0) else 1
	for i in first..=len(points)+int(points[0].flags&1 == 0) {
		p := Point{pos=start,flags=1}
		if i<len(points) { p=points[i] }
		else if i==len(points) && points[0].flags&1 == 0 { p=points[0] }
		if p.flags&1 != 0 {
			if pending { append(&f.curves, Curve{op=.Quad, points={control,p.pos,{}}}) }
			else { append(&f.curves, Curve{op=.Line, points={p.pos,{},{}}}) }
			pending = false
		} else {
			if pending { append(&f.curves, Curve{op=.Quad, points={control,(control+p.pos)*0.5,{}}}) }
			control,pending = p.pos,true
		}
	}
	append(&f.curves, Curve{op=.Close})
}

glyph :: proc(f: ^Face, id: int) -> (g: Glyph, ok: bool) {
	clear(&f.points)
	clear(&f.curves)
	budget := len(f.glyf)
	if !decode(f,id,0,&budget) { return }
	first := 0
	for p,i in f.points {
		if p.last { contour(f,f.points[first:i+1]); first=i+1 }
	}
	g.advance = f32(word(f.metrics,4*min(id,f.hmetrics-1)))
	g.bearing = f32(signed(f.metrics,2*(min(id+1,f.hmetrics)+id)))
	g.commands = f.curves[:]
	return g,true
}
