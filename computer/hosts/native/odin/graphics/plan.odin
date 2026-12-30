package graphics

// Group colour records once, in stream order. Only the last record carries
// the draw list. A zero attachment count means the group is still open.
Plan :: struct {
	attachments, samples, depth, level, levels: u32,
	extent: [2]u32,
	depth_only, storage: bool,
}

consume :: proc(f: ^Frame, v: ^Command, tx: []byte, authority: u32, out: ^Output) -> string {
	if err := decode(f, v, tx, authority, out); err != "" { return err }
	f.commands += 1
	#partial switch out.kind {
	case .None, .Pressure, .Query, .Work:
	case: f.active = true
	}
	#partial switch out.kind {
	case .Pass:
		p := &out.pass
		f.has_pass = true
		if f.colors != 0 && (p.run.active || p.transfer.active) { return "incomplete GPU pass" }
		if p.more && f.colors >= 7 { return "too many GPU attachments" }
		out.reads = {p.id, p.transfer.src, p.run.inputs[0], p.run.inputs[1]}
		plan := &out.plan
		plan.samples = max(1, (p.layout >> 8) & 63)
		plan.depth = (p.layout >> 14) & 3
		plan.depth_only = p.layout & 255 == 255
		plan.storage = p.run.active && p.size[1] == 0
		plan.level = (p.layout >> 16) & 15
		plan.levels = 1 + (p.layout >> 20)
		for &n,i in plan.extent { n = max(1, p.size[i] >> plan.level) }
		f.colors += 1
		if !p.more {
			plan.attachments = f.colors
			f.colors = 0
		}
	case .Triangles:
		if !f.has_pass { f.implicit = true }
		out.reads = {out.id,out.resource,0,0}
	case .Instances:
		out.reads = {out.resource,out.draw.run.inputs[0],out.draw.run.inputs[1],0}
	case .Work: out.reads[0] = out.resource
	}
	return ""
}

// Stage B consumes routed controls before exposing a compacted stream.
// It may remove records, never introduce new ones.
finish :: proc(f: ^Frame, length, prepared, commands: u32, parent: bool) -> string {
	split := parent && length < prepared
	if !split && length != prepared { return "validator committed length changed" }
	if f.commands > commands || !split && f.commands != commands { return "validator command count changed" }
	if f.colors != 0 { return "incomplete GPU pass" }
	if f.remaining != 0 { return "incomplete target draw list" }
	return ""
}

Pool :: struct {
	curves, shapes, bands, clips, instances: u32,
	curve_from, shape_from, band_from: u32,
	geometry, draw: bool,
}
Span :: struct { offset, count: u32 }
Delta :: [6]Span

// Offsets are relative to the base of each validator pool. Band directory
// and payload can be far apart and must remain independent updates.
delta :: proc(p: Pool, out: ^Delta) -> bool {
	first := [6]u32{p.curve_from,p.shape_from,p.shape_from,p.band_from,0,0}
	end := [6]u32{p.curves,p.shapes,p.shapes,p.bands,p.clips,p.instances}
	stride := [6]u32{24,32,4,4,16,40}
	out^ = {}
	for n,i in end {
		if i < 4 && !p.geometry || i >= 4 && !p.draw || n <= first[i] { continue }
		if n > max(u32)/stride[i] { return false }
		out[i] = {first[i]*stride[i],(n-first[i])*stride[i]}
	}
	return true
}
