// One Frame per committed transaction. The walker reads the validator's
// public view, including query counts, copy block shape and live handles.
package graphics

@(private)
decode :: proc(frame: ^Frame, v: ^Command, tx: []byte, authority: u32, out: ^Output) -> string {
	out^ = {}
	spans: [3][]byte
	for &b,i in spans {
		at, n := int(v.off[i]), int(v.len[i])
		if n == 0 { continue }
		if at > len(tx) || n > len(tx)-at { return "command outside committed transaction" }
		b = tx[at:at+n]
	}
	u, b := v.u, spans[0]
	out.id, out.data = u[0], b
	#partial switch Opcode(v.op) {
	case .Surface:
		out.id = u[1]
		// The validator marks surviving generations after all mutations.
		if u[0] == 0 && v.live != 0 {
			out.kind, out.size = .Create, {u[2],u[3]}
		} else if u[0] == 1 && v.live != 0 {
			out.kind, out.origin, out.size = .Surface, {u[2],u[3]}, {u[4],u[5]}
		} else if u[0] == 3 { out.kind = .Destroy }
	case .Mesh:
		nv, ni := u[1], u[2]
		out.kind, out.size = .Mesh, {nv,ni}
		if u[0] != 0 && nv == 0 && ni == 0 && u[3] == 0 && len(b) == 0 { return "" }
		if u[3] != 0 {
			first := u[3]-1
			if u64(nv)*36 + u64(ni)*4 > 0xffffffff || first >= nv || len(b) > int(nv-first)*36 { return "invalid mesh vertex range" }
			out.patch, out.resource = true, first
			return mesh(u[0], u32(len(b)/36), 0, b, nil)
		}
		at := int(v.off[0])+len(b)
		if at > len(tx) || int(ni) > (len(tx)-at)/4 { return "invalid index range" }
		out.extra = tx[at:at+int(ni)*4]
		return mesh(u[0], nv, ni, b, out.extra)
	case .Instances:
		out.kind, out.resource = .Instances, u[1]
		d := &out.draw
		d.flags, d.view, d.run, d.scene_lighting = u[2], frame.view, frame.run, frame.scene_lighting
		d.count, d.layers = frame.repeat, 1
		if len(b) > 0 {
			if err := instances(u[0], u[4], b); err != "" { return err }
			d.count, d.layers = max(frame.repeat, u[4]), u[3]
		} else {
			if frame.repeat == 0 || !d.run.has_geometry { return "missing pulled draw range" }
			d.indices, d.indexed = {u[3],u[4],u[5]}, u[0] != 0
		}
		frame.view, frame.run, frame.repeat = {}, {}, 0
		if frame.remaining != 0 {
			d.target = true
			frame.remaining -= 1
		}
	case .Triangles:
		if u[1]&0x8000_0000 == 0 { return "" }
		if len(b)%36 != 0 { return "invalid triangle vertices" }
		out.kind = .Triangles
		out.draw = {view=frame.view, flags=u[1], first=frame.vertices, count=u32(len(b)/36)}
		if u[1]&32768 != 0 { out.draw.slice = subresource(u[3]) }
		else { out.resource = u[3] }
		frame.vertices += out.draw.count
		frame.draws += 1
		frame.view = {}
	case .Camera:
		out.kind = .Camera
		copy(out.camera[:], v.f[:9])
		return camera(out.camera)
	case .World:
		if authority&4 == 0 { return "WORLD_EVENT emitted without FE_CAP_EVENT" }
		out.kind, out.resource = .Event, u[1]
	case .Work:
		if len(b) > 0 && b[0] == 6 {
			if len(b) < len(out.projection) { return "short GPU pass" }
			out.has_projection = true
			copy(out.projection[:], b)
			b = b[len(out.projection):]
		}
		if len(b) == 52 || len(b) == 84 {
			out.resource = word(b, len(b)-4)
			b = b[:len(b)-4]
		}
		if len(b) != 48 && len(b) != 80 { return "GPU work layout" }
		copy(out.work[:], b)
		out.kind = .Work
	case .Property:
		x := v.f[0]
		if u[0] == 0x4650_5231 {
			out.kind = .Pressure
			if x > 0 { out.resource = u32(min(f64(x), f64(max(u32)))) }
		} else if u[1] == 1 {
			switch u[0] {
			case 0x434c_5331: if x == 1 { out.kind = .Close }
			case 0x5458_5431: out.kind, out.resource = .Text_Input, u32(x == 1)
			case 0x5054_5231: out.kind, out.resource = .Relative, u32(x == 1)
			case 0x5049_4e31: if finite(x) { out.kind, out.fraction = .Focus, clamp(x,0,1) }
			}
		}
	case .View: return set_view(frame, v, b)
	case .Run: return program(frame, v, spans[1], spans[2], out)
	case .Target: out.kind = .Pass; return target(frame, v, b, &out.pass)
	case .Copy: return transfer(frame, v, b, out)
	case .Query:
		out.kind, out.origin, out.size = .Query, {u[2],u[3]}, {u[4],u[5]}
		if u[0] != 0 {
			bytes := 16+(u64(u[4])+u64(u[5]))*8
			if bytes > u64(max(u32)) { return "query readback overflow" }
			out.readback = {u[0],u[4],u32(bytes),true}
		}
	case .Image: out.kind, out.size, out.resource, out.origin = .Image, {u[1],u[2]}, u[3], {u[4],u[5]}
	case .Scene: frame.scene_lighting = {u[0], u[1], u[2], u[3]}
	case .Buffer: out.kind, out.size = .Buffer, {u[1],u[2]}
	case .Rgba:
		out.mips = u[4] == 0x8000_0000
		switch u[3] {
		case 0: out.kind, out.size = .Rgba, {u[1],u[2]}
		case max(u32): out.kind, out.data = .Rows, nil
		case: out.kind, out.size, out.resource = .Rows, {u[1],u[3]>>16}, u[3]&65535
		}
	case .Indexed: out.kind, out.size, out.extra = .Indexed, {u[1],u[2]}, spans[1]
	case .Audio:
		if len(b)%4 != 0 { return "invalid PCM byte count" }
		out.kind, out.size = .Audio, {u[1],u[2]}
	case .Intent:
		switch u[0] {
		case 0: out.kind = .Clipboard
		case 1: out.kind, out.extra = .Route, spans[1]
		case 2: out.kind = .Preset
		}
	}
	return ""
}
