package graphics

@(private)
rect :: proc(xy, wh: u32) -> [4]u32 {
	return {xy & 65535, xy >> 16, wh & 65535, wh >> 16}
}

@(private)
subresource :: proc(bits: u32) -> Slice {
	return {(bits>>16)&16383, bits&65535, bits>>30}
}

set_view :: proc(frame: ^Frame, v: ^Command, b: []byte) -> string {
	u := v.u
	frame.view = {active=true, viewport=rect(u[0], u[1]), scissor=rect(u[2], u[3]), depth={v.f[0],v.f[1]}}
	if len(b) == 0 { return "" }
	if len(b) < 48 || len(b) > 76 || len(b)%4 != 0 { return "invalid GPU state length" }
	frame.view.has_state = true
	s := &frame.view.state
	p := &s.pipeline
	p.format, p.compare, p.depth_write = b[0],b[1],b[2]
	p.front = {b[4],b[5],b[6],b[7]}
	p.back = {b[8],b[9],b[10],b[11]}
	p.read_mask, p.write_mask = b[12],b[13]
	base := Blend{b[3],{b[14],b[15],b[16]},{b[17],b[18],b[19]}}
	// Unspecified colour slots inherit slot zero, including a zero write mask.
	p.blend_constant = b[16] != 0 || len(b) > 48
	for &blend in p.colors { blend = base }
	for i in 0..<(len(b)-48)/4 {
		r := b[48+i*4:]
		p.colors[i+1] = {r[0],{r[1]&15,r[1]>>4,r[3]&15},{r[2]&15,r[2]>>4,r[3]>>4}}
	}
	s.reference, s.clear_stencil = b[20], b[21]
	p.depth_bias, p.depth_bias_slope = i8(b[22]), i8(b[23])
	s.clear_depth = number(b, 24)
	for &f, i in s.constant { f = number(b, 28+i*4) }
	s.clear_rgba8 = word(b, 44)
	return ""
}

target :: proc(frame: ^Frame, v: ^Command, b: []byte, p: ^Pass) -> string {
	u := v.u
	p.id, p.size, p.layout, p.first = u[0], {u[1],u[2]}, u[5], frame.draws
	switch len(b) {
	case 0:
	case 4: p.slice = subresource(word(b,0))
	case 8:
		p.store = {id=word(b,0), level=u32(b[5]), plane=word(b,4)>>16,
		           active=true, discard=b[4]==1 || b[4]==2}
	case: return "invalid target suffix"
	}
	frame.remaining = u[4] if p.layout != 0 else 0
	p.more = frame.remaining == 0x8000_0000
	if p.more { frame.remaining = 0 }
	p.target_count = frame.remaining
	p.clears = u[3] == 0
	copy(p.clear[:], v.f[:4])
	return ""
}

program :: proc(frame: ^Frame, v: ^Command, args, suffix: []byte, out: ^Output) -> string {
	u := v.u
	r := Run{active=true, program=u[0]&4095, inputs={u[4],u[5]}}
	copy(r.args[:], v.f[:4])
	for &s,i in r.samplers {
		s = u16(((u[0] >> uint(16+8*i)) & 255) | ((u[0] >> uint(4+2*i)) & 768))
	}
	if len(args) == 12 {
		r.has_arguments = true
		for &a,i in r.arguments { a = word(args, i*4) }
	}
	switch len(suffix) {
	case 0:
	case 4: r.indirect = true
	case 8:
		r.has_groups = true
		r.groups = {u[2]&65535, u[2]>>16, u[3]&65535}
		r.indirect = u[3]&0x8000_0000 != 0
	case 16:
		r.has_geometry = true
		r.primitive = u[3]
		r.indirect = r.primitive&128 != 0
		for &g,i in r.geometry { g = word(suffix, i*4) }
	case: return "invalid program suffix"
	}
	if u[1] == 0 {
		frame.repeat, frame.run = u[2], r
	} else {
		out.kind = .Pass
		out.pass = {id=u[1], first=frame.draws, run=r}
		if !r.has_groups { out.pass.size = {u[2],u[3]} }
	}
	return ""
}

transfer :: proc(frame: ^Frame, v: ^Command, b: []byte, out: ^Output) -> string {
	if len(b) > 16 || len(b)%4 != 0 { return "invalid copy layout" }
	tail := [4]u32{0,0,1,0}
	for i in 0..<len(b)/4 { tail[i] = word(b, 4*i) }
	levels, origins, depth, stride := tail[0], tail[1], tail[2], tail[3]
	u := v.u
	bw, bh, bytes := v.block&255, (v.block>>8)&255, v.block>>16
	if min(bw,bh,bytes,depth) == 0 { return "missing transfer block" }
	row := u64(u[4]/bw)*u64(bytes)
	rows := u[5]/bh
	pitch := (row+255)&~u64(255)
	if stride&65535 != 0 { pitch = u64((stride&65535)/bw)*u64(bytes) }
	if pitch > u64(max(u32)) || row > pitch { return "copy pitch overflow" }
	out.kind = .Pass
	out.pass = {id=u[1], size={u[4],u[5]}, first=frame.draws}
	out.pass.transfer = {
		active=true, src=u[0], from=u[2], to=u[3], depth=depth,
		z={origins&65535,origins>>16}, levels={levels&255,levels>>8},
		pitch=u32(pitch), block_rows=rows, row_bytes=u32(row),
		rows=rows if stride>>16 == 0 else (stride>>16)/bh,
	}
	if u[1] == 0 {
		if row*u64(rows) > u64(max(u32)/depth) { return "readback overflow" }
		out.readback = {u[3],0,u32(row)*rows*depth,true}
	}
	return ""
}
